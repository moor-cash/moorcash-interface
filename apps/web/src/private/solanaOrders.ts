import {
  MAX_ORDER_ROUTE_BYTES,
  RelayError,
  SOL_MINT,
  moorFeeOf,
  newSolanaOrder,
  routeMiddle,
  solanaOrderAddress,
  solanaOrderRefund,
  solanaOrderSignature,
  solanaOrderTerms,
} from '@moor/shielded';
import type {
  FeeLaneTerms,
  NotedOrder,
  PreparedTransaction,
  PublicTransfer,
  Scanner,
  ShieldedKeys,
  SolanaKey,
  SolanaOrderTerms,
  SolanaOrdersRef,
  TransactionBuilder,
} from '@moor/shielded';
import { moorSolanaOrdersAbi } from '@moor/contracts';
import { fromBase58, toBase58, type SolanaRpc } from '@moor/shielded/solana';
import {
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  keccak256,
  parseAbi,
  parseEventLogs,
  size,
  toHex,
  zeroAddress,
} from 'viem';
import type { Address, Hex, PublicClient, TransactionReceipt } from 'viem';

import { BIG_LOSS, SOLANA_LISTED, bridgeQuote, type BridgeToken } from '../lib/bridge';
import { unanswered } from '../lib/keepAsking';
import { NO_ROUTE } from '../lib/market';
import { minOutFor } from '../lib/split';
import { fromUnits } from '../lib/units';
import { SOLANA_ADDRESS_HINT } from '../lib/walletAddress';
import type { SolanaWallet } from '../lib/solanaWallet';
import { bridgeOrders } from './bridgeOrders';
import type { Done, LocalRelay, LocalToken, Progress } from './localPool';
import { priceSale, salePath } from './feeRoute';
import type { PaymentPlan } from './paymentPlan';
import type { Sent, Way } from './paymentSteps';
import { NotPossibleError } from './refusals';
import type { Route } from './route';
import { walletProblem } from './solanaRecipient';

/**
 * Swaps from the private balance to a token in a Solana wallet (ADR-0058): a withdrawal to a one-time address whose terms
 * sell what it holds for the chain's stablecoin and give that to the bridge, all in the withdrawal's own transaction.
 */

const PAID_OUT_ONLY =
  'The money left your private balance, but the swap may not have started. If it didn’t, start it from the note above.';
/** The notes are spent and no relayer says it placed the order: anyone can send the withdrawal inside it on its own. */
const paidOutOnly = (e: unknown) => {
  const cause = e instanceof Error ? e.cause : undefined;
  return cause instanceof RelayError && cause.code === 'unknown_outcome' && Boolean(cause.reason);
};

/** How long a quote stands for the swap it was shown for. */
const FRESH_MS = 60_000;
/** How long a swap waits, on its button, for the money to arrive. The bridge usually takes a few seconds. */
const ARRIVAL_MS = 60_000;
const ARRIVAL_POLL_MS = 1_500;
/** How long the bridge gets before an order can be cancelled. It fills one in seconds, or the price has left it behind. */
const PATIENCE_SECONDS = 300;
/** Each part of a refund is confirmed in the wallet, so there are not many. */
const MOST_PARTS = 16n;
/** Stablecoins in the question that only wants a token's name back. */
const LOOKUP_AMOUNT = 100n;
const BRIDGE_FEE_ABI = parseAbi([
  'function globalFixedNativeFee() view returns (uint88)',
  'function globalTransferFeeBps() view returns (uint16)',
]);

export type SolanaQuote = {
  token: BridgeToken;
  /** What arrives at the price of now, and the least an order is placed for. */
  out: number;
  least: number;
  /** Dollars for one whole token. */
  price: number | null;
  /** In the token sold. */
  moorFee: number;
  /** The bridge's own fixed fee, in the native coin. */
  bridgeFee: number;
  seconds: number | null;
  /** The part of its value the swap loses on top of the fees above; null when nobody knows the prices. */
  loss: number | null;
  /** For the engine alone: what the order's terms are made from. */
  priced: PricedOrder;
};
type PricedOrder = {
  entered: bigint;
  fee: bigint;
  /** What is swapped once the fees are out, and what one more unit of the native coin in fees would take from it. */
  left: bigint;
  forFees: { sold: bigint; owed: bigint };
  maxBridgeFee: bigint;
  maxBridgeBps: bigint;
  feeSale?: { sold: bigint; path: Hex };
  stablePath?: Hex;
  minStable: bigint;
  minTake: bigint;
  at: number;
};

