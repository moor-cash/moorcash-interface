import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scannedPast, scannedToNow } from '../src/lib/catchUp';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A pool whose scan moves `step` blocks on each sync. */
function scan({ from = 0, step = 10 } = {}) {
  let at = from;
  let closed = false;
  const sync = vi.fn(() => {
    at += step;
    return Promise.resolve(0);
  });
  return {
    pool: { hasScanned: (b: number) => at > b, isClosed: () => closed },
    sync,
    close: () => (closed = true),
  };
}

describe('scannedPast', () => {
  it('scans until the block is in, then stops', async () => {
    const s = scan();
    const done = scannedPast(s.pool, s.sync, 25);
    await vi.advanceTimersByTimeAsync(60_000);
    await done;
    expect(s.sync).toHaveBeenCalledTimes(3);
  });

  it('looks soon after the transaction, then less often', async () => {
    const s = scan({ step: 0 });
    void scannedPast(s.pool, s.sync, 25).catch(() => undefined);
    const looks: number[] = [];
    for (let second = 1; second <= 12; second++) {
      await vi.advanceTimersByTimeAsync(1_000);
      looks.push(s.sync.mock.calls.length);
    }
    s.close();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(looks).toEqual([1, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5]);
  });

  it('asks nothing when the block is already in or unknown', async () => {
    const s = scan({ from: 50 });
    await scannedPast(s.pool, s.sync, 25);
    await scannedPast(s.pool, s.sync, undefined);
    expect(s.sync).not.toHaveBeenCalled();
  });

  it('outlasts a node that is down for a minute', async () => {
    const s = scan();
    for (let i = 0; i < 20; i++) s.sync.mockRejectedValueOnce(new Error('down'));
    const done = scannedPast(s.pool, s.sync, 5);
    await vi.advanceTimersByTimeAsync(70_000);
    await done;
    expect(s.sync).toHaveBeenCalledTimes(21);
  });

  it('waits out a lost connection however long it lasts', async () => {
    const s = scan();
    const lost = Object.assign(new Error('gone'), { name: 'HttpRequestError' });
    for (let i = 0; i < 100; i++) s.sync.mockRejectedValueOnce(lost);
    const done = scannedPast(s.pool, s.sync, 5);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    await done;
    expect(s.sync).toHaveBeenCalledTimes(101);
  });

  it('gives up after ten minutes on a chain that makes no blocks', async () => {
    const s = scan({ step: 0 });
    const ended = expect(scannedPast(s.pool, s.sync, 5)).rejects.toThrow('did not move');
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    await ended;
    expect(s.sync).toHaveBeenCalledTimes(200);
  });

  it('stops as soon as the balance is locked', async () => {
    const s = scan({ step: 0 });
    const done = scannedPast(s.pool, s.sync, 5);
    const ended = expect(done).rejects.toThrow('closed');
    await vi.advanceTimersByTimeAsync(500);
    s.close();
    await vi.advanceTimersByTimeAsync(3_000);
    await ended;
    expect(s.sync).toHaveBeenCalledTimes(1);
  });
});

describe('scannedToNow', () => {
  const pool = (s: ReturnType<typeof scan>, head: () => Promise<number>) => ({
    ...s.pool,
    ...{ sync: s.sync, head },
  });

  it('reads on until what landed a moment ago is in, and says so', async () => {
    const s = scan();
    const read = vi.fn();
    const done = scannedToNow(
      pool(s, () => Promise.resolve(25)),
      read,
    );
    await vi.advanceTimersByTimeAsync(4_000);
    await done;
    expect(s.sync).toHaveBeenCalledTimes(3);
    expect(read).toHaveBeenCalledOnce();
  });

  it('tells what it finds on the way at once', async () => {
    const s = scan();
    s.sync.mockImplementationOnce(() => Promise.resolve(1));
    const read = vi.fn();
    void scannedToNow(
      pool(s, () => Promise.resolve(25)),
      read,
    );
    await vi.advanceTimersByTimeAsync(600);
    expect(read).toHaveBeenCalledOnce();
  });
});
