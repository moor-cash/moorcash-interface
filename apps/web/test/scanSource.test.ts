import type { PoolEvent, FullSource } from '@moor/shielded';
import { HttpRequestError, TimeoutError } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { steadySource } from '../src/private/scanSource';

type Source = FullSource;

/** A node whose events carry its name, so a test can see who answered. */
function node(name: string, head: bigint, pageSize = 100n) {
  const state = { down: false, error: new Error(`${name} is down`) };
  const answer = <T>(value: T) =>
    state.down ? Promise.reject(state.error) : Promise.resolve(value);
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

const refusal = () => new HttpRequestError({ url: 'https://main.test' });
const silence = () => new TimeoutError({ body: {}, url: 'https://main.test' });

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

  describe('with far more left to read than the spare node serves in a few seconds', () => {
    const HEAD = 4_000_000n;
    const pair = () => {
      const [main, spare] = [node('main', HEAD, 10_000_000n), node('spare', HEAD, 10_000n)];
      main.state.error = refusal();
      return { main, spare, source: steadySource(main.source, spare.source) };
    };

    it('asks the main node again for what it turned down, and for nothing else', async () => {
      const { main, spare, source } = pair();
      await source.latestBlock(1n);
      main.state.down = true;
      const late = source.events(1n, 3_000_000n);
      await vi.advanceTimersByTimeAsync(6_000);
      main.state.down = false;
      const other = source.events(3_000_001n, HEAD);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await late).toMatchObject([{ name: 'main', from: 1n }]);
      await other;
      expect(main.events.mock.calls.filter(([from]) => from === 3_000_001n)).toHaveLength(1);
      expect(spare.events).not.toHaveBeenCalled();
      await source.latestBlock(HEAD);
      expect(source.onSpare()).toBe(false);
    });

    it('waits out a refusal of the last check too, which would cost the whole scan', async () => {
      const { main, source } = pair();
      await source.latestBlock(1n);
      main.state.down = true;
      const known = source.isKnownRoot(1n);
      await vi.advanceTimersByTimeAsync(4_000);
      main.state.down = false;
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await known).toBe(true);
    });

    it('waits for the count of leaves, without which a page cut short would pass', async () => {
      const { main, source } = pair();
      await source.latestBlock(1n);
      main.state.down = true;
      const leaves = source.leafCount(HEAD);
      await vi.advanceTimersByTimeAsync(4_000);
      main.state.down = false;
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await leaves).toBe(0);
    });

    it('does not hold a count of leaves that never comes against the main node', async () => {
      const { main, source } = pair();
      await source.latestBlock(1n);
      main.state.down = true;
      const leaves = source.leafCount(1n).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(16_000);
      expect(await leaves).toBe(main.state.error);
      main.state.down = false;
      await source.latestBlock(1n);
      expect(source.onSpare()).toBe(false);
    });

    it('goes to the spare node when the main one turns everything down for long', async () => {
      const { main, source } = pair();
      await source.latestBlock(1n);
      main.state.down = true;
      const events = source.events(1n, HEAD).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(16_000);
      expect(await events).toBe(main.state.error);
      await source.latestBlock(1n);
      expect(source.onSpare()).toBe(true);
      expect(source.pageSize).toBe(10_000n);
    });

    it('does not wait for a main node that says nothing at all', async () => {
      const { main, source } = pair();
      await source.latestBlock(1n);
      main.state.down = true;
      main.state.error = silence();
      await expect(source.events(1n, HEAD)).rejects.toBe(main.state.error);
      await source.latestBlock(1n);
      expect(source.onSpare()).toBe(true);
    });

    it('leaves the last blocks to the spare node at once', async () => {
      const { main, source } = pair();
      await source.latestBlock(1n);
      main.state.down = true;
      await expect(source.events(HEAD - 100_000n, HEAD)).rejects.toBe(main.state.error);
    });

    it('stops asking for a scan that was given up', async () => {
      const { main, source } = pair();
      await source.latestBlock(1n);
      main.state.down = true;
      const events = source.events(1n, HEAD).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(2_500);
      main.state.down = false;
      await source.latestBlock(1n);
      main.state.down = true;
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await events).toBe(main.state.error);
    });

    it('gives the main node a second chance when the spare one was first with the head', async () => {
      const { main, source } = pair();
      vi.mocked(main.source.latestBlock).mockRejectedValueOnce(refusal());
      expect(await source.latestBlock(1n)).toBe(HEAD);
      expect(source.onSpare()).toBe(false);
      // A short scan is quicker where it is.
      vi.mocked(main.source.latestBlock).mockRejectedValueOnce(refusal());
      await source.latestBlock(HEAD - 1_000n);
      expect(source.onSpare()).toBe(true);
    });

    it('gives none to a main node that says nothing', async () => {
      const { main, source } = pair();
      vi.mocked(main.source.latestBlock).mockReturnValue(new Promise(() => undefined));
      const head = source.latestBlock(1n);
      await vi.advanceTimersByTimeAsync(2_600);
      expect(await Promise.race([head, Promise.resolve('still waiting')])).toBe(HEAD);
      expect(source.onSpare()).toBe(true);
    });

    it('does not wait where the spare node is as quick', async () => {
      const [main, spare] = [node('main', HEAD, 10_000n), node('spare', HEAD, 10_000n)];
      main.state.error = refusal();
      const source = steadySource(main.source, spare.source);
      await source.latestBlock(1n);
      main.state.down = true;
      await expect(source.events(1n, HEAD)).rejects.toBe(main.state.error);
    });
  });

  describe('with a long way to go on the spare node', () => {
    const failedOnce = async () => {
      const [main, spare] = [node('main', 1_000n, 1_000n), node('spare', 1_000n, 100n)];
      const source = steadySource(main.source, spare.source);
      await source.latestBlock(1n);
      main.state.down = true;
      await source.events(1n, 1_000n).catch(() => undefined);
      main.events.mockClear();
      return { main, spare, source };
    };

    it('looks whether the main one serves logs again first', async () => {
      const { main, source } = await failedOnce();
      main.state.down = false;
      expect(await source.latestBlock(1n)).toBe(1_000n);
      expect(main.events.mock.calls).toEqual([[1n, 1n]]);
      expect(source.onSpare()).toBe(false);
    });

    it('goes with the spare one when it does not', async () => {
      const { main, source } = await failedOnce();
      await source.latestBlock(1n);
      expect(source.onSpare()).toBe(true);
      main.events.mockReturnValue(new Promise(() => undefined));
      const head = source.latestBlock(1n);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await head).toBe(1_000n);
      expect(source.onSpare()).toBe(true);
    });

    it('does not fall for a main node that serves one block and no more', async () => {
      const { main, source } = await failedOnce();
      main.state.down = false;
      await source.latestBlock(1n);
      main.state.down = true;
      await source.events(1n, 1_000n).catch(() => undefined);
      main.state.down = false;
      await source.latestBlock(1n);
      expect(source.onSpare()).toBe(true);
    });

    it('does not look for a few blocks', async () => {
      const { main, source } = await failedOnce();
      main.state.down = false;
      await source.latestBlock(700n);
      expect(main.events).not.toHaveBeenCalled();
      expect(source.onSpare()).toBe(true);
    });
  });

  describe('where the spare node turns a scan down too', () => {
    const onSpare = async () => {
      const [main, spare] = [node('main', 100n), node('spare', 100n)];
      spare.state.error = refusal();
      const source = steadySource(main.source, spare.source);
      await source.latestBlock(1n);
      main.state.down = true;
      await source.events(1n, 10n).catch(() => undefined);
      await source.latestBlock(1n);
      expect(source.onSpare()).toBe(true);
      spare.state.down = true;
      return { main, spare, source };
    };

    it('ends the scan as soon as the main node serves logs again', async () => {
      const { main, spare, source } = await onSpare();
      const ends = Promise.all(
        [1n, 11n].map((from) => source.events(from, from + 9n).catch((e: unknown) => e)),
      );
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await Promise.race([ends, Promise.resolve('still waiting')])).toBe('still waiting');
      main.state.down = false;
      main.events.mockClear();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await ends).toEqual([spare.state.error, spare.state.error]);
      // A block is enough to tell, and one question for all that wait.
      expect(main.events.mock.calls).toEqual([[1n, 1n]]);
      spare.state.down = false;
      await source.latestBlock(1n);
      expect(source.onSpare()).toBe(false);
    });

    it('waits for the spare one while the main node is away', async () => {
      const { spare, source } = await onSpare();
      const events = source.events(1n, 10n);
      await vi.advanceTimersByTimeAsync(20_000);
      spare.state.down = false;
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await events).toMatchObject([{ name: 'spare', from: 1n }]);
    });

    it('gives up when neither comes back', async () => {
      const { spare, source } = await onSpare();
      const events = source.events(1n, 10n).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(32_000);
      expect(await events).toBe(spare.state.error);
    });

    it('does not wait for an answer that will not change', async () => {
      const { spare, source } = await onSpare();
      spare.state.error = new Error('no such block');
      await expect(source.events(1n, 10n)).rejects.toThrow('no such block');
    });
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
