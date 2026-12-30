import { moorPoolAbi, moorReserveAbi } from '@moor/contracts';
import {
  HttpRequestError,
  RpcRequestError,
  TransactionReceiptNotFoundError,
  encodeAbiParameters,
  encodeEventTopics,
  getAbiItem,
  getAddress,
  numberToHex,
  parseEventLogs,
} from 'viem';
import type { Abi, AbiEvent, Address, Hex, Log, PublicClient } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NodesDisagreeError, receiptWitness, rpcEventSource, witnessedSource } from '../src/index';
import type { PoolEvent, FullSource, Witness } from '../src/index';
import { POOL, USDC } from './fake-chain';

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

/** What an event becomes at a node that gets the second payment wrong. */
const altered = {
  ciphertext: (e: PoolEvent): PoolEvent =>
    e.type === 'commitment' ? { ...e, ciphertext: new Uint8Array([9, 9, 9]) } : e,
  nullifier: (e: PoolEvent): PoolEvent => (e.type === 'nullifier' ? { ...e, nullifier: 5n } : e),
};
const wrong = (change: keyof typeof altered = 'ciphertext') =>
  history(3).map((e) => (e.blockNumber === 2n ? altered[change](e) : e));

const knowing = (events: PoolEvent[]) =>
  vi.fn<Witness>((asked) => {
    const told = new Map<Hex, PoolEvent[]>();
    for (const e of events) {
      if (!asked.includes(e.transactionHash!)) continue;
      told.set(e.transactionHash!, [...(told.get(e.transactionHash!) ?? []), e]);
    }
    return Promise.resolve(told);
  });
const silent = () => vi.fn<Witness>(() => Promise.reject(new Error('no answer')));

/** A node whose answers to one request after another are `readings`, the last one for good. */
function reading(...readings: PoolEvent[][]) {
  const events = vi.fn(() =>
    Promise.resolve(readings.length > 1 ? readings.shift()! : readings[0]!),
  );
  const source: FullSource = {
    latestBlock: () => Promise.resolve(1_000n),
    events,
    isKnownRoot: () => Promise.resolve(true),
    leafCount: () => Promise.resolve(0),
    pageSize: 100n,
  };
  return { source, events };
}