export type SolanaSwapParams = {
  from: LocalToken;
  amount: string;
  /** The wallet on Solana, as people write it. */
  to: string;
  slippage: number;
  quote: SolanaQuote;
  /** The loss the user said yes to, when it was a big one. */
  acceptedLoss?: number;
};
export type SolanaSwapDone = Done & {
  /** What the order brings, in the token bought. Zero while it is still waiting at `waiting`. */
  bought: number;
  state: OpenOrder['state'] | 'arrived';
};

/** How an order ended: its money arrived, or went back into the private balance. */
export type OrderEnd = 'arrived' | 'back';
/** A swap to Solana whose money has not arrived. */
export type OpenOrder = {
  /** Its one-time address. */
  id: Address;
  /** `waiting` was never placed, `open` is with the bridge, `returned` came back to its one-time address. */
  state: 'waiting' | 'open' | 'cancelled' | 'returned';
  sold: number;
  from: LocalToken;
  /** SOL is a line of ones. */
  mint: string;
  to: string;
  /** With the bridge, it has had its time and can be cancelled. Never placed, it is too late to place it now. */
  overdue?: boolean;
  hash?: string;
  /** What came back, which is the stablecoin the order was paid in and not the token sold. */
  back?: { amount: number; token: LocalToken };
};

export type SolanaOrdering = ReturnType<typeof solanaOrdering>;

/** The first two digits of an amount: near enough for a price, and no name for the transaction that follows. */
export function roughly(amount: bigint): bigint {
  const rest = 10n ** BigInt(Math.max(amount.toString().length - 2, 0));
  return (amount / rest) * rest;
}

export const mintKey = (mint: string): SolanaKey => {
  const key = fromBase58(mint);
  return /^0x0+$/.test(key) ? SOL_MINT : key;
};

