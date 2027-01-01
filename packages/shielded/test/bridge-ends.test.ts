import { readFileSync } from 'node:fs';

import { pad, zeroHash } from 'viem';
import type { Address, Hex } from 'viem';
import { describe, expect, it } from 'vitest';

import { bridgeEnds } from '../src/bridges';

/** An order on Base that nobody filled, as its bridge logged it, and the transfer that brought the money home. */
const order = JSON.parse(
  readFileSync(new URL('./fixtures/bridges/debridge-called-back.json', import.meta.url), 'utf8'),
) as {
  logs: { address: Address; topics: [Hex]; data: Hex }[];
  home: { token: Address; amount: string };
  take: string;
};
const priced = { arrives: 7n, least: 5n };

describe('where the money of an order can end', () => {
  it('is what deBridge wrote down, to the last unit', () => {
    const ends = bridgeEnds('debridge', { logs: order.logs, ...priced });
    expect(ends.arrives).toEqual([BigInt(order.take)]);
    expect(ends.returns).toEqual([
      { token: pad(order.home.token), amount: BigInt(order.home.amount) },
      { token: zeroHash, amount: 1_000_000_000_000_000n },
    ]);
  });

  it('is the price and the least of it with a bridge that says no more', () => {
    expect(bridgeEnds('mayan', { logs: [], ...priced })).toEqual({
      arrives: [7n, 5n],
      returns: [],
    });
    expect(bridgeEnds('lifi', { logs: [], arrives: 5n, least: 5n }).arrives).toEqual([5n]);
  });

  it('is not read from a log another contract wrote', () => {
    const logs = order.logs.map((log) => ({ ...log, address: pad('0x66', { size: 20 }) }));
    expect(bridgeEnds('debridge', { logs, ...priced })).toEqual({ arrives: [7n, 5n], returns: [] });
  });
});