describe('a source that another node confirms', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const over = async <T>(run: Promise<T>) => {
    run.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(10_000);
    return run;
  };

  it('hands on what the other node tells too, whatever the order and the times', async () => {
    const theirs = history(3)
      .map((e) => ({ ...e, blockTimestamp: 7n }))
      .reverse();
    const source = witnessedSource(reading(history(3)).source, () => [knowing(theirs)]);
    expect(await source.events(1n, 9n)).toEqual(history(3));
  });

  it.each(['ciphertext', 'nullifier'] as const)('refuses a %s it tells otherwise', async (what) => {
    const onDispute = vi.fn();
    const { source, events } = reading(wrong(what));
    const checked = witnessedSource(source, () => [knowing(history(3)), silent()], { onDispute });
    await expect(over(checked.events(1n, 9n))).rejects.toThrow(NodesDisagreeError);
    expect(events).toHaveBeenCalledTimes(3);
    expect(onDispute).toHaveBeenCalled();
  });

  it('refuses a payment told in part', async () => {
    const { source } = reading(history(3).slice(1));
    const checked = witnessedSource(source, () => [knowing(history(3))]);
    await expect(over(checked.events(1n, 9n))).rejects.toThrow(NodesDisagreeError);
  });

  it('reads again, and hands on what both tell then', async () => {
    const { source } = reading(wrong(), history(3));
    const checked = witnessedSource(source, () => [knowing(history(3))]);
    expect(await over(checked.events(1n, 9n))).toEqual(history(3));
  });

  it('asks a third node where two differ, and goes with the two that agree', async () => {
    const third = knowing(history(3));
    const { source, events } = reading(history(3));
    const checked = witnessedSource(source, () => [knowing(wrong()), third]);
    expect(await over(checked.events(1n, 9n))).toEqual(history(3));
    expect(third).toHaveBeenCalledTimes(1);
    expect(events).toHaveBeenCalledTimes(1);
  });

  it('asks the next node when one is silent, and does not wait for the silent one again', async () => {
    const down = silent();
    const next = knowing(history(3));
    const nodes = [down, next];
    const checked = witnessedSource(reading(history(3)).source, () => nodes);
    await checked.events(1n, 9n);
    await checked.events(10n, 19n);
    expect(down).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(31_000);
    await checked.events(20n, 29n);
    expect(down).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(31_000);
    await checked.events(30n, 39n);
    expect(down).toHaveBeenCalledTimes(2);
  });

  it('counts a node that fails several questions at once as silent one time', async () => {
    const down = silent();
    const checked = witnessedSource(reading(history(120)).source, () => [down]);
    await checked.events(1n, 200n);
    expect(down).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(31_000);
    await checked.events(1n, 200n);
    expect(down).toHaveBeenCalledTimes(6);
  });

  it('asks a node that has answered so far again soon after one slip, and rests it longer after the next', async () => {
    const node = knowing(history(3));
    const checked = witnessedSource(reading(history(3)).source, () => [node]);
    await checked.events(1n, 9n);
    node.mockImplementation(silent());
    await checked.events(1n, 9n);
    await checked.events(1n, 9n);
    expect(node).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4_000);
    await checked.events(1n, 9n);
    expect(node).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(4_000);
    await checked.events(1n, 9n);
    expect(node).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(27_000);
    await checked.events(1n, 9n);
    expect(node).toHaveBeenCalledTimes(4);
  });

  it('waits five seconds in all for nodes that never answer', async () => {
    const hanging = (): Witness => () => new Promise(() => undefined);
    const nodes = [hanging(), hanging(), hanging()];
    const done = vi.fn();
    void witnessedSource(reading(history(3)).source, () => nodes)
      .events(1n, 9n)
      .then(done);
    await vi.advanceTimersByTimeAsync(4_900);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toHaveBeenCalledWith(history(3));
  });

  it('never takes the word of a node for its own', async () => {
    const itself = knowing(history(3));
    const other = knowing([]);
    const told = new WeakMap<readonly PoolEvent[], string>();
    const { source, events } = reading(history(3));
    events.mockImplementation(() => {
      const answer = history(3);
      told.set(answer, 'itself');
      return Promise.resolve(answer);
    });
    const besides = (teller?: string) => (teller === 'itself' ? [other] : [itself]);
    const checked = witnessedSource(source, besides, { tellerOf: (events) => told.get(events) });
    await checked.events(1n, 9n);
    await vi.advanceTimersByTimeAsync(10_000);
    await checked.recheck(10n);
    expect(other).toHaveBeenCalledTimes(2);
    expect(itself).not.toHaveBeenCalled();
  });

  it('remembers what was told otherwise when the other node falls silent', async () => {
    let node: Witness = knowing(wrong());
    const checked = witnessedSource(reading(history(3)).source, () => [node]);
    await expect(over(checked.events(1n, 9n))).rejects.toThrow(NodesDisagreeError);
    node = silent();
    await expect(over(checked.events(1n, 9n))).rejects.toThrow(NodesDisagreeError);
    node = knowing(history(3));
    expect(await over(checked.events(1n, 9n))).toEqual(history(3));
    node = silent();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await over(checked.events(1n, 9n))).toEqual(history(3));
  });

  it('starts out with what an earlier source of the same pool found in doubt', async () => {
    const disputed = new Set<Hex>();
    const first = witnessedSource(reading(history(3)).source, () => [knowing(wrong())], {
      disputed,
    });
    await expect(over(first.events(1n, 9n))).rejects.toThrow(NodesDisagreeError);
    const later = witnessedSource(reading(history(3)).source, () => [silent()], { disputed });
    await expect(over(later.events(1n, 9n))).rejects.toThrow(NodesDisagreeError);
  });

  describe('while no other node answers', () => {
    it('lets the events pass, and says from where on they are not confirmed', async () => {
      const checked = witnessedSource(reading(history(3)).source, () => [silent()]);
      expect(await checked.events(1n, 9n)).toEqual(history(3));
      expect(checked.unconfirmedFrom).toBe(1n);
      expect(await checked.recheck(10n)).toBe(true);
      expect(checked.unconfirmedFrom).toBe(1n);
    });

    it('asks again, and is done with them once they are confirmed', async () => {
      const answers = [new Error('down'), history(3)];
      const node = vi.fn<Witness>((asked) => {
        const next = answers.shift()!;
        return next instanceof Error ? Promise.reject(next) : knowing(next)(asked);
      });
      const checked = witnessedSource(reading(history(3)).source, () => [node]);
      await checked.events(1n, 9n);
      await vi.advanceTimersByTimeAsync(31_000);
      expect(await checked.recheck(10n)).toBe(true);
      expect(node).toHaveBeenLastCalledWith([hashOf(1), hashOf(2), hashOf(3)]);
      expect(checked.unconfirmedFrom).toBeUndefined();
      await vi.advanceTimersByTimeAsync(600_000);
      await checked.recheck(10n);
      expect(node).toHaveBeenCalledTimes(2);
    });

    it('says so when they turn out to be told otherwise, and refuses them from then on', async () => {
      const answers = [new Error('down'), wrong()];
      const node = vi.fn<Witness>((asked) => {
        const next = answers.shift() ?? new Error('down');
        return next instanceof Error ? Promise.reject(next) : knowing(next)(asked);
      });
      const onDispute = vi.fn();
      const checked = witnessedSource(reading(history(3)).source, () => [node], { onDispute });
      await checked.events(1n, 9n);
      await vi.advanceTimersByTimeAsync(31_000);
      expect(await checked.recheck(10n)).toBe(false);
      expect(onDispute).toHaveBeenCalledTimes(1);
      await expect(over(checked.events(1n, 9n))).rejects.toThrow(NodesDisagreeError);
    });

    it('leaves out what the scan has yet to take in', async () => {
      const node = vi.fn<Witness>(() => Promise.reject(new Error('down')));
      const checked = witnessedSource(reading(history(3)).source, () => [node]);
      await checked.events(1n, 9n);
      await vi.advanceTimersByTimeAsync(31_000);
      node.mockImplementation(knowing(wrong()));
      // The second payment is told otherwise, and the scan has only had the first.
      expect(await checked.recheck(2n)).toBe(true);
      expect(node).toHaveBeenLastCalledWith([hashOf(1)]);
      expect(checked.unconfirmedFrom).toBe(2n);
    });
  });

  describe('when the other node does not have a payment', () => {
    const behind = async () => {
      const node = vi.fn<Witness>(knowing(history(2)));
      const checked = witnessedSource(reading(history(3)).source, () => [node]);
      expect(await checked.events(1n, 9n)).toEqual(history(3));
      expect(checked.unconfirmedFrom).toBe(3n);
      node.mockClear();
      return { node, checked };
    };
    const scanning = async (checked: { recheck(next: bigint): Promise<boolean> }, ms: number) => {
      for (let at = 0; at < ms; at += 1_000) {
        await vi.advanceTimersByTimeAsync(1_000);
        await checked.recheck(10n);
      }
    };

    it('goes on asking for ten minutes, less and less often, however often it scans', async () => {
      const { node, checked } = await behind();
      await scanning(checked, 60_000);
      expect(node.mock.calls).toEqual(Array(3).fill([[hashOf(3)]]));
      expect(checked.unconfirmedFrom).toBe(3n);
      await scanning(checked, 12 * 60_000);
      expect(checked.unconfirmedFrom).toBeUndefined();
      const asked = node.mock.calls.length;
      expect(asked).toBeLessThan(12);
      await scanning(checked, 60_000);
      expect(node).toHaveBeenCalledTimes(asked);
    });

    it('does not count the time in which it says nothing', async () => {
      const node = silent();
      const checked = witnessedSource(reading(history(3)).source, () => [node]);
      await checked.events(1n, 9n);
      await scanning(checked, 15 * 60_000);
      node.mockImplementation(knowing(history(2)));
      await scanning(checked, 5 * 60_000 + 30_000);
      expect(checked.unconfirmedFrom).toBe(3n);
      await scanning(checked, 12 * 60_000);
      expect(checked.unconfirmedFrom).toBeUndefined();
    });

    it('counts anew once it has said nothing in between', async () => {
      const { node, checked } = await behind();
      node.mockImplementation(silent());
      await scanning(checked, 11 * 60_000);
      node.mockImplementation(knowing(history(2)));
      await scanning(checked, 6 * 60_000);
      expect(checked.unconfirmedFrom).toBe(3n);
    });

    it('never takes that for its word, and still finds out that it is told otherwise', async () => {
      const { node, checked } = await behind();
      const left = structuredClone(checked.unconfirmed());
      await scanning(checked, 13 * 60_000);
      expect(checked.unconfirmedFrom).toBeUndefined();
      expect(checked.told(left)).toEqual([]);
      expect(checked.unconfirmed()).toEqual(left);
      const third = payment(3).map(altered.ciphertext);
      node.mockImplementation(knowing([...history(2), ...third]));
      await scanning(checked, 13 * 60_000);
      expect(checked.refused()).toEqual(left);
    });

    it('finds out that it is told otherwise minutes later', async () => {
      const { node, checked } = await behind();
      await scanning(checked, 120_000);
      const third = payment(3).map(altered.ciphertext);
      node.mockImplementation(knowing([...history(2), ...third]));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(await checked.recheck(10n)).toBe(false);
    });
  });

  describe('for blocks that a list answers for', () => {
    const flush = () => vi.advanceTimersByTimeAsync(0);
    const never = () => vi.fn<Witness>(() => new Promise(() => undefined));

    it('does not wait for the other node, and says that it has yet to confirm them', async () => {
      const other = never();
      const source = witnessedSource(reading(history(3)).source, () => [other]);
      const { events, askLater } = await source.listed(1n, 9n);
      expect(events).toEqual(history(3));
      expect(other).not.toHaveBeenCalled();
      expect(source.unconfirmedFrom).toBeUndefined();
      askLater();
      expect(other).toHaveBeenCalledTimes(1);
      expect(source.unconfirmed().map((one) => one.block)).toEqual([1n, 2n, 3n]);
      // What was found in them may be saved, as long as that goes with it.
      expect(source.unconfirmedFrom).toBe(1n);
      source.askAbout(source.unconfirmed());
      expect(source.unconfirmedFrom).toBeUndefined();
      expect(await source.recheck(10n)).toBe(true);
    });

    it('goes on asking where an earlier session left off', async () => {
      const first = witnessedSource(reading(history(3)).source, () => [never()]);
      (await first.listed(1n, 9n)).askLater();
      const left = structuredClone(first.unconfirmed());

      const other = knowing(history(3));
      const next = witnessedSource(reading(history(3)).source, () => [other]);
      next.askAbout(left);
      expect(next.unconfirmed()).toEqual(left);
      expect(await next.recheck(10n)).toBe(true);
      await flush();
      expect(other).toHaveBeenCalledTimes(1);
      expect(next.unconfirmed()).toEqual([]);

      const contradicted = witnessedSource(reading(history(3)).source, () => [knowing(wrong())]);
      contradicted.askAbout(left);
      await contradicted.recheck(10n);
      await flush();
      expect(contradicted.unconfirmed().map((one) => one.block)).toEqual([2n]);
      expect(contradicted.unconfirmedFrom).toBe(2n);
      expect(await contradicted.recheck(10n)).toBe(false);
      expect(contradicted.refused().map((one) => one.block)).toEqual([2n]);
      expect(contradicted.told(left).map((one) => one.block)).toEqual([1n, 3n]);
      contradicted.heeded(contradicted.refused());
      expect(await contradicted.recheck(10n)).toBe(true);
      expect(contradicted.unconfirmed()).toEqual([]);
    });

    it('has the scan wait for what was told otherwise before', async () => {
      const first = witnessedSource(reading(wrong()).source, () => [never()]);
      (await first.listed(1n, 9n)).askLater();
      const left = structuredClone(first.unconfirmed());
      const disputed = new Set([hashOf(2)]);
      const next = witnessedSource(reading(history(3)).source, () => [silent()], { disputed });
      next.askAbout(left);
      expect(await over(next.recheck(10n))).toBe(false);
      expect(next.refused()).toEqual([left[1]]);
    });

    it('keeps what was left to ask where there is nobody to ask', async () => {
      const first = witnessedSource(reading(history(3)).source, () => [never()]);
      (await first.listed(1n, 9n)).askLater();
      const left = structuredClone(first.unconfirmed());
      const alone = witnessedSource(reading(history(3)).source, () => []);
      alone.askAbout(left);
      expect(await alone.recheck(10n)).toBe(true);
      await flush();
      expect(alone.unconfirmed()).toEqual(left);
      expect(alone.told(left)).toEqual([]);
      // It is written down already, so nothing newer has to wait for it.
      expect(alone.unconfirmedFrom).toBeUndefined();
    });

    it('does not have a node confirm in a later session what it told itself', async () => {
      const spare = knowing(wrong());
      const main = silent();
      const besides = (teller?: string) => (teller === 'spare' ? [main] : [main, spare]);
      const first = witnessedSource(reading(wrong()).source, besides, { tellerOf: () => 'spare' });
      (await first.listed(1n, 9n)).askLater();
      const left = structuredClone(first.unconfirmed());

      const next = witnessedSource(reading(history(3)).source, besides, { tellerOf: () => 'main' });
      next.askAbout(left);
      await next.recheck(10n);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(spare).not.toHaveBeenCalled();
      expect(next.told(left)).toEqual([]);
      main.mockImplementation(knowing(history(3)));
      await vi.advanceTimersByTimeAsync(40_000);
      await next.recheck(10n);
      await flush();
      expect(next.refused().map((one) => one.block)).toEqual([2n]);
    });

    it('goes by what was told, not by which transaction it was', async () => {
      const first = witnessedSource(reading(wrong()).source, () => [never()]);
      (await first.listed(1n, 9n)).askLater();
      const left = structuredClone(first.unconfirmed());

      // The same payment is read again and told right this time, and it is that which gets confirmed.
      const other = knowing(history(3));
      const next = witnessedSource(reading(history(3)).source, () => [other]);
      next.askAbout(left);
      expect(await next.events(1n, 9n)).toEqual(history(3));
      expect(next.told(left).map((one) => one.block)).toEqual([1n, 3n]);
      expect(next.unconfirmed().map((one) => one.block)).toEqual([2n]);
      await next.recheck(10n);
      await flush();
      expect(next.refused()).toEqual([left[1]]);
      expect(await next.recheck(10n)).toBe(false);
    });

    it('holds back what is read again without the word of another node', async () => {
      const source = witnessedSource(reading(history(3)).source, () => [silent()]);
      (await source.listed(1n, 9n)).askLater();
      await flush();
      expect(source.unconfirmedFrom).toBe(1n);
      source.askAbout(source.unconfirmed());
      expect(source.unconfirmedFrom).toBeUndefined();
      await source.events(2n, 2n);
      expect(source.unconfirmedFrom).toBe(1n);
      // The store was emptied: nothing is written down any more.
      source.askAbout([]);
      expect(source.unconfirmedFrom).toBe(1n);
    });

    it('says at once when something written down is told otherwise', async () => {
      const first = witnessedSource(reading(history(3)).source, () => [never()]);
      (await first.listed(1n, 9n)).askLater();
      const onRefused = vi.fn();
      const next = witnessedSource(reading(history(3)).source, () => [knowing(wrong())]);
      next.askAbout(structuredClone(first.unconfirmed()), onRefused);
      await next.recheck(10n);
      await flush();
      expect(onRefused).toHaveBeenCalledTimes(1);
    });

    it('is done with them once they are confirmed', async () => {
      const source = witnessedSource(reading(history(3)).source, () => [knowing(history(3))]);
      (await source.listed(1n, 9n)).askLater();
      await flush();
      expect(source.unconfirmed()).toEqual([]);
      expect(await source.recheck(10n)).toBe(true);
    });

    it('says so once when they turn out to be told otherwise, and waits for them from then on', async () => {
      const onDispute = vi.fn();
      const { source: node } = reading(wrong());
      const source = witnessedSource(node, () => [knowing(history(3))], { onDispute });
      (await source.listed(1n, 9n)).askLater();
      await flush();
      // Whoever would save it has to know before the next scan asks.
      expect(source.unconfirmedFrom).toBe(2n);
      expect(await source.recheck(10n)).toBe(false);
      expect(onDispute).toHaveBeenCalledTimes(1);
      // It stays so until whoever used it has thrown it away.
      expect(await source.recheck(10n)).toBe(false);
      source.heeded(source.refused());
      expect(source.unconfirmedFrom).toBeUndefined();
      expect(await source.recheck(10n)).toBe(true);
      await expect(over(source.listed(1n, 9n))).rejects.toBeInstanceOf(NodesDisagreeError);
    });

    it('asks a node that was silent again, and keeps no scan waiting for that either', async () => {
      const other = silent();
      const source = witnessedSource(reading(history(3)).source, () => [other]);
      (await source.listed(1n, 9n)).askLater();
      await vi.advanceTimersByTimeAsync(40_000);
      expect(source.unconfirmed()).toHaveLength(3);
      let answer!: () => void;
      other.mockImplementation(async (asked) => {
        await new Promise<void>((resolve) => (answer = resolve));
        return knowing(history(3))(asked);
      });
      expect(await source.recheck(10n)).toBe(true);
      expect(source.unconfirmed()).toHaveLength(3);
      answer();
      await flush();
      expect(source.unconfirmed()).toEqual([]);
    });

    it('confirms newer blocks meanwhile', async () => {
      const all = history(900);
      const node = reading(all).source;
      const other = vi.fn<Witness>((asked) =>
        asked.includes(hashOf(900)) ? knowing(all)(asked) : new Promise(() => undefined),
      );
      node.events = (from, to) =>
        Promise.resolve(all.filter((e) => e.blockNumber >= from && e.blockNumber <= to));
      const source = witnessedSource(node, () => [other]);
      (await source.listed(1n, 899n)).askLater();
      expect(await source.events(900n, 900n)).toEqual(payment(900));
      expect(source.unconfirmed()).toHaveLength(899);
    });

    it('has nothing left to ask where there is no other node', async () => {
      const source = witnessedSource(reading(history(3)).source, () => []);
      (await source.listed(1n, 9n)).askLater();
      expect(source.unconfirmed()).toEqual([]);
    });
  });

  it('asks about every transaction, some at a time, and about none where there are none', async () => {
    const other = knowing(history(120));
    await witnessedSource(reading(history(120)).source, () => [other]).events(1n, 200n);
    expect(other.mock.calls.map(([asked]) => asked.length)).toEqual([50, 50, 20]);
    expect(new Set(other.mock.calls.flatMap(([asked]) => asked)).size).toBe(120);
    other.mockClear();
    await witnessedSource(reading([]).source, () => [other]).events(1n, 200n);
    expect(other).not.toHaveBeenCalled();
  });

  it('goes by the node alone where there is no other', async () => {
    const checked = witnessedSource(reading(history(3)).source, () => []);
    expect(await checked.events(1n, 9n)).toEqual(history(3));
    expect(await checked.recheck(10n)).toBe(true);
    expect(checked.unconfirmedFrom).toBeUndefined();
  });
});