export function solanaOrdering<Wallet>({
  chainId,
  orders,
  dlnSource,
  read,
  solana,
  usd,
  usdOnSolana,
  keys,
  scanner,
  builder,
  tokenAddress,
  tokenOf,
  decimalsOf,
  spendUnits,
  wei,
  quoteRoute,
  planPayment,
  pay,
  mergeFor,
  firstFee,
  wayOf,
  beforePaying,
  callFromWallet,
  confirmed,
  isClosed,
}: {
  chainId: number;
  orders: SolanaOrdersRef;
  dlnSource: Address;
  /** Waits out a lost connection. */
  read: PublicClient;
  solana: SolanaRpc;
  /** Dollars for one whole token, from a source that is not the bridge. */
  usd: (token: LocalToken) => number | null;
  usdOnSolana: (mint: string) => Promise<number | null>;
  keys: ShieldedKeys;
  scanner: Scanner;
  builder: TransactionBuilder;
  tokenAddress: (token: LocalToken) => Address;
  tokenOf: (address: Address) => LocalToken | null;
  decimalsOf: (token: LocalToken) => number;
  spendUnits: (token: LocalToken, amount: string) => bigint;
  wei: (amount: number) => bigint;
  quoteRoute: (from: Address, to: Address, amount: bigint) => Promise<Route | null>;
  planPayment: (kind: 'withdraw', token: LocalToken, amount: bigint, fee: bigint) => PaymentPlan;
  pay: (
    progress: Progress,
    plan: () => PaymentPlan,
    merge: (plan: PaymentPlan, relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    build: (plan: PaymentPlan, relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    way: Way<Wallet>,
  ) => Promise<Sent>;
  mergeFor: (
    token: LocalToken,
  ) => (plan: PaymentPlan, relay?: FeeLaneTerms) => Promise<PreparedTransaction>;
  firstFee: (relay: LocalRelay | null | undefined) => bigint;
  /** How an action goes out, asked at the press. */
  wayOf: (relay: LocalRelay | null | undefined) => Way<Wallet>;
  /** Runs before the first proof: prices the fee for merges, and checks the wallet's gas when it is the sender. */
  beforePaying: (
    progress: Progress,
    token: LocalToken,
    fee: bigint,
    way: Way<Wallet>,
  ) => Promise<void>;
  /** Takes the wallet connected at the press, and gives what sends a call from it and waits for it. */
  callFromWallet: () => {
    account: Address;
    send: (call: { to: Address; data: Hex }, what: string, progress: Progress) => Promise<Hex>;
  };
  /** The receipt of a transaction that landed; null while no node can say. */
  confirmed: (hash: Hex) => Promise<TransactionReceipt | null>;
  isClosed: () => boolean;
}) {
  const settled = settledOrders(keys);
  const { wrappedNative, stable } = orders;
  const paysAsIs = (token: Address) =>
    token === zeroAddress || isAddressEqual(token, wrappedNative);

  const bridge = bridgeOrders({ read, dlnSource, solana });
  /** What the bridge takes as it stands: so much of the native coin, and a share of what it is given. */
  const readBridgeFees = () => {
    const at = { address: dlnSource, abi: BRIDGE_FEE_ABI } as const;
    return Promise.all([
      read.readContract({ ...at, functionName: 'globalFixedNativeFee' }),
      read.readContract({ ...at, functionName: 'globalTransferFeeBps' }),
    ]);
  };

  /** What selling `token` for `owed` of the native coin takes, with a little to spare. */
  const saleFor = async (token: Address, owed: bigint) => {
    const probe = await quoteRoute(wrappedNative, token, owed);
    const priced =
      probe &&
      (await priceSale(owed, probe.amountOut, (amountIn) =>
        quoteRoute(token, wrappedNative, amountIn),
      ));
    if (!priced) throw new NotPossibleError('No pool sells this token for the fees right now');
    return { sold: priced.sold, path: salePath(token, wrappedNative, priced.result) };
  };

  const price = async (
    from: LocalToken,
    entered: bigint,
    mint: string,
    fee: bigint,
    slippage: number,
  ): Promise<SolanaQuote> => {
    const token = tokenAddress(from);
    const moorFee = moorFeeOf(entered);
    const [maxBridgeFee, share] = await readBridgeFees();
    const owed = fee + maxBridgeFee;
    const asIs = paysAsIs(token);
    const feeSale = asIs || owed === 0n ? undefined : await saleFor(token, owed);
    const left = entered - moorFee - (feeSale?.sold ?? owed);
    if (left <= 0n) throw new NotPossibleError('The fees are more than that');
    const route = isAddressEqual(token, stable)
      ? null
      : await quoteRoute(asIs ? wrappedNative : token, stable, left);
    if (!route && !isAddressEqual(token, stable)) throw new Error(NO_ROUTE);
    const stablePath = route && salePath(asIs ? wrappedNative : token, stable, route);
    // The order travels in the withdrawal's own memos, and a launchpad's route is too long for them.
    const middles = [feeSale?.path, stablePath].map((path) => (path ? size(routeMiddle(path)) : 0));
    if (middles[0]! + middles[1]! > MAX_ORDER_ROUTE_BYTES)
      throw new NotPossibleError(`Swap it for ${tokenOf(zeroAddress) ?? 'ETH'} first`);
    const give = route?.amountOut ?? left;
    const minStable = route ? minOutFor(give, slippage) : give;
    const asked = roughly(give);
    const [offer, worth] = await Promise.all([
      bridgeQuote({ chainId, stable, amount: asked, mint }),
      usdOnSolana(mint).catch(() => null),
    ]);
    const takeFor = (amount: bigint) => (offer.out * amount) / asked;
    const minTake = takeFor(minStable);
    if (minTake === 0n) throw new NotPossibleError('Too little to send to Solana');
    // Of a token that hardly divides, rounding down may cost no more than the price is allowed to move.
    if (minTake * asked < minOutFor(offer.out * minStable, slippage))
      throw new NotPossibleError('This token doesn’t divide that finely. Swap a larger amount.');
    const show = (amount: bigint) => fromUnits(amount, offer.token.decimals);
    const price = worth ?? offer.price;
    const sold = usd(from);
    const before = sold ? fromUnits(left, decimalsOf(from)) * sold : dollars(give);
    const after = price && price * show(takeFor(give));
    return {
      token: offer.token,
      out: show(takeFor(give)),
      least: show(minTake),
      price,
      loss: after && before ? Math.max(1 - after / before, 0) : null,
      moorFee: fromUnits(moorFee, decimalsOf(from)),
      bridgeFee: fromUnits(maxBridgeFee, 18),
      seconds: offer.seconds,
      priced: {
        entered,
        fee,
        left,
        forFees: { sold: feeSale?.sold ?? owed, owed },
        maxBridgeFee,
        maxBridgeBps: BigInt(share),
        ...(feeSale && { feeSale }),
        ...(stablePath && { stablePath }),
        minStable,
        minTake,
        at: Date.now(),
      },
    };
  };

  const dollars = (amount: bigint) => fromUnits(amount, decimalsOf(tokenOf(stable) ?? ''));

  /**
   * The least an order may ask for after what was agreed to. A pricier relayer was agreed to on its own, and takes only
   * what its fee costs. Whatever else moved has to stay within the price protection.
   */
  const leastFor = (agreed: PricedOrder, now: PricedOrder, slippage: number) => {
    const least = minOutFor(agreed.minTake, slippage);
    if (now.fee <= agreed.fee) return least;
    const { sold, owed } = now.forFees;
    const more = ((now.fee - agreed.fee) * sold) / owed;
    return more < agreed.left ? (least * (agreed.left - more)) / agreed.left : 0n;
  };
  const checkLoss = (loss: number | null, accepted = 0, slippage = 0) => {
    if (loss !== null && loss > Math.max(BIG_LOSS, accepted + slippage))
      throw new NotPossibleError(
        `This swap would lose about ${Math.round(loss * 100)}% of its value on top of the fees. Nothing was sent.`,
      );
  };

  /** Wallets the chain was asked about, and what it said. */
  const wallets = new Map<string, string | null>();
  const readWallet = async (to: string) => {
    const known = wallets.get(to.trim());
    if (known !== undefined) return known;
    const problem = await walletProblem(solana, to);
    wallets.set(to.trim(), problem);
    return problem;
  };

  const orderIn = (logs: Parameters<typeof parseEventLogs>[0]['logs'], account: Address) =>
    parseEventLogs({ abi: moorSolanaOrdersAbi, eventName: 'Placed', logs }).find(
      (log) =>
        isAddressEqual(log.address, orders.address) && isAddressEqual(log.args.account, account),
    )?.args;

  /** Watches an order until it arrives or fails, or for as long as a button can be kept waiting. */
  const outcomeOf = async (orderId: Hex) => {
    const until = Date.now() + ARRIVAL_MS;
    while (Date.now() < until && !isClosed()) {
      const state = await bridge.stateOf(orderId).catch(() => 'open' as const);
      if (state !== 'open') return state;
      await new Promise((resolve) => setTimeout(resolve, ARRIVAL_POLL_MS));
    }
    return 'open';
  };

  type Ours = PublicTransfer & { order: NotedOrder };
  /** This account's orders whose money this device has not seen arrive, newest first. */
  const unsettled = () =>
    scanner
      .transfers()
      .reverse()
      .filter(
        (t): t is Ours =>
          t.order !== undefined &&
          isAddressEqual(t.order.contract, orders.address) &&
          !settled.end(t.account),
      );
  const termsOf = (t: Ours) => solanaOrderTerms(t.order, orders, keys.spending);

  /** Its order at the bridge, from the withdrawal's own transaction where that placed it. */
  const placedId = async (t: Ours): Promise<Hex | null> => {
    const receipt = t.transactionHash && (await confirmed(t.transactionHash));
    const own = receipt && orderIn(receipt.logs, t.account);
    if (own) return own.orderId;
    const id = await read.readContract({
      address: orders.address,
      abi: moorSolanaOrdersAbi,
      functionName: 'orderOf',
      args: [termsOf(t)],
    });
    return /^0x0+$/.test(id) ? null : id;
  };

  const isTooLate = (terms: SolanaOrderTerms) => Date.now() / 1000 > Number(terms.deadline);
  const isOverdue = async ({ time, blockNumber }: Ours) => {
    const placed = time ?? (await read.getBlock({ blockNumber })).timestamp;
    return Date.now() / 1000 - Number(placed) > PATIENCE_SECONDS;
  };

  const find = (id: Address) => {
    const found = unsettled().find((t) => t.account === id);
    if (!found) throw new Error('This swap has already arrived.');
    return found;
  };

  /** Orders whose address was empty at the last look. Not kept: a node behind the others also finds nothing there. */
  const gone = new Set<Address>();
  /** What an order's address holds of the user's: the token withdrawn, or what the order gave once it was placed. */
  const waitsAt = async (t: Ours, placed: boolean) => {
    const token = placed ? stable : t.order.token;
    return { token, amount: await heldAt(token, t.account) };
  };

  const heldAt = (token: Address, account: Address) =>
    token === zeroAddress
      ? read.getBalance({ address: account })
      : read.readContract({
          address: token,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [account],
        });

  /**
   * As much of `amount` as the token lets go in one transfer. A few tokens have a limit there, and what a stranger sends
   * to the address can lift the whole above it. All of it when no part goes either: the refund then says why.
   */
  const atOnce = async (token: Address, from: Address, amount: bigint) => {
    if (token === zeroAddress) return amount;
    for (let part = amount; part > 0n && amount / part <= MOST_PARTS; part /= 2n) {
      const args = [orders.address, part] as const;
      const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args });
      const goes = await read.call({ account: from, to: token, data }).then(
        () => true,
        // A node that does not answer says nothing about the token.
        (e: unknown) => unanswered(e),
      );
      if (goes) return part;
    }
    return amount;
  };

  return {
    /** How an order ended, or null while its money is still to arrive. */
    endOf: (order: Address): OrderEnd | null =>
      settled.end(order) ?? (gone.has(order) ? 'back' : null),
    /** What is wrong with a wallet on Solana, in words for its field; null when money can go there. */
    checkWallet: (to: string): string | null => {
      try {
        const written = toBase58(fromBase58(to.trim()));
        return SOLANA_LISTED.some((t) => t.mint === written) ? SOLANA_ADDRESS_HINT.program : null;
      } catch {
        return SOLANA_ADDRESS_HINT.format;
      }
    },
    /** The same, by what the chain has at that address. */
    readWallet,
    /** The token at an address there, by the bridge's own list; it says so when nobody trades it. */
    tokenAt: async (mint: string): Promise<BridgeToken> => {
      const amount = LOOKUP_AMOUNT * 10n ** BigInt(decimalsOf(tokenOf(stable) ?? ''));
      return (await bridgeQuote({ chainId, stable, amount, mint })).token;
    },
    /** `relayFee` in the native coin. Null for an amount of nothing. */
    quote: async (
      from: LocalToken,
      amount: string,
      mint: string,
      slippage: number,
      relayFee = 0,
    ): Promise<SolanaQuote | null> => {
      const entered = spendUnits(from, amount);
      return entered > 0n ? price(from, entered, mint, wei(relayFee), slippage) : null;
    },
    swap: async (
      { from, amount, to, slippage, quote, acceptedLoss }: SolanaSwapParams,
      progress: Progress,
      relay?: LocalRelay | null,
    ): Promise<SolanaSwapDone> => {
      const way = wayOf(relay);
      const entered = spendUnits(from, amount);
      const receiver = fromBase58(to.trim());
      const { mint, decimals } = quote.token;
      const fee = firstFee(relay);
      checkLoss(quote.loss, acceptedLoss);
      const problem = await readWallet(to);
      if (problem) throw new NotPossibleError(problem);
      await beforePaying(progress, from, fee, way);
      const { tx, ...done } = await pay(
        progress,
        () => planPayment('withdraw', from, entered, fee),
        mergeFor(from),
        async (_, terms) => {
          const now = terms?.relayerFee ?? 0n;
          let { priced } = quote;
          if (
            priced.fee !== now ||
            priced.entered !== entered ||
            Date.now() - priced.at > FRESH_MS
          ) {
            const again = await price(from, entered, mint, now, slippage);
            checkLoss(again.loss, Math.max(quote.loss ?? 0, acceptedLoss ?? 0), slippage);
            priced = again.priced;
          }
          if (priced.minTake < leastFor(quote.priced, priced, slippage))
            throw new NotPossibleError('The price moved. Check the new one and try again.');
          const order = newSolanaOrder({
            ...priced,
            orders,
            spending: keys.spending,
            token: tokenAddress(from),
            paidOut: entered - moorFeeOf(entered),
            takeToken: mintKey(mint),
            receiver,
            deadline: builder.relayedUntil(),
          });
          return builder.withdrawToSolana({ amount: entered, orders, terms: order });
        },
        way,
      ).catch((e: unknown) => {
        throw paidOutOnly(e) ? new Error(PAID_OUT_ONLY, { cause: e }) : e;
      });
      const terms = tx.solanaOrder!.terms;
      const account = solanaOrderAddress(orders, terms);
      const receipt = await confirmed(done.txHash as Hex);
      const order = receipt && orderIn(receipt.logs, account);
      const waiting = account;
      if (receipt && !order) return { ...done, bought: 0, state: 'waiting', waiting };
      const bought = fromUnits(order?.take ?? terms.minTake, decimals);
      // Without a receipt nobody knows yet whether it was placed; the list of open orders asks again.
      if (!order) return { ...done, bought, state: 'open', waiting };
      progress('Arriving on Solana');
      const state = await outcomeOf(order.orderId);
      if (state !== 'arrived') return { ...done, bought, state, waiting };
      settled.add(account, 'arrived');
      return { ...done, bought, state };
    },
    /** Every swap to Solana that has not arrived, newest first. */
    open: async (): Promise<OpenOrder[]> => {
      const found = await Promise.all(
        unsettled().map(async (t): Promise<OpenOrder | null> => {
          const orderId = await placedId(t);
          const state = orderId ? await bridge.stateOf(orderId) : 'waiting';
          if (state === 'arrived') {
            settled.add(t.account, 'arrived');
            return null;
          }
          let back: OpenOrder['back'];
          if (state === 'waiting' || state === 'returned') {
            const { token, amount } = await waitsAt(t, orderId !== null);
            if (amount === 0n) {
              gone.add(t.account);
              return null;
            }
            const name = tokenOf(token);
            if (state === 'returned' && name)
              back = { amount: fromUnits(amount, decimalsOf(name)), token: name };
          }
          gone.delete(t.account);
          const from = tokenOf(t.token) ?? 'token';
          return {
            id: t.account,
            state,
            sold: fromUnits(t.amount, decimalsOf(from)),
            from,
            mint: toBase58(t.order.takeToken),
            to: toBase58(t.order.receiver),
            ...(state === 'open' && { overdue: await isOverdue(t) }),
            ...(state === 'waiting' && { overdue: isTooLate(termsOf(t)) }),
            ...(t.transactionHash && { hash: t.transactionHash }),
            ...(back && { back }),
          };
        }),
      );
      return found.filter((o) => o !== null);
    },
    /** Places an order a relayer left waiting. The wallet that does it is paid the relayer's part. */
    place: async (id: Address, progress: Progress): Promise<Hex> => {
      const { send } = callFromWallet();
      const terms = termsOf(find(id));
      if (isTooLate(terms))
        throw new NotPossibleError(
          'The price of this swap is no longer current. Take the money back.',
        );
      const call = { abi: moorSolanaOrdersAbi, functionName: 'place', args: [terms] } as const;
      await read.simulateContract({ address: orders.address, ...call }).catch((e: unknown) => {
        throw new Error('The price moved too far for this swap. Take the money back instead.', {
          cause: e,
        });
      });
      return send({ to: orders.address, data: encodeFunctionData(call) }, 'The swap', progress);
    },
    /**
     * Ends an order the bridge has not filled, so that its money comes back to the order's address. Only the order's own
     * key can, on Solana, where it holds nothing: `wallet` pays.
     */
    cancel: async (id: Address, wallet: SolanaWallet, progress: Progress): Promise<string> => {
      const found = find(id);
      const orderId = await placedId(found);
      if (!orderId) throw new NotPossibleError('This swap was never placed. Take the money back.');
      return bridge.cancel(
        {
          orderId,
          orderKey: termsOf(found).orderKey,
          refundTo: id,
          sign: (message) => solanaOrderSignature(keys.spending, found.order.salt, message),
        },
        wallet,
        progress,
      );
    },
    /** Puts the money of an order that was never placed, or came back, into the private balance again. */
    takeBack: async (id: Address, progress: Progress): Promise<Hex> => {
      const { account, send } = callFromWallet();
      const found = find(id);
      const terms: SolanaOrderTerms = termsOf(found);
      const { token, amount } = await waitsAt(found, (await placedId(found)) !== null);
      if (amount === 0n) throw new Error('This money is no longer waiting.');
      const putBack = async (part: bigint, fee: bigint) => {
        const tx = await builder.deposit({ token, amount: part });
        try {
          const call = await solanaOrderRefund({
            chainId,
            contract: orders.address,
            terms,
            spending: keys.spending,
            tx,
            fee,
            feeTo: account,
            deadline: tx.extData.deadline,
          });
          return await send(call, 'The refund', progress);
        } finally {
          builder.release(tx);
        }
      };
      const part = await atOnce(token, id, amount);
      // The bridge gives its fixed fee back as the native coin. Next to a token it goes to the sender.
      let hash = await putBack(part, token === zeroAddress ? 0n : await heldAt(zeroAddress, id));
      for (let left = amount - part; left > 0n; left -= part) {
        hash = await putBack(left < part ? left : part, 0n);
      }
      settled.add(id, 'back');
      return hash;
    },
  };
}

