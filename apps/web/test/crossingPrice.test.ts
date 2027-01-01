import { getAddress, pad, slice, zeroAddress, zeroHash } from 'viem';
import type { Address, Hex } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { readOffer, scaledOffer } from '@moor/shielded/bridges';
import type { BridgeAsk, BridgeName, BridgeOffer } from '@moor/shielded/bridges';
import mayan from '../../../packages/shielded/test/fixtures/bridges/mayan-base-bnb.json';
import type { PricedOffer } from '../src/lib/bridgePrices';
import { crossingPrices } from '../src/private/crossingPrice';
import type { CrossingWish, PricedCrossing } from '../src/private/crossingPrice';
import type { Route } from '../src/private/route';

const WETH: Address = '0x4200000000000000000000000000000000000006';
const USDC: Address = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const TOKEN: Address = '0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22';
const ROUTER: Address = '0x00000000000000000000000000000000000000a1';
const ETH = 10n ** 18n;
const word = (address: string) => pad(address.toLowerCase() as Hex);
/** In dollars for one whole unit, with the unit's digits. */
const WORTH: Record<Address, [number, number]> = {
  [WETH]: [3_000, 18],
  [USDC]: [1, 6],
  [TOKEN]: [3_200, 18],
};
const wish: CrossingWish = {
  ...{ token: USDC, paidOut: 200_000_000n, fee: ETH / 10_000n },
  ...{ toChain: 56, take: word('0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d'), takeDecimals: 18 },
  slippage: 0.005,
};

let sold: [Address, Address, bigint][];
/** What each bridge pays out of a hundred, by the coin it is given; native is the zero word. */
let shares: Partial<Record<BridgeName, number | { native: number; stable: number }>>;
let fixed: Partial<Record<BridgeName, bigint>>;
let asked: BridgeAsk[];

const quoteRoute = (from: Address, to: Address, amount: bigint): Promise<Route | null> => {
  sold.push([from, to, amount]);
  const [[a, da], [b, db]] = [WORTH[from]!, WORTH[to]!];
  const amountOut =
    (((amount * BigInt(a)) / BigInt(b)) * 10n ** BigInt(db) * 999n) / 10n ** BigInt(da) / 1_000n;
  return Promise.resolve({
    ...{ amountOut, via: [], label: '' },
    hops: [{ version: 3, fee: 500 }] as unknown as Route['hops'],
  });
};
const offers = (ask: BridgeAsk): Promise<PricedOffer[]> => {
  asked.push(ask);
  const isNative = ask.give === zeroHash;
  const dollars = isNative ? (ask.amount * 3_000n) / 10n ** 12n : ask.amount;
  return Promise.resolve(
    (Object.entries(shares) as [BridgeName, number | { native: number; stable: number }][]).map(
      ([bridge, share]): PricedOffer => {
        const of = typeof share === 'number' ? share : isNative ? share.native : share.stable;
        const arrives = (dollars * 10n ** 12n * BigInt(Math.round(of * 1_000))) / 100_000n;
        const offer: BridgeOffer = {
          ...{ bridge, arrives, least: arrives, fixed: fixed[bridge] ?? 0n },
          ...{ seconds: 10, until: null },
        };
        return { offer, answer: {}, asked: ask.amount };
      },
    ),
  );
};
const engine = (more = {}) =>
  crossingPrices({
    chainId: 8453,
    venue: { wrappedNative: WETH, router: ROUTER },
    stable: USDC,
    prices: { offers, order: () => Promise.reject(new Error('not asked')) },
    quoteRoute,
    gasPrice: () => Promise.resolve(10n ** 7n),
    ...more,
  });

beforeEach(() => {
  [sold, asked, fixed] = [[], [], {}];
  shares = { relay: 99.9, debridge: 99.95, mayan: 99.5 };
});