describe('a node asked for receipts', () => {
  const RESERVES = {
    native: getAddress('0x00000000000000000000000000000000000000e0'),
    usdc: getAddress('0x00000000000000000000000000000000000000e1'),
  };
  const WALLET = getAddress('0x00000000000000000000000000000000000000b0');

  const log = (address: Address, eventName: string, args: Record<string, unknown>, at: number) => {
    const abi = (address === POOL ? moorPoolAbi : moorReserveAbi) as Abi;
    const plain = (getAbiItem({ abi, name: eventName }) as AbiEvent).inputs.filter(
      (i) => !i.indexed,
    );
    return {
      address,
      topics: encodeEventTopics({ abi, eventName, args }),
      data: encodeAbiParameters(
        plain,
        plain.map((i) => args[i.name!]),
      ),
      blockNumber: 20n,
      logIndex: at,
      transactionHash: hashOf(1),
      blockTimestamp: 1n,
    };
  };
  const logs = [
    log(POOL, 'NullifierSpent', { nullifier: hashOf(77) }, 0),
    log(POOL, 'NoteCommitted', { commitment: hashOf(8), leafIndex: 4n, ciphertext: '0x0102' }, 1),
    log(RESERVES.usdc, 'Deposited', { from: WALLET, amount: 5n }, 2),
    // Not the pool's: a token logs its transfer in the same transaction.
    { ...log(POOL, 'NullifierSpent', { nullifier: hashOf(78) }, 3), address: USDC },
  ];

  const node = () => {
    const readContract = vi.fn(({ functionName }: { functionName: string }) =>
      Promise.resolve(
        { nativeReserve: RESERVES.native, tokens: [USDC] }[functionName] ?? RESERVES.usdc,
      ),
    );
    return {
      readContract,
      getTransactionReceipt: ({ hash }: { hash: Hex }) =>
        hash === hashOf(1)
          ? Promise.resolve({ logs })
          : Promise.reject(new TransactionReceiptNotFoundError({ hash })),
      getLogs: ({ address, events }: { address: Address | Address[]; events: AbiEvent[] }) => {
        const own = logs.filter((l) => [address].flat().includes(l.address));
        return Promise.resolve(parseEventLogs({ abi: events, logs: own as Log[], strict: true }));
      },
    };
  };
  const asClient = (of: object) => of as unknown as PublicClient;

  it('tells what a node asked for logs would', async () => {
    const { getLogs, readContract, getTransactionReceipt } = node();
    const events = await rpcEventSource(asClient({ getLogs, readContract }), POOL).events(1n, 30n);
    const witness = receiptWitness(asClient({ readContract, getTransactionReceipt }), POOL);
    expect(events.map((e) => e.type)).toEqual(['nullifier', 'commitment', 'reserve']);
    const told = (await witness([hashOf(1)])).get(hashOf(1));
    expect(told?.map((e) => ({ ...e, blockTimestamp: 1n }))).toEqual(events);
  });

  it('looks each reserve up once', async () => {
    const { readContract, getTransactionReceipt } = node();
    const witness = receiptWitness(asClient({ readContract, getTransactionReceipt }), POOL);
    await witness([hashOf(1)]);
    await witness([hashOf(1)]);
    const looked = readContract.mock.calls.filter(([c]) => c.functionName === 'reserveOf');
    expect(looked).toHaveLength(1);
  });

  it('leaves out a transaction it does not have', async () => {
    const { readContract, getTransactionReceipt } = node();
    const witness = receiptWitness(asClient({ readContract, getTransactionReceipt }), POOL);
    expect([...(await witness([hashOf(1), hashOf(2)])).keys()]).toEqual([hashOf(1)]);
  });

  describe('that refuses one of them', () => {
    const pruned = new RpcRequestError({
      body: {},
      url: 'https://node.example',
      error: { code: -32_000, message: 'missing trie node' },
    });
    const asked = (fails: Error) => {
      const { readContract, getTransactionReceipt } = node();
      const answer = ({ hash }: { hash: Hex }) =>
        hash === hashOf(1) ? getTransactionReceipt({ hash }) : Promise.reject(fails);
      return receiptWitness(asClient({ readContract, getTransactionReceipt: answer }), POOL);
    };

    it('leaves that one out', async () => {
      expect([...(await asked(pruned)([hashOf(1), hashOf(2)])).keys()]).toEqual([hashOf(1)]);
    });

    it('has not answered when it refuses all of them', async () => {
      await expect(asked(pruned)([hashOf(2), hashOf(3)])).rejects.toThrow();
    });

    it('has not answered when the connection went', async () => {
      const lost = new HttpRequestError({ url: 'https://node.example', body: {} });
      await expect(asked(lost)([hashOf(1), hashOf(2)])).rejects.toThrow();
    });
  });
});
