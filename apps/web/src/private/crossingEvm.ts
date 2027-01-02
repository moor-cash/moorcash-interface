import {
  NATIVE_FEE_KEY,
  RelayError,
  crossingAccount,
  crossingKey,
  depositFeeOf,
  depositReserve,
  evmDoor,
  leaveStep,
  orderRelayers,
  rankRelayers,
  stepState,
  type FeeLaneTerms,
  type PreparedTransaction,
  type RelayerListing,
  type Scanner,
  type ShieldedKeys,
  type TransactionBuilder,
} from '@moor/shielded';
import { SOLANA_CHAIN, evmAddress } from '@moor/shielded/bridges';
import type { AccountVenue } from '@moor/shielded/crossing-steps';
import { isAddressEqual, pad, zeroAddress, zeroHash } from 'viem';
import type { Address, Hex, PublicClient } from 'viem';

import { bridgePrices } from '../lib/bridgePrices';
import type { ChainId } from '../lib/market';
import type { CrossingsAt } from '../lib/crossingsAt';
import { fromUnits, toUnits } from '../lib/units';
import { crossingAhead, type CrossingAheadOptions } from './crossingAhead';
import { crossingPrices, type PricedCrossing } from './crossingPrice';
import { CROSSING_GAS, crossingSide } from './crossingSide';
import type { CrossingEngine, CrossingPrice } from './crossings';
import { priceSale } from './feeRoute';
import { feeForGas } from './gasShare';
import type { LocalRelay, LocalToken, Progress } from './localPool';
import type { PaymentPlan } from './paymentPlan';
import type { RunOne, Sent, Way } from './paymentSteps';
import { FeesTooHighError, NotPossibleError } from './refusals';
import type { Route } from './route';
import { settledOrders } from './solanaOrders';

type Paying<Wallet> = {
  planPayment: (kind: 'withdraw', token: LocalToken, amount: bigint, fee: bigint) => PaymentPlan;
  pay: (
    progress: Progress,
    plan: () => PaymentPlan,
    merge: (plan: PaymentPlan, relay?: FeeLaneTerms) => Promise<PreparedTransaction>,
    build: (
      plan: PaymentPlan,
      relay?: FeeLaneTerms,
      relayer?: { address: Address },
    ) => Promise<PreparedTransaction>,
    way: Way<Wallet>,
    onStep: undefined,
    gas: bigint,
  ) => Promise<Sent>;
  mergeFor: (
    token: LocalToken,
  ) => (plan: PaymentPlan, relay?: FeeLaneTerms) => Promise<PreparedTransaction>;
  firstFee: (relay: LocalRelay | null | undefined) => bigint;
  wayOf: (relay: LocalRelay | null | undefined) => Way<Wallet>;
  beforePaying: (
    progress: Progress,
    token: LocalToken,
    fee: bigint,
    way: Way<Wallet>,
  ) => Promise<void>;
  runOne: RunOne<Wallet>;
};

const word = (address: Address): Hex => pad(address.toLowerCase() as Hex);
/** Less than this at an account is a stranger's, or not worth the fee of fetching it. In dollars. */
const LEAST_WORTH = 0.05;
/** Money that has arrived is brought in without another question, as long as the fee has not run away since. */
const MOST_FEE_RISE = 2;
/**
 * The fees a step is signed for before its money is there, in tenths of the fee of now. The relayer takes the lowest that
 * pays for the gas of the moment, so the first has a little room in it and the others are for a network that gets dearer.
 */
const FEES_AHEAD = [12n, 30n, 100n] as const;
/** A node is given that long to show what became of an order, before it is asked anew. */
const RECEIPT_WITHIN_MS = 10_000;

const isPriced = (price: CrossingPrice): price is PricedCrossing => 'wish' in price;

