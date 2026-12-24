import { describe, expect, it } from 'vitest';
import { hexToBytes, toHex, zeroAddress } from 'viem';

import {
  daysToEarn,
  interestOf,
  priceFromFlows,
  rateOver,
  sharePriceAt,
  withInterest,
  yearlyRate,
  type VaultFacts,
} from '../src/lib/earn';
import { byCollateral } from '../src/lib/earnMarkets';
import { EARN_VAULTS } from '../src/lib/earnVaults';
import { slicesOf } from '../src/earn/slices';
import { isListed, priceOf, setPrices, setSharePrice, tokensFor } from '../src/lib/market';
import { lendCalls, redeemCalls } from '../src/private/earnRoute';
import { AMOUNT_MARKER } from '../src/private/launchpads';

const DAY = 86_400;
const NOW = 1_798_000_000;
const vault = EARN_VAULTS[0]!;

const facts: VaultFacts = {
  now: { t: NOW, price: 1.02 },
  totalAssets: 1,
  lending: null,
  past: [
    { t: NOW - 60 * DAY, price: 1.01 },
    { t: NOW - 30 * DAY, price: 1.015 },
    { t: NOW - 7 * DAY, price: 1.019 },
  ],
};
const move = (days: number, amount: number, symbol = vault.symbol) => ({
  t: (NOW - days * DAY) * 1000,
  symbol,
  amount,
  swap: true,
});

describe('a vault rate', () => {
  it('compounds over a year', () => {
    expect(yearlyRate({ t: 0, price: 1 }, { t: 365 * DAY, price: 1.04 })).toBeCloseTo(0.04, 12);
    expect(yearlyRate({ t: 0, price: 1 }, { t: 73 * DAY, price: 1.01 })).toBeCloseTo(
      1.01 ** 5 - 1,
      12,
    );
  });

  it('is unknown without a reading about that old', () => {
    expect(rateOver(facts, 7)).toBeCloseTo((1.02 / 1.019) ** (365 / 7) - 1, 12);
    expect(rateOver(facts, 14)).toBeNull();
    expect(rateOver({ ...facts, past: null }, 7)).toBeNull();
  });

  it('says how long the fees take to earn back', () => {
    expect(daysToEarn(0.004, 0.035)).toBeCloseTo(42.4, 0);
    expect(daysToEarn(0.004, 0)).toBeNull();
  });
});

describe('a share price from the vault’s flows', () => {
  it('uses the largest one and skips empty ones', () => {
    const flows = [
      { assets: 1_000_000n, shares: 999_999_000_000_000_000n, blockNumber: 1n },
      { assets: 10_200_000_000n, shares: 10_000n * 10n ** 18n, blockNumber: 2n },
      { assets: 99_000_000_000n, shares: 0n, blockNumber: 3n },
    ];
    expect(priceFromFlows(flows, vault)).toEqual({ price: 1.02, block: 2n });
    expect(priceFromFlows([], vault)).toBeNull();
  });
});

describe('the share price at a past moment', () => {
  const points = [...facts.past!, facts.now];
  it('is the reading itself on a reading and between its neighbours elsewhere', () => {
    expect(sharePriceAt(points, NOW - 30 * DAY)).toBeCloseTo(1.015, 12);
    const between = sharePriceAt(points, NOW - 20 * DAY)!;
    expect(between).toBeGreaterThan(1.015);
    expect(between).toBeLessThan(1.019);
  });
  it('keeps falling before the first reading and holds after the last', () => {
    expect(sharePriceAt(points, NOW - 90 * DAY)).toBeLessThan(1.01);
    expect(sharePriceAt(points, NOW + DAY)).toBe(1.02);
  });
});

describe('interest earned', () => {
  it('counts each deposit from when it came in, and keeps what withdrawn shares had earned', () => {
    expect(interestOf(vault, [move(30, 100)], facts)).toBeCloseTo(0.5, 9);
    // 100 shares in at 1.01, 40 out at 1.015: 40 earned 0.005 each and 60 earned 0.01 each.
    expect(interestOf(vault, [move(60, 100), move(30, -40)], facts)).toBeCloseTo(0.8, 9);
  });
  it('ignores other tokens, starts at nothing and never goes below it', () => {
    expect(interestOf(vault, [move(30, 5, 'ETH')], facts)).toBe(0);
    expect(interestOf(vault, [move(0, 100)], facts)).toBe(0);
    expect(interestOf(vault, [move(30, 100)], { ...facts, past: null })).toBeNull();
  });
});

