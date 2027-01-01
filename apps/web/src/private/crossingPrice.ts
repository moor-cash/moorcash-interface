import {
  bridgeSteps,
  cheapestFirst,
  leftOf,
  readOffer,
  offerFor,
  takeCheapest,
} from '@moor/shielded/bridges';
import type { BridgeAsk, BridgeName, RankedOffer } from '@moor/shielded/bridges';
import type { AccountStep } from '@moor/shielded/accounts';
import { departureSteps } from '@moor/shielded/crossing-steps';
import type { AccountVenue, Departure, SaleForFees } from '@moor/shielded/crossing-steps';
import { isAddressEqual, pad, zeroAddress, zeroHash } from 'viem';
import type { Address, Hex } from 'viem';

import type { BridgePrices, PricedOffer } from '../lib/bridgePrices';
import { minOutFor } from '../lib/split';
import { priceSale, salePath } from './feeRoute';
import { FeesTooHighError, NotPossibleError } from './refusals';
import type { Route } from './route';

/**
 * What a swap to another chain brings when it leaves an EVM chain (ADR-0072), and the steps its one-time account takes.
 * Every bridge is asked, for each coin worth giving it, and the one that leaves the most after every fee is taken.
 */
export interface CrossingWish {
  /** What the Pool pays the one-time account, and how much of it. The zero address is the native coin. */
  token: Address;
  paidOut: bigint;
  /** What whoever sends the transaction is paid, in the native coin. */
  fee: bigint;
  toChain: number;
  /** What arrives there, in 32 bytes. */
  take: Hex;
  takeDecimals: number;
  slippage: number;
}

export interface PricedCrossing {
  wish: CrossingWish;
  bridge: BridgeName;
  /** The coin the bridge is given. */
  give: Address;
  /** What arrives at the price of now, and the least the order lets arrive. */
  arrives: bigint;
  least: bigint;
  /** Native coin the bridge takes on top of the amount. */
  fixed: bigint;
  seconds: number | null;
  /** Set on the first price that is known, while the other coin is still asked about: the best of both. */
  best?: Promise<PricedCrossing | null>;
  /** For `take` alone. */
  ranked: readonly RankedOffer[];
  answers: readonly PricedOffer[];
  worth: (wei: bigint) => bigint;
  gasPrice: bigint;
}

export interface TakenCrossing {
  bridge: BridgeName;
  /** The coin the bridge is given. */
  give: Address;
  steps: AccountStep[];
  arrives: bigint;
  least: bigint;
  fixed: bigint;
  seconds: number | null;
}

/** Asked what the native coin is worth when there is no fee to go by. */
const PROBE = 10n ** 15n;
/** Bridges whose orders Moor writes itself from the price, so they are not asked a second time. */
const WRITTEN_HERE: ReadonlySet<BridgeName> = new Set(['mayan', 'debridge']);

const word = (address: Address): Hex =>
  address === zeroAddress ? zeroHash : pad(address.toLowerCase() as Hex);

export type CrossingPrices = ReturnType<typeof crossingPrices>;

