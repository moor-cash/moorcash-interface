import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { countDown, scanDelay, timeLeft } from '../src/lib/countdown';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('the wait for a new note', () => {
  it('is about a minute on Robinhood Chain and none where the scan reads the head', () => {
    expect(scanDelay({ confirmations: 600n, blocksPerSecond: 9.3 })).toBeCloseTo(64.5, 1);
    expect(timeLeft(scanDelay({ confirmations: 600n, blocksPerSecond: 9.3 }))).toBe(
      'About 60 seconds left',
    );
    expect(timeLeft(scanDelay({ confirmations: 0n, blocksPerSecond: 1 }))).toBe('Almost ready');
  });

  it('counts down in tens and ends on almost', () => {
    const said: string[] = [];
    countDown(25, (text) => said.push(text));
    vi.advanceTimersByTime(120_000);
    expect(said).toEqual([
      'About 30 seconds left',
      'About 20 seconds left',
      'About 10 seconds left',
      'Almost ready',
    ]);
  });

  it('says nothing more once stopped', () => {
    const say = vi.fn();
    countDown(60, say)();
    vi.advanceTimersByTime(120_000);
    expect(say).toHaveBeenCalledTimes(1);
  });
});
