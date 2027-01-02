import {
  crossingAccount,
  crossingSolanaKey,
  depositFeeOf,
  newCrossing,
  solanaDoor,
  type NotedCrossing,
  type PreparedTransaction,
  type Scanner,
  type ShieldedKeys,
} from '@moor/shielded';
import {
  SOLANA_CHAIN,
  bridgeInstructions,
  cheapestFirst,
  readOffer,
  scaledOffer,
  solanaEnds,
  takeCheapest,
  type BridgeAsk,
  type BridgeName,
} from '@moor/shielded/bridges';
import {
  decodePayload,
  depositInstructions,
  openVault,
  orderInstructions,
  saleInstructions,
  tokenAccountOf,
  transact,
  transactAccounts,
  type Instruction,
  type KeyToken,
  type Nonce,
  type PoolAccounts,
  type SolanaAddress,
  type SolanaRpc,
} from '@moor/shielded/solana';
import { hexToBytes, isAddressEqual, pad, zeroAddress, zeroHash } from 'viem';
import type { Hex } from 'viem';

import type { BridgePrices, PricedOffer } from '../lib/bridgePrices';
import type { CrossingsAt } from '../lib/crossingsAt';
import { minOutFor } from '../lib/split';
import { fromUnits } from '../lib/units';
import type { CrossingEngine } from './crossings';
import { WAITS_SECONDS, type KeptStep } from './lastSteps';
import type { Done, LocalRelay, LocalToken, Progress } from './localPool';
import { FeesTooHighError, NotPossibleError } from './refusals';
import type { SolanaMarket } from './solanaMarket';
import { settledOrders } from './solanaOrders';
import { SolanaRelayError, type SentSwap } from './solanaRelay';
import type { solanaSponsorship, Limits, Payer, Rents } from './solanaSponsor';

/**
 * Solana's part in the swaps between chains (ADR-0072 C8). There is no contract of Moor's for it: a one-time key holds the
 * money and signs for it, and a relayer pays the network. Leaving takes up to three transactions, each made once the
 * money of the one before is there. When one of them cannot be made the money is at the key, from where it goes back into
 * the private balance.
 */
type Wish = { toChain: number; take: Hex; takeDecimals: number };
type Parties = Pick<BridgeAsk, 'sender' | 'receiver' | 'arrival'>;

const LIMITS = {
  sale: { units: 600_000 },
  order: { units: 400_000 },
  deposit: { units: 1_400_000, loadedBytes: 8 << 20 },
} as const satisfies Record<string, Limits>;
/** The Pool marks three notes as spent for every deposit, and each mark is an account. */
const MARKS = 3n;
/** The transactions before the bridge gets the money take about a second each. */
const BEFORE_BRIDGE_SECONDS = 2;
/** Less than this at a key is a stranger's, or not worth the fee of fetching it. In dollars. */
const LEAST_WORTH = 0.05;
/** SOL pays for the accounts of its own deposit, which take about half of this. */
const LEAST_SOL = 2_000_000n;
/** Bridges whose orders Moor writes itself from the price. */
const WRITTEN_HERE: ReadonlySet<BridgeName> = new Set(['mayan', 'debridge']);
/** The fee signed for a network that gets dearer, in tenths of the one of now. */
const DEARER = { tenths: 30n };
/**
 * What is signed for money that is not there yet, a round at a time: a fee in tenths of the one of now, and for how much.
 * The relayer sends the lowest fee it can. Only for all of the money is the key's account closed, and that fails when
 * there is one unit more. The others leave what is over, of SOL with the rent of an account (about 0.0003), so nobody can
 * hold a swap up by sending it dust.
 */
const AHEAD = [
  { tenths: 12n, isAll: true },
  { ...DEARER, isAll: false },
  { tenths: 12n, isAll: false },
] as const;
const AHEAD_OF_MORE = AHEAD.toReversed();
/** Prices are asked for without naming anybody. */
const NOBODY: Parties = { sender: zeroHash, receiver: zeroHash, arrival: zeroHash };