export function crossingPrices({
  chainId,
  venue,
  stable,
  prices,
  quoteRoute,
  gasPrice,
  now = () => Date.now() / 1_000,
}: {
  chainId: number;
  venue: AccountVenue;
  /** The coin of this chain that every bridge takes. */
  stable: Address;
  prices: BridgePrices;
  quoteRoute: (from: Address, to: Address, amount: bigint) => Promise<Route | null>;
  gasPrice: () => Promise<bigint>;
  /** Unix time. */
  now?: () => number;
}) {
  const { wrappedNative } = venue;
  const isNativeLike = (token: Address) =>
    token === zeroAddress || isAddressEqual(token, wrappedNative);

  const sale = async (from: Address, to: Address, amount: bigint) => {
    const route = await quoteRoute(from, to, amount);
    if (!route) throw new NotPossibleError('No pool sells this token right now');
    return { path: salePath(from, to, route), out: route.amountOut };
  };
  const saleForFees = async (token: Address, needs: bigint): Promise<SaleForFees> => {
    const probe = await quoteRoute(wrappedNative, token, needs);
    const priced =
      probe &&
      (await priceSale(needs, probe.amountOut, (sold) => quoteRoute(token, wrappedNative, sold)));
    if (!priced) throw new NotPossibleError('No pool sells this token for the fees right now');
    return { sold: priced.sold, path: salePath(token, wrappedNative, priced.result) };
  };

  /** How the account gets from what it is paid to `give`, and what it then has of it when the prices hold. */
  const draft = async (wish: CrossingWish, give: Address, fixed: bigint, account: Address) => {
    const { token, paidOut, fee, slippage } = wish;
    const needs = fee + fixed;
    const base: Departure = { venue, account, token, amount: paidOut, fee, fixed, give };
    const check = (left: bigint) => {
      if (left <= 0n) throw new FeesTooHighError();
      return left;
    };
    if (isNativeLike(token)) {
      const left = check(paidOut - needs);
      if (isNativeLike(give)) return { departure: base, expected: left };
      const { path, out } = await sale(wrappedNative, give, left);
      const forGive = { path, minimum: minOutFor(out, slippage) };
      return { departure: { ...base, forGive }, expected: out };
    }
    if (isNativeLike(give)) {
      const { path, out } = await sale(token, wrappedNative, paidOut);
      const minimum = minOutFor(out, slippage);
      check(minimum - needs);
      return { departure: { ...base, forGive: { path, minimum } }, expected: out - needs };
    }
    const forNative = needs > 0n ? await saleForFees(token, needs) : undefined;
    const left = check(paidOut - (forNative?.sold ?? 0n));
    const raised = { ...base, ...(forNative && { forNative }) };
    if (isAddressEqual(give, token)) return { departure: raised, expected: left };
    const { path, out } = await sale(token, give, left);
    const forGive = { path, minimum: minOutFor(out, slippage) };
    return { departure: { ...raised, forGive }, expected: out };
  };

  const askFor = (
    { toChain, take, takeDecimals }: CrossingWish,
    give: Address,
    amount: bigint,
    to: { sender: Hex; receiver: Hex; arrival: Hex },
  ): BridgeAsk => ({
    ...{ fromChain: chainId, toChain, take, takeDecimals, amount, ...to },
    give: word(give),
  });
  const NOBODY = { sender: zeroHash, receiver: zeroHash, arrival: zeroHash };

  /** The best a crossing does when this coin is given; null when no bridge takes it there. */
  const priceWith = async (
    wish: CrossingWish,
    give: Address,
    gas: bigint,
    onSome: (priced: PricedCrossing | null) => void,
  ): Promise<PricedCrossing | null> => {
    const probe = wish.fee || PROBE;
    const [{ departure, expected }, native] = await Promise.all([
      draft(wish, give, 0n, zeroAddress),
      isNativeLike(give) ? probe : sale(wrappedNative, give, probe).then(({ out }) => out),
    ]);
    const among = (answers: PricedOffer[]) =>
      bestOf(answers, { wish, give, gas, departure, expected, native, probe });
    let isOver = false;
    const all = await prices
      .offers(askFor(wish, give, expected, NOBODY), (some) => {
        // Should the rest spoil it, whoever asked hears so from the whole answer.
        void among(some).then(
          (priced) => isOver || onSome(priced),
          () => undefined,
        );
      })
      .finally(() => (isOver = true));
    return among(all);
  };

  const bestOf = async (
    answers: PricedOffer[],
    {
      wish,
      give,
      gas,
      departure,
      expected,
      native,
      probe,
    }: {
      wish: CrossingWish;
      give: Address;
      gas: bigint;
      departure: Departure;
      expected: bigint;
      /** What `probe` of the native coin is worth in `give`. */
      native: bigint;
      probe: bigint;
    },
  ): Promise<PricedCrossing | null> => {
    const top = answers.reduce(
      (best, { offer }) => (offer.arrives > best ? offer.arrives : best),
      0n,
    );
    const worth = (wei: bigint) => (wei * native * top) / (probe * expected);
    const { spend, given } = departureSteps(departure);
    const sale = spend.follows && { sale: { given, expected } };
    const costs = { ...sale, now: now(), gasPrice: gas, worth };
    const ranked = cheapestFirst(
      answers.map(({ offer }) => offer),
      costs,
    );
    const [best] = ranked;
    if (!best) return null;
    const { bridge, fixed, seconds } = best;
    // The fixed part comes out of the amount too, and what raises it is sold with a margin.
    const real =
      fixed === 0n ? { departure, expected } : await draft(wish, give, fixed, zeroAddress);
    const { arrives, least } = offerFor(best, expected, {
      given: departureSteps(real.departure).given,
      expected: real.expected,
    });
    return {
      ...{ wish, bridge, give, arrives, least, fixed, seconds },
      ...{ ranked, answers, worth, gasPrice: gas },
    };
  };

  return {
    /** Null when no bridge carries it. A bridge can take seconds over one coin and be done with the other at once. */
    price: async (
      wish: CrossingWish,
      onFirst?: (priced: PricedCrossing) => void,
    ): Promise<PricedCrossing | null> => {
      const gas = await gasPrice();
      const isStable = wish.token !== zeroAddress && isAddressEqual(wish.token, stable);
      const gives = isStable ? [stable] : [zeroAddress, stable];
      let isTold = false;
      const tell = (priced: PricedCrossing | null) => {
        if (!priced || isTold) return;
        isTold = true;
        onFirst?.({ ...priced, best });
      };
      const asked = gives.map(async (give) => {
        const priced = await priceWith(wish, give, gas, tell);
        if (gives.length > 1) tell(priced);
        return priced;
      });
      const best = Promise.allSettled(asked).then((found) => {
        const priced = found.flatMap((f) => (f.status === 'fulfilled' && f.value ? [f.value] : []));
        const failed = found.find((f) => f.status === 'rejected');
        if (priced.length === 0 && failed) throw failed.reason;
        const leaves = ({ ranked }: PricedCrossing) => ranked[0]!.left;
        return priced.reduce<PricedCrossing | null>(
          (top, one) => (top && leaves(top) >= leaves(one) ? top : one),
          null,
        );
      });
      return best;
    },

    /**
     * The steps with which the account takes the best offer, at the prices of this moment. A bridge that writes its own
     * order is asked for it now, with the real accounts, and the next one is taken when it no longer keeps its price.
     */
    take: async (
      { wish, give, ranked, answers, worth, gasPrice: gas }: PricedCrossing,
      to: { account: Address; arrival: Hex; receiver: Hex },
    ): Promise<TakenCrossing> => {
      const { left: _, ...taken } = await takeCheapest(ranked, async (bridge) => {
        const priced = answers.find(({ offer }) => offer.bridge === bridge)!;
        const { fixed } = priced.offer;
        const { departure, expected } = await draft(wish, give, fixed, to.account);
        const { steps, given, spend } = departureSteps(departure);
        const ask = askFor(wish, give, given, {
          ...{ sender: word(to.account), receiver: to.receiver, arrival: to.arrival },
        });
        const own = WRITTEN_HERE.has(bridge);
        const answer = own ? priced.answer : await prices.order(bridge, ask);
        const asked = own ? priced.asked : given;
        // As the order says it: some count in fewer digits than the token, and whoever waits for more waits for good.
        const offer = readOffer(bridge, ask, answer, asked);
        const whole = offerFor(offer, given, { given, expected });
        return {
          ...{ bridge, give, fixed, seconds: offer.seconds },
          steps: [...steps, ...bridgeSteps(bridge, ask, answer, { ...spend, asked })],
          ...{ arrives: whole.arrives, least: offer.least },
          left: leftOf(whole, { gasPrice: gas, worth: (wei) => worth(wei - fixed) }),
        };
      });
      return taken;
    },
  };
}