describe('the vault token', () => {
  it('is known and priced through its share price, but no token list offers it', () => {
    expect(isListed(vault.symbol)).toBe(true);
    expect(tokensFor('robinhood').some((t) => t.symbol === vault.symbol)).toBe(false);
    setPrices({ USDG: 0.5 });
    expect(priceOf(vault.symbol)).toBeNull();
    setSharePrice(vault.symbol, 1.02);
    expect(priceOf(vault.symbol)).toBeCloseTo(0.51, 12);
  });
});

/** Runs a call's two writes the way the executor does. */
const filled = (c: ReturnType<typeof lendCalls>[number], amount: bigint, self: bigint) => {
  const data = hexToBytes(c.data);
  const write = (at: bigint, word: bigint) =>
    data.set(hexToBytes(toHex(word, { size: 32 })), Number(at));
  if (c.amountOffset < 1n << 32n) write(c.amountOffset, amount);
  if (c.selfOffset < 1n << 32n) write(c.selfOffset, self);
  return toHex(data);
};

describe('the vault calls', () => {
  const SELF = BigInt(`0x${'5e'.repeat(20)}`);
  const word = (n: bigint) => toHex(n, { size: 32 }).slice(2);

  it('deposits the whole amount for the clone', () => {
    const [allow, deposit] = lendCalls(vault).map((c) => filled(c, 777n, SELF));
    expect(allow).toContain(word(777n));
    expect(deposit!.slice(10)).toBe(word(777n) + word(SELF));
  });

  it('redeems the whole amount to the clone and leaves no blank behind', () => {
    const [move, redeem] = redeemCalls(vault).map((c) => filled(c, 777n, SELF));
    expect(move).toContain(word(777n));
    expect(redeem).toContain(word(777n) + word(SELF));
    for (const data of [move, redeem]) {
      expect(data).not.toContain(word(AMOUNT_MARKER));
      expect(data).not.toContain(
        word(BigInt(zeroAddress)) + word(BigInt(zeroAddress)) + word(BigInt(zeroAddress)),
      );
    }
  });
});

describe('past prices of a vault share', () => {
  const path = [30 * DAY, 0].map((ago) => ({ t: (NOW - ago) * 1000, v: 1 }));
  const interest = (known: VaultFacts) =>
    withInterest({ USDG: path }, new Map([[vault.symbol, known]]))[vault.symbol]!.map((p) => p.v);

  it('carry the interest paid since', () => {
    const [then, now] = interest(facts);
    expect(then).toBeCloseTo(1.015, 9);
    expect(now).toBe(1.02);
  });

  it('stay flat while the past is unread, so no gain is made up', () => {
    expect(interest({ ...facts, past: null })).toEqual([1.02, 1.02]);
  });
});

describe('what a vault lends against', () => {
  const [a, b, c] = ['0x0a', '0x0b', '0x0c'] as const;

  it('adds up markets with the same collateral, largest first, and drops empty ones', () => {
    const markets = [
      { collateral: a, supplied: 5n },
      { collateral: b, supplied: 4n },
      { collateral: b, supplied: 3n },
      { collateral: c, supplied: 0n },
    ];
    expect(byCollateral(markets)).toEqual([
      [b, 7n],
      [a, 5n],
    ]);
  });

  it('keeps the crumbs on one line and the cash last, and loses nothing', () => {
    const collateral = [
      { address: a, symbol: 'AAA', lent: 900 },
      { address: b, symbol: 'BBB', lent: 0.5 },
      { address: c, symbol: 'CCC', lent: 0.2 },
    ];
    const slices = slicesOf({ at: 0, idle: 99.3, liquidity: 100, collateral }, 'USDG');
    expect(slices.map((s) => s.name)).toEqual(['AAA', '2 others', 'USDG, not lent']);
    expect(slices.reduce((sum, s) => sum + s.amount, 0)).toBeCloseTo(1000);
  });
});
