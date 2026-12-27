import { describe, expect, it } from 'vitest';

import { atCommonPrice } from '../src/lib/registry';
import { commonPrice } from '../src/lib/relayPrice';

const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const GWEI = 10n ** 9n;
/** High enough that the limit on a quote does not matter. */
const HIGH = [10n ** 18n];

describe('the common price of a relayed transaction', () => {
  it('carries the gas with room for a rise, rounded up to two digits', () => {
    // 2,000,000 gas at 0.02 gwei is 40,000 gwei; 1.44 times that is 57,600.
    expect(commonPrice(20_000_000n, 0, HIGH)).toBe(58_000n * GWEI);
    expect(commonPrice(1n, 0, HIGH)).toBe(2_900_000n);
  });

  it('carries the burn, so a relayer keeps the same after a tenth of the fee is burned', () => {
    expect(commonPrice(20_000_000n, 1_000, HIGH)).toBe(64_000n * GWEI);
    expect((commonPrice(20_000_000n, 1_000, HIGH)! * 9n) / 10n).toBeGreaterThanOrEqual(
      57_600n * GWEI,
    );
  });

  it('stays within one and a half times the highest quote when a node names a wild gas price', () => {
    expect(commonPrice(20_000_000_000n, 0, [48_000n * GWEI, 40_000n * GWEI])).toBe(72_000n * GWEI);
  });

  it('is not pulled down by one relayer that asks for next to nothing', () => {
    expect(commonPrice(20_000_000n, 0, [1n, 58_000n * GWEI])).toBe(58_000n * GWEI);
  });

  it('is unknown without a gas price or a quote', () => {
    expect(commonPrice(0n, 0, HIGH)).toBeUndefined();
    expect(commonPrice(20_000_000n, 0, [])).toBeUndefined();
    expect(commonPrice(20_000_000n, 10_000, HIGH)).toBeUndefined();
  });
});

describe('fees at the common price', () => {
  const doc = (fee: bigint, more: Record<string, Record<string, bigint>> = {}) => ({
    '4663': { [NATIVE]: fee },
    ...more,
  });

  it('raises a lower fee to it and leaves a higher one, other chains and other tokens alone', () => {
    const token = `0x${'a'.repeat(40)}`;
    const low = { '4663': { [NATIVE]: 48_000n * GWEI, [token]: 5n }, '8453': { [NATIVE]: 7n } };
    const before = [low, null, doc(90_000n * GWEI)];
    const { docs, hasPrice } = atCommonPrice(before, 'robinhood', [20_000_000n, 0]);
    expect(hasPrice).toBe(true);
    expect(docs).toEqual([
      { '4663': { [NATIVE]: 58_000n * GWEI, [token]: 5n }, '8453': { [NATIVE]: 7n } },
      null,
      doc(90_000n * GWEI),
    ]);
    expect(low['4663'][NATIVE]).toBe(48_000n * GWEI);
  });

  it('leaves every fee as published when the chain gave no gas price, or nobody relays there', () => {
    const before = [doc(1n)];
    expect(atCommonPrice(before, 'robinhood', null)).toEqual({ docs: before, hasPrice: false });
    expect(atCommonPrice(before, 'base', [20_000_000n, 0])).toEqual({
      docs: before,
      hasPrice: false,
    });
  });
});
