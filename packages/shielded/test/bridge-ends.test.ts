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
/** Orders that came back on Base and BNB Chain, with the calls that placed them and what the accounts got. */
const givenBack = JSON.parse(
  readFileSync(new URL('./fixtures/bridges/mayan-given-back.json', import.meta.url), 'utf8'),
) as {
  chain: string;
  decimals: number;
  order: Hex;
  home: string;
  logs: { address: Address; topics: [Hex]; data: Hex }[];
}[];
const priced = { arrives: 7n, least: 5n };

describe('where the money of an order can end', () => {
  it('is what deBridge wrote down, to the last unit', () => {
    const ends = bridgeEnds('debridge', { logs: order.logs, ...priced });
    expect(ends.arrives).toEqual([BigInt(order.take)]);
    expect(ends.returns).toEqual([
      { token: pad(order.home.token), amounts: [BigInt(order.home.amount)] },
      { token: zeroHash, amounts: [1_000_000_000_000_000n] },
    ]);
  });

  it.each(givenBack)('is one of two amounts when Mayan gives it back on $chain ($home)', (one) => {
    const order = { data: one.order, giveDecimals: one.decimals };
    const { returns } = bridgeEnds('mayan', { logs: one.logs, ...priced, order });
    expect(returns).toHaveLength(1);
    const [{ amounts }] = returns as [{ amounts: bigint[] }];
    expect(amounts).toContain(BigInt(one.home));
    expect(amounts).toHaveLength(2);
    expect(amounts[0]).toBeGreaterThan(amounts[1]!);
  });

  it('is not guessed when Mayan was given nothing', () => {
    const [{ order: data, decimals: giveDecimals }] = givenBack as [(typeof givenBack)[0]];
    const ends = bridgeEnds('mayan', { logs: [], ...priced, order: { data, giveDecimals } });
    expect(ends.returns).toEqual([]);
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
