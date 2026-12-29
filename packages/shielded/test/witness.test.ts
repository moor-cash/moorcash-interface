import { numberToHex } from 'viem';
import type { Hex } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import { NodesDisagreeError, witnessedSource } from '../src/witness';
import type { PoolEvent, PoolEventSource } from '../src/index';

const hashOf = (n: number) => numberToHex(n, { size: 32 });

/** The events of one payment: what its transaction logged, as any honest node tells it. */
const payment = (n: number): PoolEvent[] => {
  const at = { blockNumber: BigInt(n), transactionHash: hashOf(n) };
  return [
    { type: 'nullifier', ...at, logIndex: 0, nullifier: BigInt(n) * 100n },
    {
      type: 'commitment',
      ...at,
      logIndex: 1,
      leafIndex: n,
      commitment: BigInt(n) * 1_000n,
      ciphertext: new Uint8Array([n, 2, 3]),
    },
  ];
};

const history = (count: number) => Array.from({ length: count }, (_, i) => payment(i + 1)).flat();

/** A node that knows `events`, asked about transactions. */
const witness = (events: PoolEvent[]) =>
  vi.fn((asked: Hex[]) =>
    Promise.resolve(events.filter((e) => asked.includes(e.transactionHash!))),
  );
const silent = () => vi.fn((_asked: Hex[]) => Promise.reject(new Error('no answer')));

const reading = (events: PoolEvent[]): Required<PoolEventSource> => ({
  latestBlock: () => Promise.resolve(1_000n),
  events: () => Promise.resolve(events),
  isKnownRoot: () => Promise.resolve(true),
  leafCount: () => Promise.resolve(0),
  pageSize: 100n,
});

const altered = (change: (event: PoolEvent) => PoolEvent) =>
  history(3).map((e, i) => (i === 3 || i === 2 ? change(e) : e));

describe('witnessedSource', () => {
  it('hands on what another node tells too, whatever the order and the times', async () => {
    const theirs = history(3)
      .map((e) => ({ ...e, blockTimestamp: 7n }))
      .reverse();
    const source = witnessedSource(reading(history(3)), [witness(theirs)]);
    expect(await source.events(1n, 9n)).toEqual(history(3));
  });

  it.each([
    [
      'a ciphertext',
      (e: PoolEvent) =>
        e.type === 'commitment' ? { ...e, ciphertext: new Uint8Array([9, 9, 9]) } : e,
    ],
    ['a nullifier', (e: PoolEvent) => (e.type === 'nullifier' ? { ...e, nullifier: 5n } : e)],
  ])('refuses %s that another node tells differently', async (_what, change) => {
    const source = witnessedSource(reading(altered(change)), [witness(history(3)), silent()]);
    await expect(source.events(1n, 9n)).rejects.toThrow(NodesDisagreeError);
  });

  it('refuses a transaction told in part', async () => {
    const source = witnessedSource(reading(history(3).slice(1)), [witness(history(3))]);
    await expect(source.events(1n, 9n)).rejects.toThrow(NodesDisagreeError);
  });

  it('asks a third node where two differ, and goes with the two that agree', async () => {
    const wrong = altered((e) => (e.type === 'nullifier' ? { ...e, nullifier: 5n } : e));
    const third = witness(history(3));
    const source = witnessedSource(reading(history(3)), [witness(wrong), third]);
    expect(await source.events(1n, 9n)).toEqual(history(3));
    expect(third).toHaveBeenCalledTimes(1);
  });

  it('asks the next node when one is silent, and says so when all are', async () => {
    const heard = vi.fn();
    const next = witness(history(3));
    await witnessedSource(reading(history(3)), [silent(), next], heard).events(1n, 9n);
    expect(next).toHaveBeenCalledTimes(1);
    expect(heard).not.toHaveBeenCalled();
    const events = await witnessedSource(reading(history(3)), [silent(), silent()], heard).events(
      1n,
      9n,
    );
    expect(events).toEqual(history(3));
    expect(heard).toHaveBeenCalledWith(history(3));
  });

  it('asks about every transaction, some at a time, and about none where there are none', async () => {
    const other = witness(history(120));
    await witnessedSource(reading(history(120)), [other]).events(1n, 200n);
    expect(other.mock.calls.map(([asked]) => asked.length)).toEqual([50, 50, 20]);
    expect(new Set(other.mock.calls.flatMap(([asked]) => asked)).size).toBe(120);
    other.mockClear();
    await witnessedSource(reading([]), [other]).events(1n, 200n);
    expect(other).not.toHaveBeenCalled();
  });
});
