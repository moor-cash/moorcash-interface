import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const now = vi.hoisted(() => ({
  session: {},
  annotate: vi.fn(),
}));
vi.mock('../src/lib/session', () => ({ useSession: () => now.session }));

import { useOpenOrders } from '../src/swap/useOpenOrders';
import { useUnpaidSwaps } from '../src/swap/useUnpaidSwaps';
import { useWaitingWithdrawals } from '../src/swap/waitingWithdrawals';

const ask = vi.fn<() => Promise<{ id: string; state: string }[]>>();
const poolWith = (toSolana = { open: ask, endOf: () => 'arrived' }) => ({
  chain: 'robinhood',
  waitingWithdrawals: ask,
  unpaidSwaps: ask,
  toSolana,
});
const noNode = () => Promise.reject(new Error('No node answered.'));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  ask.mockReset();
  now.session = { localPool: poolWith(), privateByChain: {}, annotate: now.annotate };
});
afterEach(() => vi.useRealTimers());

// What they list is money only the user can move on, so a card that stays away looks like money that is gone.
describe.each([
  ['withdrawals that never reached their wallet', useWaitingWithdrawals],
  ['swaps to Solana that have not arrived', useOpenOrders],
  ['swaps that still owe someone', useUnpaidSwaps],
])('%s', (_, useList) => {
  const one = [{ id: '0xa1', state: 'waiting' }];

  it('show once a node answers, with nobody leaving the page', async () => {
    ask.mockImplementationOnce(noNode).mockImplementationOnce(noNode).mockResolvedValue(one);
    const { result } = renderHook(() => useList());
    await wait(0);
    expect(result.current.list).toEqual([]);
    await wait(10_000);
    expect(result.current.list).toEqual(one);
    // Found, so the node is left alone until something moves.
    await wait(60_000);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it('are read again when nothing answered right after one was acted on', async () => {
    ask.mockResolvedValueOnce(one).mockImplementationOnce(noNode).mockResolvedValue([]);
    const { result } = renderHook(() => useList());
    await wait(0);
    expect(result.current.list).toEqual(one);
    await act(() => result.current.refresh());
    await wait(10_000);
    expect(result.current.list).toEqual([]);
  });

  it('are no longer asked for once the page is left', async () => {
    ask.mockImplementation(noNode);
    const { unmount } = renderHook(() => useList());
    await wait(0);
    unmount();
    await wait(60_000);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('never show on another account', async () => {
    ask.mockImplementationOnce(noNode).mockResolvedValue(one);
    const { result, rerender } = renderHook(() => useList());
    await wait(0);
    const other = vi.fn(() => Promise.resolve([]));
    now.session = {
      ...now.session,
      localPool: {
        ...poolWith({ open: other, endOf: () => 'arrived' }),
        waitingWithdrawals: other,
        unpaidSwaps: other,
      },
    };
    rerender();
    await wait(10_000);
    expect(result.current.list).toEqual([]);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe('a swap to Solana on its way', () => {
  it('is asked about every 15 seconds, one question at a time', async () => {
    const open = [{ id: '0xa1', state: 'open' }];
    ask.mockResolvedValue(open);
    const { result } = renderHook(() => useOpenOrders());
    await wait(0);
    const before = ask.mock.calls.length;
    await wait(45_000);
    expect(ask.mock.calls.length - before).toBe(3);
    let answer = (_: typeof open) => undefined as void;
    ask.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await wait(60_000);
    expect(ask.mock.calls.length - before).toBe(4);
    answer([]);
    await wait(0);
    expect(result.current.list).toEqual([]);
    expect(now.annotate).toHaveBeenCalledWith('robinhood', expect.anything(), {
      status: 'Completed',
    });
  });
});
