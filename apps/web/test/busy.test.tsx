import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useTx } from '../src/components/chain/useTx';
import { isBusy } from '../src/lib/busy';
import { SessionProvider } from '../src/lib/session';
import { useInlineRun } from '../src/swap/inlineRun';

/** A promise the test ends when it wants to. */
function pending() {
  let end!: () => void;
  let fail!: (e: Error) => void;
  const work = new Promise<string>((resolve, reject) => {
    end = () => resolve('Done.');
    fail = reject;
  });
  return { work, end, fail };
}

describe('a page is busy', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const settle = () => act(() => vi.advanceTimersByTimeAsync(5_000));

  it.each(['end', 'fail'] as const)(
    'from the press on a trade to its result (%s), even when its form is gone',
    async (how) => {
      const trade = pending();
      const { result, unmount } = renderHook(() => useInlineRun(), { wrapper: SessionProvider });
      expect(isBusy()).toBe(false);
      act(() => result.current.start(() => trade.work));
      expect(isBusy()).toBe(true);
      await settle();
      unmount();
      expect(isBusy()).toBe(true);
      trade[how](new Error('refused'));
      await settle();
      expect(isBusy()).toBe(false);
    },
  );

  it('no longer shows why the last try failed once the form changes', async () => {
    const trade = pending();
    const { result } = renderHook(() => useInlineRun(), { wrapper: SessionProvider });
    act(() => result.current.start(() => trade.work));
    await settle();
    trade.fail(new Error('refused'));
    await settle();
    expect(result.current.error).not.toBe('');
    act(() => result.current.reset());
    expect(result.current.error).toBe('');
  });

  it.each(['end', 'fail'] as const)('while a vote or a stake is sent (%s)', async (how) => {
    const vote = pending();
    const { result } = renderHook(() => useTx('It failed.'));
    act(() => void result.current.run(() => vote.work));
    expect(isBusy()).toBe(true);
    vote[how](new Error('refused'));
    await settle();
    expect(isBusy()).toBe(false);
  });
});
