import { readFileSync } from 'node:fs';

import { pad, toHex, zeroHash } from 'viem';
import type { Address, Hex } from 'viem';
import { describe, expect, it } from 'vitest';

import {
  SOLANA_CHAIN,
  bridgeEnds,
  bridgeInstructions,
  readOffer,
  solanaEnds,
} from '../src/bridges';
import type { BridgeAsk } from '../src/bridges';
import { fromBase58 } from '../src/solana';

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
const wordAt = (index: number) => 2 + 2 * (4 + 32 * index);
const wordOf = (data: Hex, index: number): Hex =>
  `0x${data.slice(wordAt(index), wordAt(index + 1))}`;
const withWord = (data: Hex, index: number, value: bigint) =>
  (data.slice(0, wordAt(index)) +
    pad(toHex(value)).slice(2) +
    data.slice(wordAt(index + 1))) as Hex;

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
    const order = { data: one.order, giveDecimals: one.decimals, takeDecimals: 6 };
    const { returns } = bridgeEnds('mayan', { logs: one.logs, ...priced, order });
    expect(returns).toHaveLength(1);
    const { amounts } = returns[0]!;
    expect(amounts).toContain(BigInt(one.home));
    expect(amounts).toHaveLength(2);
    expect(amounts[0]).toBeGreaterThan(amounts[1]!);
  });

  it('is the least of a Mayan order, raised by what it was given above the least', () => {
    const [{ order: placed, decimals: giveDecimals, logs }] = givenBack as [(typeof givenBack)[0]];
    const paid = BigInt(wordOf(placed, 1));
    // Written for 80.178 dollars and given what the sale brought.
    const data = withWord(withWord(placed, 1, paid - 486_785n), 8, 80_030_570n);
    const exact = (80_030_570n * paid) / (paid - 486_785n);
    const ends = (takeDecimals: number) =>
      bridgeEnds('mayan', { logs, ...priced, order: { data, giveDecimals, takeDecimals } });
    expect(exact).toBeGreaterThan(80_030_570n);
    expect(ends(6)).toMatchObject({ arrives: [exact], mayBringMore: true });
    expect(ends(18).arrives).toEqual([exact * 10n ** 10n]);
  });

  it('is not guessed when Mayan was given nothing', () => {
    const [{ order: data, decimals: giveDecimals }] = givenBack as [(typeof givenBack)[0]];
    const order = { data, giveDecimals, takeDecimals: 6 };
    const ends = bridgeEnds('mayan', { logs: [], ...priced, order });
    expect(ends).toEqual({ arrives: [7n, 5n], returns: [] });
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

describe('where the money of an order from Solana can end', () => {
  const USDC = fromBase58('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  const fixture = (name: string) =>
    JSON.parse(
      readFileSync(new URL(`./fixtures/bridges/${name}-solana-base.json`, import.meta.url), 'utf8'),
    ) as { answer: unknown; sender: string; receiver: Hex };
  const ends = (bridge: 'mayan' | 'debridge', amount: bigint) => {
    const { answer, receiver } = fixture(bridge);
    const ask: BridgeAsk = {
      ...{ fromChain: SOLANA_CHAIN, toChain: 8453, give: USDC, amount, takeDecimals: 6 },
      take: pad('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'),
      ...{ sender: fromBase58('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM') },
      ...{ receiver: pad(receiver), arrival: pad(receiver) },
    };
    // The fixtures were asked for a hundred dollars.
    const asked = 100_000_000n;
    const options = {
      ...{ asked, payer: pad('0x01') },
      rent: (bytes: number) => 329_600n + 2_575n * BigInt(bytes),
    };
    const order = bridgeInstructions(bridge, ask, answer, options);
    return solanaEnds(bridge, { ask, order, offer: readOffer(bridge, ask, answer, asked) });
  };

  it('is all of it when deBridge calls it back, and SOL with what its accounts held', () => {
    // 49qSgCbqFHFZmX3xmVfy… on 1 January 2027: 9.971096 USDC had been placed, with 0.015 SOL for the bridge.
    expect(ends('debridge', 9_971_096n).returns).toEqual([
      { token: USDC, amounts: [9_971_096n] },
      { token: zeroHash, amounts: [18_553_380n, 15_000_000n] },
    ]);
  });

  it('is less the fees in the order when Mayan gives it back', () => {
    const { arrives, returns } = ends('mayan', 100_000_000n);
    expect(arrives).toHaveLength(1);
    const [{ token, amounts }] = returns as [(typeof returns)[0]];
    expect(token).toBe(USDC);
    expect(amounts[0]).toBeLessThan(100_000_000n);
    expect(amounts[0]).toBeGreaterThan(98_000_000n);
    expect(amounts[1]).toBeLessThan(amounts[0]!);
  });
});