export function solanaCrossings({
  at,
  pool,
  keys,
  scanner,
  rpc,
  market,
  prices,
  sponsorship: {
    all: payersNow,
    payer: payerNow,
    rents: rentsNow,
    feeFor,
    send,
    keep,
    again,
    wait,
    landedMs,
  },
  usd,
  coin,
  tokenOf,
  needsVault,
  vaultRent,
  withdraw,
  received,
  deposit,
  landed,
}: {
  at: CrossingsAt<SolanaAddress>;
  pool: PoolAccounts;
  keys: ShieldedKeys;
  scanner: Pick<Scanner, 'transfers' | 'sync'>;
  rpc: SolanaRpc;
  market: Pick<SolanaMarket, 'look' | 'sell'>;
  prices: BridgePrices;
  sponsorship: ReturnType<typeof solanaSponsorship>;
  /** Dollars for one whole token; null when nobody says. */
  usd: (token: LocalToken) => number | null;
  coin: (token: LocalToken) => KeyToken;
  tokenOf: (mint: SolanaAddress) => LocalToken | null;
  needsVault: (mint: SolanaAddress) => Promise<boolean>;
  vaultRent: () => Promise<bigint>;
  /** Pays a one-time key out of the private balance, through a relayer. */
  withdraw: (
    params: { token: LocalToken; amount: bigint; crossing: NotedCrossing; key: SolanaAddress },
    progress: Progress,
    relay: LocalRelay,
  ) => Promise<Done>;
  /** What of an amount reaches such a key when its relayer asks so many lamports for a transaction. */
  received: (token: LocalToken, amount: bigint, published: bigint) => bigint;
  /** Proves a deposit, which whoever holds the money can then make. */
  deposit: (
    params: { token: SolanaAddress; amount: bigint; validFor?: bigint },
    progress: Progress,
  ) => Promise<PreparedTransaction>;
  /** The signature under which the Pool took it in; null when it did not. */
  landed: (tx: PreparedTransaction) => Promise<string | null>;
}): CrossingEngine {
  const usdc: KeyToken = { mint: at.stable, decimals: 6 };
  /** SOL is all zeros as a token of a crossing, and the zero address in the Pool. */
  const word = (mint: SolanaAddress): Hex => (mint === zeroAddress ? zeroHash : mint);
  const nameOf = (token: Hex) => tokenOf(token === zeroHash ? zeroAddress : token);
  const coinAt = (token: Hex): KeyToken => {
    const name = nameOf(token);
    if (!name) throw new NotPossibleError('Moor does not know this coin.');
    return coin(name);
  };

  const door = solanaDoor(rpc, (mint) => {
    const name = nameOf(mint);
    return name ? coin(name).program : undefined;
  });
  const heldBy = async (key: SolanaAddress, { mint }: KeyToken) =>
    (await door.held(key, [word(mint)]))[0]!.amount;
  /** What a transaction that is through brought. The node asked can be a few blocks behind. */
  const waitFor = async (key: SolanaAddress, token: KeyToken, least = 1n) => {
    for (const until = Date.now() + landedMs; ; await wait()) {
      const amount = await heldBy(key, token).catch(() => 0n);
      if (amount >= least) return amount;
      if (Date.now() >= until) throw new Error('The network does not show the money yet.');
    }
  };

  /** What selling all of it for USDC brings the key, after the fee. */
  const saleOf = async (
    { payer, rents }: { payer: Payer; rents: Rents },
    { key, token, amount }: { key: SolanaAddress; token: KeyToken; amount: bigint },
    slippage: number,
    { isNow = false, leastFee = 0n } = {},
  ) => {
    await market.look(token.mint, usdc.mint, isNow);
    const sale = market.sell(token.mint, usdc.mint, amount, { key, program: token.program });
    if (!sale) throw new NotPossibleError('No pool sells this token right now');
    const minimum = minOutFor(sale.out, slippage);
    const made = (fee: bigint) =>
      saleInstructions({
        ...{ key, payer: payer.address, fee, token, amount, into: usdc, minimum },
        ...{ route: sale.call, ...(sale.middle && { middle: sale.middle }) },
      });
    const fee = feeFor(payer, usdc.mint, rents, made(0n), leastFee);
    if (fee >= minimum) throw new FeesTooHighError();
    return { left: sale.out - fee, least: minimum - fee, instructions: made(fee) };
  };

  const askFor = (wish: Wish, amount: bigint, who: Parties): BridgeAsk => ({
    ...{ fromChain: SOLANA_CHAIN, give: at.stable, amount, ...wish, ...who },
  });
  type Offer = PricedOffer & { fee: bigint };
  const orderOf = (
    payer: Payer,
    rents: Rents,
    { offer: { bridge }, answer, asked }: PricedOffer,
    ask: BridgeAsk,
  ) => bridgeInstructions(bridge, ask, answer, { payer: payer.address, rent: rents.of, asked });
  /** The bridges' offers for what a key holds, the one that leaves the most after the relayer's fee first. */
  const offersFor = async (
    { payer, rents }: { payer: Payer; rents: Rents },
    held: bigint,
    wish: Wish,
    leastFee = 0n,
  ) => {
    const ask = askFor(wish, held, NOBODY);
    const answers = await prices.offers(ask);
    const top = answers.reduce((best, o) => (o.offer.arrives > best ? o.offer.arrives : best), 0n);
    const offers = answers.flatMap((priced): Offer[] => {
      // The others take nothing but the coin.
      const isOurs = WRITTEN_HERE.has(priced.offer.bridge);
      try {
        const order = isOurs ? orderOf(payer, rents, priced, ask) : [];
        const all = orderInstructions({
          ...{ key: ask.sender, payer: payer.address, fee: 0n, token: usdc, held, order },
        });
        return [{ ...priced, fee: feeFor(payer, usdc.mint, rents, all, leastFee) }];
      } catch {
        // Its order cannot be written from that.
        return [];
      }
    });
    const ranked = cheapestFirst(
      // What the bridge takes in SOL is lent by the relayer, and in its fee.
      offers.map(({ offer, fee }) => ({ ...offer, fixed: fee })),
      {
        ...{ now: Date.now() / 1_000, gasPrice: 0n },
        worth: (fee) => (fee * top) / held,
      },
    );
    return { ranked, of: (bridge: BridgeName) => offers.find((o) => o.offer.bridge === bridge)! };
  };

  const around = async () => {
    const [payer, rents] = await Promise.all([payerNow(), rentsNow()]);
    return { payer, rents };
  };

  /** Sells all the key was paid, and says how much USDC it then has. */
  const sell = (key: SolanaAddress, secret: Uint8Array, token: KeyToken, slippage: number) =>
    again(async (leastFee) => {
      const [now, amount] = await Promise.all([around(), heldBy(key, token)]);
      const sale = await saleOf(now, { key, token, amount }, slippage, { isNow: true, leastFee });
      await send(now.payer, secret, sale.instructions, LIMITS.sale, async () => {
        return (await heldBy(key, token)) < amount;
      });
      return waitFor(key, usdc, sale.least);
    });

  /** Hands the USDC of the key to the bridge that leaves the most of it now. */
  const order = (
    key: SolanaAddress,
    secret: Uint8Array,
    wish: Wish,
    paid: Omit<Parties, 'sender'>,
    agreedLeast: bigint,
  ) =>
    again(async (leastFee) => {
      const [now, held] = await Promise.all([around(), heldBy(key, usdc)]);
      const { ranked, of } = await offersFor(now, held, wish, leastFee);
      const taken = await takeCheapest(ranked, async (bridge) => {
        const { fee, ...priced } = of(bridge);
        const ask = askFor(wish, held - fee, { sender: key, ...paid });
        const real = WRITTEN_HERE.has(bridge)
          ? priced
          : { ...priced, answer: await prices.order(bridge, ask), asked: ask.amount };
        // As the order says it: some count in fewer digits than the token, and whoever waits for more waits for good.
        const offer = readOffer(bridge, ask, real.answer, real.asked);
        const instructions = orderInstructions({
          ...{ key, payer: now.payer.address, fee, token: usdc, held },
          order: orderOf(now.payer, now.rents, real, ask),
        });
        const ends = () => solanaEnds(bridge, { ask, order: instructions, offer });
        return { ...offer, left: offer.arrives, instructions, ends };
      });
      if (taken.least < agreedLeast)
        throw new NotPossibleError('The price moved. Check the new one and try again.');
      const job = await send(now.payer, secret, taken.instructions, LIMITS.order, async () => {
        return (await heldBy(key, usdc)) < held;
      });
      const by = job && { chain: SOLANA_CHAIN, relayer: now.payer.address, job };
      return { ...taken, ...(by && { handed: { by, ...taken.ends() } }) };
    });

  /** What becomes of an amount at a key on its way into the Pool. */
  const entry = async (
    { payer, rents }: { payer: Payer; rents: Rents },
    token: KeyToken,
    there: bigint,
    { leastFee = 0n, tenths = 10n, mayHoldMore = false } = {},
  ) => {
    const isSol = token.mint === zeroAddress;
    // Solana turns a transaction down that leaves less SOL in an account than its rent, so a little more than was
    // counted on would stop it. With the rent left in, any amount more is fine.
    const held = isSol && mayHoldMore ? there - rents.empty : there;
    const isFirst = await needsVault(token.mint);
    const takes = MARKS * rents.empty + (isFirst ? await vaultRent() : 0n);
    const made = (key: SolanaAddress, fee: bigint, put: Instruction) =>
      depositInstructions({
        ...{ key, payer: payer.address, fee, token, held, deposit: put, mayHoldMore },
        // Exactly what the Pool's accounts take, so that the key ends with nothing.
        ...(isSol ? { lent: 0n, spent: held - fee } : { lent: takes, spent: takes }),
        ...(isFirst && { before: [openVault(pool, key, token.mint, token.program)] }),
      });
    const nothing = { program: pool.ref.program, accounts: [], data: new Uint8Array() };
    const now = feeFor(payer, token.mint, rents, made(zeroHash, 0n, nothing), leastFee);
    const fee = (now * tenths) / 10n;
    const amount = held - fee - (isSol ? takes : 0n);
    if (amount <= 0n) throw new FeesTooHighError();
    return { amount, made: (key: SolanaAddress, put: Instruction) => made(key, fee, put) };
  };
  /** Makes the instructions of a deposit by this key. */
  const puttingIn = (
    { made }: Pick<Awaited<ReturnType<typeof entry>>, 'made'>,
    key: SolanaAddress,
    { program }: KeyToken,
    tx: PreparedTransaction,
  ) => {
    const payload = hexToBytes(tx.data);
    const accounts = transactAccounts(pool, key, decodePayload(payload), program);
    return made(key, transact(pool, accounts, payload));
  };
  /** The first relayer that knows of the swap, with a nonce for each of the coins. It lends no more than that. */
  const waitingAt = async (swap: SentSwap, coins: number, lent: Map<SolanaAddress, Nonce[]>) => {
    for (const payer of await payersNow()) {
      const nonces = lent.get(payer.address) ?? [];
      lent.set(payer.address, nonces);
      try {
        while (nonces.length < coins) nonces.push(await payer.relay.lend(swap));
        return { payer, nonces };
      } catch (e) {
        if (!(e instanceof SolanaRelayError)) throw e;
      }
    }
    throw new NotPossibleError('No relayer on Solana can wait for it');
  };

  const dollars = (token: Hex, amount: bigint) => {
    const name = nameOf(token);
    const price = name && usd(name);
    return price ? fromUnits(amount, coin(name).decimals) * price : null;
  };

  return {
    ...{ id: 'solana', chain: SOLANA_CHAIN, owner: keys.spending, door },
    returns: [zeroHash, at.stable],
    settled: settledOrders(keys),
    accountOf: (owner, salt, side) => crossingSolanaKey(owner, salt, side).key,
    named: (token) => {
      const name = nameOf(token);
      return name ? { token: name, decimals: coin(name).decimals } : null;
    },
    written: (token) => {
      const { mint, decimals } = coin(token);
      return { take: word(mint), decimals };
    },
    isWorth: (token, amount) => {
      if (token === zeroHash && amount < LEAST_SOL) return false;
      return (dollars(token, amount) ?? LEAST_WORTH) >= LEAST_WORTH;
    },
    dollars,
    readAgain: () => scanner.sync(),
    deposited: (key) =>
      scanner
        .transfers()
        .filter(({ kind, account }) => kind === 'deposit' && account === key)
        .map(({ token, amount }) => ({ token: word(token), amount })),
    noted: () =>
      scanner.transfers().flatMap(({ crossing, token, amount, time, transactionHash }) =>
        crossing && isAddressEqual(crossing.contract, at.accounts)
          ? {
              ...{ crossing, token: word(token), amount },
              ...(time !== undefined && { time: Number(time) }),
              ...(transactionHash && { hash: transactionHash }),
            }
          : [],
      ),

    quote: async ({ token: name, amount, slippage, ...wish }, published) => {
      const [token, paid] = [coin(name), received(name, amount, published)];
      if (paid <= 0n) throw new FeesTooHighError();
      const now = await around();
      const sale =
        token.mint === usdc.mint
          ? { left: paid, least: paid }
          : await saleOf(now, { key: zeroHash, token, amount: paid }, slippage);
      const { ranked, of } = await offersFor(now, sale.left, wish);
      const [best] = ranked;
      if (!best) return null;
      const { fee } = of(best.bridge);
      if (fee >= sale.least) throw new FeesTooHighError();
      return {
        bridge: best.bridge,
        arrives: scaledOffer(best, sale.left - fee, sale.left).arrives,
        least: scaledOffer(best, sale.least - fee, sale.left).least,
        seconds: best.seconds === null ? null : best.seconds + BEFORE_BRIDGE_SECONDS,
      };
    },

    leave: async ({ token: name, amount, agreed, slippage, to }, progress, relay) => {
      if (!relay) throw new NotPossibleError('No relayer on Solana carries this right now.');
      // Nothing leaves the balance as long as nobody is there to take it on from the key.
      await payerNow();
      const crossing = newCrossing({
        ...{ contract: at.accounts, toChain: to.chain, takeToken: to.take },
        ...(to.receiver && { receiver: to.receiver }),
      });
      const { secret, key } = crossingSolanaKey(keys.spending, crossing.salt, 'departure');
      const arrival = pad(
        crossingAccount(at.accounts, keys.spending, crossing.salt, 'arrival').toLowerCase() as Hex,
      );
      const token = coin(name);
      const done = { ...(await withdraw({ token: name, amount, crossing, key }, progress, relay)) };
      try {
        progress('Leaving Solana');
        await waitFor(key, token);
        if (token.mint !== usdc.mint) await sell(key, secret, token, slippage);
        const { arrives, least, seconds, handed } = await order(
          ...([key, secret] as const),
          { toChain: to.chain, take: to.take, takeDecimals: to.takeDecimals },
          { arrival, receiver: to.receiver ?? arrival },
          minOutFor(agreed.least, slippage),
        );
        return {
          ...done,
          crossing,
          arrives,
          least,
          seconds,
          ...(handed && { ends: () => Promise.resolve(handed) }),
        };
      } catch {
        // The money waits at its key, and whoever follows the crossing brings it back from there.
        return { ...done, crossing, arrives: agreed.arrives, least: agreed.least, seconds: null };
      }
    },

    putIn: ({ owner, salt, side, held: { token: mint } }, progress) =>
      again(async (leastFee) => {
        const { secret, key } = crossingSolanaKey(owner, salt, side);
        const token = coinAt(mint);
        const [now, held] = await Promise.all([around(), heldBy(key, token)]);
        const into = await entry(now, token, held, { leastFee });
        const { amount } = into;
        const tx = await deposit({ token: token.mint, amount }, progress);
        let txHash: string | null = null;
        await send(
          now.payer,
          secret,
          puttingIn(into, key, token, tx),
          LIMITS.deposit,
          async () => (txHash = await landed(tx)) !== null,
        );
        return { txHash: txHash!, amount: amount - tx.fees.moorFee };
      }),

    waiting: ({ owner, salt, side, coins, by: { chain, job } }) => {
      const { secret, key } = crossingSolanaKey(owner, salt, side);
      const swap = { job, ...(chain !== SOLANA_CHAIN && { from: chain }) };
      const lent = new Map<SolanaAddress, Nonce[]>();
      const prepare = async () => {
        const [rents, tokens] = [await rentsNow(), coins.map(({ token }) => coinAt(token))];
        // Somebody else could open it before the money comes, and then nothing signed here would run.
        if ((await Promise.all(tokens.map(({ mint }) => needsVault(mint)))).some((needs) => needs))
          throw new NotPossibleError('The Pool has no place for this coin yet.');
        return { rents, tokens, ...(await waitingAt(swap, coins.length, lent)) };
      };
      let prepared: Awaited<ReturnType<typeof prepare>> | null = null;
      /** Null where the fee takes it all. */
      const sign = async (round: number, i: number) => {
        const { rents, tokens, payer } = prepared!;
        const [token, { amounts, mayBeMore }] = [tokens[i]!, coins[i]!];
        const level = (mayBeMore ? AHEAD_OF_MORE : AHEAD)[round]!;
        const held = level.isAll ? amounts[0]! : amounts.at(-1)!;
        const how = { tenths: level.tenths, mayHoldMore: !level.isAll };
        const into = await entry({ payer, rents }, token, held, how).catch((e: unknown) => {
          if (e instanceof FeesTooHighError) return null;
          throw e;
        });
        if (!into) return null;
        const wanted = { token: token.mint, amount: into.amount, validFor: WAITS_SECONDS };
        const tx = await deposit(wanted, () => undefined);
        const isSol = token.mint === zeroAddress;
        const account = isSol ? key : tokenAccountOf(key, token.mint, token.program);
        return {
          instructions: puttingIn(into, key, token, tx),
          waitsFor: { account, amount: held },
          brings: { token: word(token.mint), amount: into.amount - tx.fees.moorFee },
        };
      };
      const signed = new Map<string, Awaited<ReturnType<typeof sign>>>();
      return async (round) => {
        if (!AHEAD[round]) return [];
        const { payer, nonces } = (prepared ??= await prepare());
        const steps: KeptStep[] = [];
        for (const i of coins.keys()) {
          // The relayer knows the same bytes again when it is asked a second time.
          const name = `${round} ${i}`;
          if (!signed.has(name)) signed.set(name, await sign(round, i));
          const step = signed.get(name);
          if (!step) continue;
          const id = await keep(
            ...([payer, secret, step.instructions, LIMITS.deposit] as const),
            ...([nonces[i]!, step.waitsFor] as const),
          );
          steps.push({
            ...step.brings,
            ran: async () => (await payer.relay.job(id)).status === 'landed',
          });
        }
        if (round === 0 && steps.length === 0) throw new FeesTooHighError();
        return steps;
      };
    },

    left: async (token, held, isDearer = false) => {
      const now = await around();
      const { tenths } = AHEAD[0];
      const usual = () => entry(now, coinAt(token), held, { tenths });
      const dearer = () => entry(now, coinAt(token), held, { ...DEARER, mayHoldMore: true });
      const { amount } = await (isDearer ? dearer().catch(usual) : usual());
      return amount - depositFeeOf(amount);
    },
  };
}