describe('the price of a crossing', () => {
  it('is that of the bridge that leaves the most after its fixed part', async () => {
    // 0.001 ETH is three dollars, which costs more than the better rate brings.
    fixed = { debridge: ETH / 1_000n };
    const priced = (await engine().price(wish))!;
    expect(priced.bridge).toBe('relay');
    expect(priced.give).toBe(USDC);
    // 200 USDC less what is sold for a fee of 0.0001 ETH, which is about 31 cents.
    expect(Number(priced.arrives) / 1e18).toBeCloseTo((200 - 0.31) * 0.999, 1);
    expect((await engine().price({ ...wish, paidOut: 200_000_000_000n }))!.bridge).toBe('debridge');
  });

  it('takes the fixed part out of the amount when that bridge is the cheapest all the same', async () => {
    [shares, fixed] = [{ debridge: 99.95 }, { debridge: ETH / 1_000n }];
    const priced = (await engine().price(wish))!;
    expect(Number(priced.arrives) / 1e18).toBeCloseTo((200 - 1.03 * 3.3) * 0.9995, 1);
  });

  it('compares giving the native coin with selling it for the stablecoin first', async () => {
    const native = { ...wish, token: zeroAddress, paidOut: ETH };
    shares = { relay: { native: 99.9, stable: 99.9 } };
    expect((await engine().price(native))!.give).toBe(zeroAddress);
    shares = { relay: { native: 99, stable: 99.9 } };
    const priced = (await engine().price(native))!;
    expect(priced.give).toBe(USDC);
    // A sale may bring a little less than it says. Relay's order is for that, and nobody knows that more brings more.
    const sale = 2_997;
    expect(Number(priced.arrives) / 1e18).toBeCloseTo((sale - 0.3) * 0.995 * 0.999, 0);
    expect(priced.least).toBe(priced.arrives);
    shares = { debridge: { native: 99, stable: 99.9 } };
    const other = (await engine().price(native))!;
    expect(other.least).toBeLessThan((other.arrives * 996n) / 1_000n);
    const gives = [zeroHash, word(USDC)];
    expect(asked.map(({ give }) => give)).toEqual([...gives, ...gives, ...gives]);
  });

  it('is there from the first answer on, which knows of the best one that is still to come', async () => {
    shares = { debridge: { native: 99.9, stable: 99 } };
    let answer = () => {};
    const slow = new Promise<void>((resolve) => (answer = resolve));
    const first = vi.fn<(priced: PricedCrossing) => void>();
    const { price } = engine({
      prices: {
        offers: async (ask: BridgeAsk) => {
          if (ask.give === zeroHash) await slow;
          return offers(ask);
        },
      },
    });
    const all = price({ ...wish, token: zeroAddress, paidOut: ETH }, first);
    await vi.waitFor(() => expect(first).toHaveBeenCalled());
    const shown = first.mock.calls[0]![0];
    expect(shown.give).toBe(USDC);
    answer();
    expect((await shown.best)!.give).toBe(zeroAddress);
    expect((await all)!.give).toBe(zeroAddress);
    expect(first).toHaveBeenCalledOnce();
  });

  it('is there once one bridge has answered, for a coin that is only given as it is', async () => {
    fixed = { debridge: ETH / 1_000n };
    let answer = () => {};
    const slow = new Promise<void>((resolve) => (answer = resolve));
    const first = vi.fn<(priced: PricedCrossing) => void>();
    const { price } = engine({
      prices: {
        offers: async (ask: BridgeAsk, onSome?: (some: PricedOffer[]) => void) => {
          const all = await offers(ask);
          onSome?.(all.filter(({ offer }) => offer.bridge === 'mayan'));
          await slow;
          return all;
        },
      },
    });
    const all = price(wish, first);
    await vi.waitFor(() => expect(first).toHaveBeenCalled());
    const shown = first.mock.calls[0]![0];
    expect(shown.bridge).toBe('mayan');
    answer();
    expect((await shown.best)!.bridge).toBe('relay');
    expect((await all)!.bridge).toBe('relay');
    expect(first).toHaveBeenCalledOnce();
  });

  it('asks about what is left once the fees are out, never about the amount typed', async () => {
    await engine().price(wish);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.amount).toBeLessThan(200_000_000n - 300_000n);
  });

  it('is null where no bridge goes, and a refusal where the fees are more than the amount', async () => {
    shares = {};
    expect(await engine().price(wish)).toBeNull();
    await expect(engine().price({ ...wish, paidOut: 1_000n })).rejects.toMatchObject({
      name: 'NotPossibleError',
    });
  });
});

describe('the steps of a crossing', () => {
  const account = getAddress(pad('0xacc', { size: 20 }));
  const there = word('0x0000000000000000000000000000000000000b0b');
  const real = {
    offers: (ask: BridgeAsk): Promise<PricedOffer[]> => {
      const at = 100_000_000n;
      const offer = readOffer('mayan', { ...ask, amount: at }, mayan.answer);
      const scaled = scaledOffer({ ...offer, until: null }, ask.amount, at);
      return Promise.resolve([{ offer: scaled, answer: mayan.answer, asked: at }]);
    },
    order: () => Promise.reject(new Error('Mayan’s order is written here')),
  };

  it('end with the chosen bridge, for exactly what is left', async () => {
    const at = engine({ prices: real, now: () => 0 });
    const priced = (await at.price({ ...wish, paidOut: 104_000_000n }))!;
    const taken = await at.take(priced, { account, arrival: there, receiver: there });
    expect(taken.bridge).toBe('mayan');
    expect(taken.steps.at(-1)!.target).toBe('0x40fFE85A28DC9993541449464d7529a922142960');
    // The sale for the fee pays the account, and nobody else.
    expect(taken.steps[1]!.target).toBe(ROUTER);
    expect(taken.steps[1]!.data).toContain(account.slice(2).toLowerCase());
    expect(taken.least).toBeGreaterThanOrEqual((priced.least * 999n) / 1_000n);
  });

  it('let no less arrive than they say, to the last digit', async () => {
    const at = engine({ prices: real, now: () => 0 });
    const priced = (await at.price({ ...wish, paidOut: 104_000_000n }))!;
    const taken = await at.take(priced, { account, arrival: there, receiver: there });
    // Mayan's order counts in eight decimals, and the coin on BNB Chain has eighteen.
    const written = BigInt(slice(taken.steps.at(-1)!.data, 260, 292));
    expect(taken.least).toBe(written * 10n ** 10n);
  });
});