const SETTLED_KEY = 'moor.orders.settled';
/** Far more than anyone has open; the oldest are only asked about once more. */
const SETTLED_KEPT = 500;
/** After the mark of an order whose money went back into the private balance. */
const BACK = '<';

/**
 * The orders this device has seen arrive, so the bridge is not asked about all of an account's orders together on every
 * visit. Kept as marks that say nothing without the account's own keys.
 */
export function settledOrders(keys: Pick<ShieldedKeys, 'ivk'>) {
  const mark = (order: Address) =>
    keccak256(toHex(`moor/order-mark/${keys.ivk}/${order.toLowerCase()}`)).slice(2, 18);
  const load = (): string[] => {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTLED_KEY) ?? '[]') as unknown;
      return Array.isArray(saved) ? saved.filter((m) => typeof m === 'string') : [];
    } catch {
      return [];
    }
  };
  let marks = load();
  return {
    end: (order: Address): OrderEnd | null => {
      const own = mark(order);
      if (marks.includes(own)) return 'arrived';
      return marks.includes(own + BACK) ? 'back' : null;
    },
    add: (order: Address, end: OrderEnd) => {
      const own = end === 'back' ? mark(order) + BACK : mark(order);
      marks = [...new Set([...load(), own])].slice(-SETTLED_KEPT);
      try {
        localStorage.setItem(SETTLED_KEY, JSON.stringify(marks));
      } catch {
        // Without storage the bridge is asked again next time.
      }
    },
  };
}