/** An EVM chain's part in the swaps between chains: the engine `crossings` runs, and the price of leaving from here. */
export function evmCrossings<Wallet extends { account: Address }>({
  id,
  chainId,
  at,
  pool,
  router,
  wrappedNative,
  keys,
  scanner,
  builder,
  early,
  deposit,
  read,
  quoteRoute,
  usd,
  tokenAddress,
  tokenOf,
  decimalsOf,
  listRelayers,
  paying: { planPayment, pay, mergeFor, firstFee, wayOf, beforePaying, runOne },
}: {
  id: ChainId;
  chainId: number;
  at: CrossingsAt;
  pool: Address;
  /** The router the Pool sells through. */
  router: () => Promise<Address>;
  wrappedNative: Address;
  keys: ShieldedKeys;
  scanner: Scanner;
  builder: TransactionBuilder;
  early: CrossingAheadOptions['early'];
  deposit: (params: {
    token: Address;
    amount: bigint;
    validFor?: bigint;
  }) => Promise<PreparedTransaction>;
  /** Waits out a lost connection. */
  read: PublicClient;
  quoteRoute: (from: Address, to: Address, amount: bigint) => Promise<Route | null>;
  /** Dollars for one whole token; null when nobody says. */
  usd: (token: LocalToken) => number | null;
  tokenAddress: (token: LocalToken) => Address;
  tokenOf: (address: Address) => LocalToken | null;
  decimalsOf: (token: LocalToken) => number;
  listRelayers: () => readonly RelayerListing[];
  paying: Paying<Wallet>;
}): CrossingEngine {
  const coinAt = (address: Address) => {
    const name = tokenOf(isAddressEqual(address, wrappedNative) ? zeroAddress : address);
    return name ? { token: name, decimals: decimalsOf(name) } : null;
  };
  const proofs = crossingAhead({
    ...{ contract: at.accounts, early },
    prove: (withdrawal, signal) =>
      builder.withdrawToCrossing({ ...withdrawal, fee: 0n, ...(signal && { ahead: { signal } }) }),
  });
  const sideNow = async () => {
    const venue: AccountVenue = { wrappedNative, router: await router() };
    return crossingSide({
      ...{ chainId, contract: at.accounts, venue, spending: keys.spending, quoteRoute, deposit },
      prices: crossingPrices({
        ...{ chainId, venue, stable: at.stable, prices: bridgePrices(at.prices), quoteRoute },
        gasPrice: () => read.getGasPrice(),
      }),
      withdraw: proofs.withdraw,
      hold: (tx) => builder.hold(tx),
      release: (tx) => builder.release(tx),
      reserveOf: (token) => depositReserve(read, pool, token),
      chainTime: async () => (await read.getBlock()).timestamp,
      decimalsOf: (token) => coinAt(token)?.decimals ?? 18,
    });
  };

  const withdrawn = ({
    token,
    amount,
    to,
  }: Parameters<NonNullable<CrossingEngine['proveAhead']>>[0]) => ({
    ...{ token: tokenAddress(token), amount, toChain: to.chain, take: to.take },
    ...(to.receiver && { receiver: to.receiver }),
  });

  const publishedFee = (relayer: RelayerListing) =>
    relayer.feeByChain[String(chainId)]?.[NATIVE_FEE_KEY] ?? 0n;
  /** A draw of its own for money that comes in: nobody is there to be shown one. */
  const drawn = (): LocalRelay => ({
    order: orderRelayers(rankRelayers(listRelayers(), chainId)).map(({ relayer }) => relayer),
    confirmFeeIncrease: ({ previousFee, newFee }) =>
      Promise.resolve(newFee <= previousFee * MOST_FEE_RISE),
  });

  const dollars = (token: Hex, amount: bigint) => {
    const name = tokenOf(evmAddress(token));
    const price = name && usd(name);
    return price ? fromUnits(amount, decimalsOf(name)) * price : null;
  };

  return {
    ...{ id, chain: chainId, owner: keys.spending, door: evmDoor(read) },
    returns: [zeroHash, word(wrappedNative), word(at.stable)],
    settled: settledOrders(keys),
    accountOf: (owner, salt, side) => word(crossingAccount(at.accounts, owner, salt, side)),
    named: (token) => coinAt(evmAddress(token)),
    written: (token) => ({ take: word(tokenAddress(token)), decimals: decimalsOf(token) }),
    dollars,
    isWorth: (token, amount) => (dollars(token, amount) ?? LEAST_WORTH) >= LEAST_WORTH,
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
    quote: async ({ token, amount, ...to }, published, onFirst) => {
      const fee = feeForGas(published, CROSSING_GAS.leave);
      const wish = { ...to, token: tokenAddress(token), entered: amount, fee };
      return (await sideNow()).quote(wish, onFirst);
    },
    proveAhead: ({ token, amount, to }) => {
      // The notes have to be combined first, and it is proved over the note that makes.
      if (planPayment('withdraw', token, amount, 0n).merges === 0)
        proofs.start(withdrawn({ token, amount, to }));
    },
    dropAhead: proofs.drop,
    leave: async ({ token, amount, agreed, slippage, to }, progress, relay) => {
      if (!isPriced(agreed)) throw new Error('This price is for leaving from another chain.');
      const side = await sideNow();
      const fee = firstFee(relay);
      const way = wayOf(
        relay && {
          ...relay,
          confirmFeeIncrease: async (increase) => {
            const more = toUnits(increase.newFee.toFixed(18), 18);
            if (bears(more)) return true;
            const yes = await relay.confirmFeeIncrease(increase);
            if (yes) agreeTo(more);
            return yes;
          },
        },
      );
      const { crossing, build, taken, ends, bears, agreeTo } = side.leave({
        ...{ token: tokenAddress(token), entered: amount, agreed, slippage },
        ...{ toChain: to.chain, take: to.take, takeDecimals: to.takeDecimals },
        crossing: proofs.crossingFor(withdrawn({ token, amount, to })),
        wallet: way.relay ? null : way.wallet.account,
      });
      await beforePaying(progress, token, fee, way);
      const {
        tx: _,
        job,
        ...done
      } = await pay(
        progress,
        () => planPayment('withdraw', token, amount, fee),
        mergeFor(token),
        (_plan, terms, relayer) => build(terms, relayer),
        way,
        undefined,
        CROSSING_GAS.leave,
      );
      const { arrives, least, seconds } = taken()!;
      const left = { ...done, crossing, arrives, least, seconds };
      if (!done.relayer || !job) return left;
      const [hash, by] = [done.txHash as Hex, { chain: chainId, relayer: done.relayer, job }];
      return {
        ...left,
        // The price alone could promise more than the order brings, and a step that waits for that waits for good.
        ends: async () => {
          const sent = await read.waitForTransactionReceipt({ hash, timeout: RECEIPT_WITHIN_MS });
          return { by, ...ends(sent.logs) };
        },
      };
    },
    readAgain: () => scanner.sync(),
    deposited: (account) =>
      scanner
        .transfers()
        .filter(({ kind, account: from }) => kind === 'deposit' && word(from) === account)
        .map(({ token, amount }) => ({ token: word(token), amount })),
    waiting: ({ owner, salt, side: end, coins, by }) => {
      const options = { allowHttp: true };
      const { secret } = crossingKey(owner, salt, end);
      const isFromSolana = by.chain === SOLANA_CHAIN;
      // The relayer that sent it there goes by another name here, so each of them is asked.
      const among = listRelayers().filter(
        (relayer) =>
          publishedFee(relayer) > 0n &&
          (isFromSolana || relayer.address.toLowerCase() === by.relayer.toLowerCase()),
      );
      const signers = among.map((relayer) => {
        const fee = feeForGas(publishedFee(relayer), CROSSING_GAS.putIn);
        type Sign = ReturnType<ReturnType<typeof crossingSide>['waiting']>;
        let sign: Sign | null = null;
        const signed = new Map<number, Awaited<ReturnType<Sign>>>();
        return {
          relayer,
          /** The same again for a round that was signed before, which the relayer knows as one step. */
          sign: async (round: number) => {
            sign ??= (await sideNow()).waiting({
              ...{
                secret,
                sender: relayer,
                fees: FEES_AHEAD.map((tenths) => (fee * tenths) / 10n),
              },
              coins: coins.map(({ token, amounts }) => ({ token: evmAddress(token), amounts })),
            });
            if (!signed.has(round)) signed.set(round, await sign(round));
            return signed.get(round)!;
          },
        };
      });
      const leaveWith = async ({ relayer, sign }: (typeof signers)[number], round: number) => {
        const signed = await sign(round);
        if (round === 0 && signed.length === 0) throw new FeesTooHighError();
        return Promise.all(
          signed.map(async ({ token, needs, tx }) => {
            const { contract, data } = tx.run!;
            const swap = { job: by.job, ...(isFromSolana && { from: SOLANA_CHAIN }) };
            const waitsFor = { ...swap, token, amount: needs };
            const id = await leaveStep(
              relayer,
              { chainId, run: { contract, data }, waitsFor },
              options,
            );
            return {
              ...{ token: word(token), amount: tx.extData.extAmount - tx.fees.moorFee },
              ran: async () => (await stepState(relayer, id, options)).status === 'confirmed',
            };
          }),
        );
      };
      let open = signers;
      return async (round) => {
        for (const signer of open) {
          try {
            const steps = await leaveWith(signer, round);
            // Once one has taken a step, the swap is known to it alone.
            open = [signer];
            return steps;
          } catch (e) {
            if (round > 0 || !(e instanceof RelayError)) throw e;
          }
        }
        throw new NotPossibleError('No relayer can wait for it');
      };
    },
    putIn: async ({ owner, salt, side: end, held }, progress) => {
      const { secret } = crossingKey(owner, salt, end);
      const side = await sideNow();
      const build = side.putIn({ secret, token: evmAddress(held.token), amount: held.amount });
      const { tx, txHash } = await runOne(progress, build, { relay: drawn() }, CROSSING_GAS.putIn);
      return { txHash, amount: tx.extData.extAmount - tx.fees.moorFee };
    },
    left: async (token, amount, isDearer = false) => {
      const address = evmAddress(token);
      const [first] = drawn().order;
      const listing = listRelayers().find((r) => r.address === first?.address);
      if (!listing)
        throw new NotPossibleError('No relayer can bring it into your private balance right now');
      const now = feeForGas(publishedFee(listing), CROSSING_GAS.putIn);
      const costOf = async (fee: bigint) => {
        if (fee === 0n || address === zeroAddress || isAddressEqual(address, wrappedNative))
          return fee;
        const probe = await quoteRoute(wrappedNative, address, fee);
        const priced =
          probe &&
          (await priceSale(fee, probe.amountOut, (sold) =>
            quoteRoute(address, wrappedNative, sold),
          ));
        if (!priced) throw new NotPossibleError('No pool sells this token for the fees right now');
        return priced.sold;
      };
      const [usual, dearer] = FEES_AHEAD.map((tenths) => (now * tenths) / 10n) as [bigint, bigint];
      let costs = await costOf(isDearer ? dearer : usual);
      // A step whose fee would take all of it is never signed, so the usual one is all that can happen.
      if (isDearer && costs >= amount) costs = await costOf(usual);
      if (costs >= amount) throw new FeesTooHighError();
      return amount - costs - depositFeeOf(amount - costs);
    },
  };
}
