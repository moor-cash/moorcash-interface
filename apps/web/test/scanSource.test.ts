import type { PoolEvent, PoolEventSource } from '@moor/shielded';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { steadySource } from '../src/private/scanSource';

type Source = Required<PoolEventSource>;

/** A node whose events carry its name, so a test can see who answered. */
function node(name: string, head: bigint, pageSize = 100n) {
  const state = { down: false };
  const answer = <T>(value: T) =>
    state.down ? Promise.reject(new Error(`${name} is down`)) : Promise.resolve(value);
  const events = vi.fn((from: bigint, to: bigint) =>
    answer([{ name, from, to }] as unknown as PoolEvent[]),
  );
  const source: Source = {
    latestBlock: vi.fn(() => answer(head)),
    events,
    isKnownRoot: vi.fn(() => answer(true)),
    leafCount: vi.fn(() => answer(0)),
    pageSize,
  };
  return { source, state, events };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('steadySource', () => {
  it('stays with the node that gave the head for the whole scan', async () => {
    const [main, spare] = [node('main', 100n), node('spare', 98n)];
    const source = steadySource(main.source, spare.source);
    main.state.down = true;
    expect(await source.latestBlock()).toBe(98n);
    expect(source.onSpare()).toBe(true);
    // Back up halfway through: its logs must still not be mixed with the other node's head.
    main.state.down = false;
    await source.events(1n, 98n);
    await source.isKnownRoot(1n);
    expect(main.events).not.toHaveBeenCalled();
    expect(spare.events).toHaveBeenCalledWith(1n, 98n);
  });

  it('ends a scan its node fails in, and lets the spare one do the next', async () => {
    const [main, spare] = [node('main', 100n), node('spare', 100n)];
    const source = steadySource(main.source, spare.source);
    await source.latestBlock();
    main.state.down = true;
    await expect(source.events(1n, 100n)).rejects.toThrow('main is down');
    expect(spare.events).not.toHaveBeenCalled();
    main.state.down = false;
    await source.latestBlock();
    expect(source.onSpare()).toBe(true);
    await vi.advanceTimersByTimeAsync(61_000);
    await source.latestBlock();
    expect(source.onSpare()).toBe(false);
  });

  it('keeps a node that only cannot say how many leaves there were', async () => {
    const [main, spare] = [node('main', 100n), node('spare', 100n)];
    const source = steadySource(main.source, spare.source);
    await source.latestBlock();
    main.state.down = true;
    await expect(source.leafCount(1n)).rejects.toThrow('main is down');
    main.state.down = false;
    await source.latestBlock();
    expect(source.onSpare()).toBe(false);
  });

  it('gives the page size of the node it reads from', async () => {
    const [main, spare] = [node('main', 100n, 2_000_000n), node('spare', 100n, 10_000n)];
    const source = steadySource(main.source, spare.source);
    await source.latestBlock();
    expect(source.pageSize).toBe(2_000_000n);
    main.state.down = true;
    await source.latestBlock();
    expect(source.pageSize).toBe(10_000n);
  });

  it('works with no spare node at all', async () => {
    const main = node('main', 100n);
    const onAnswer = vi.fn();
    const source = steadySource(main.source, null, onAnswer);
    expect(await source.latestBlock()).toBe(100n);
    expect(onAnswer).toHaveBeenCalledTimes(1);
    main.state.down = true;
    await expect(source.latestBlock()).rejects.toThrow('main is down');
  });
});
