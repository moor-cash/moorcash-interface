import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { useLocalAction } from '../src/lib/localAction';
import type { CrossingLeaving } from '../src/private/crossings';
import type { Relay } from '../src/swap/privacy';
import {
  useCrossingAhead,
  useDepositAhead,
  useProofAhead,
  type AheadPayment,
} from '../src/swap/proofAhead';

type Local = Pick<ReturnType<typeof useLocalAction>, 'pool' | 'relayFor'>;

const relay: Relay = {
  relay: 'self',
  chain: 'robinhood',
  native: 'ETH',
  relayerId: 'auto',
  transactions: 1,
  auto: true,
  fee: 0,
  feeFrom: 0,
  order: null,
  fallback: null,
};
const payment: AheadPayment = { kind: 'send', to: 'moor1abc', token: 'ETH', amount: '1' };

function form(first: AheadPayment | null) {
  const proveAhead = vi.fn();
  const dropAhead = vi.fn();
  const local = { pool: { proveAhead, dropAhead }, relayFor: () => null } as unknown as Local;
  const hook = renderHook(
    (p: { payment: AheadPayment | null; running: boolean }) =>
      useProofAhead(local, relay, p.payment, p.running),
    { initialProps: { payment: first, running: false } },
  );
  return { proveAhead, dropAhead, ...hook };
}
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

describe('proving a filled-in form ahead', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('waits until the form is left alone, then proves what it says', () => {
    const { proveAhead, rerender } = form(null);
    wait(1_000);
    expect(proveAhead).not.toHaveBeenCalled();
    rerender({ payment, running: false });
    wait(200);
    rerender({ payment: { ...payment, amount: '12' }, running: false });
    wait(300);
    expect(proveAhead).not.toHaveBeenCalled();
    wait(200);
    expect(proveAhead.mock.calls).toEqual([['send', 'moor1abc', 'ETH', '12', null]]);
  });

  it('stops the proof when the form changes or goes, and never during the run', () => {
    const { dropAhead, proveAhead, rerender, unmount } = form(payment);
    wait(500);
    dropAhead.mockClear();
    rerender({ payment, running: true });
    rerender({ payment: null, running: true });
    wait(1_000);
    expect(dropAhead).not.toHaveBeenCalled();
    expect(proveAhead).toHaveBeenCalledTimes(1);
    rerender({ payment: { ...payment, amount: '2' }, running: false });
    expect(dropAhead).toHaveBeenCalledTimes(1);
    unmount();
    expect(dropAhead).toHaveBeenCalledTimes(2);
  });

  it('proves a filled-in deposit too', () => {
    const pool = { proveDepositAhead: vi.fn(), dropAhead: vi.fn() };
    const { rerender } = renderHook(
      (p: { deposit: { token: string; amount: string } | null }) =>
        useDepositAhead(pool, p.deposit, false),
      { initialProps: { deposit: null as { token: string; amount: string } | null } },
    );
    wait(1_000);
    expect(pool.proveDepositAhead).not.toHaveBeenCalled();
    rerender({ deposit: { token: 'ETH', amount: '1' } });
    wait(500);
    expect(pool.proveDepositAhead.mock.calls).toEqual([['ETH', '1']]);
  });

  it('proves again after a run that failed', () => {
    const { proveAhead, rerender } = form(payment);
    wait(500);
    rerender({ payment, running: true });
    rerender({ payment, running: false });
    wait(500);
    expect(proveAhead).toHaveBeenCalledTimes(2);
  });
});

describe('proving the withdrawal of a swap to another network ahead', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const leaving: CrossingLeaving = {
    ...{ from: 'robinhood', to: 'base', token: 'ETH', amount: 5n, take: '0xdc' },
  };

  type Form = { leaving: CrossingLeaving | null; running: boolean };

  it('starts once the form is left alone, and not again for a new price', () => {
    const swaps = { proveAhead: vi.fn(), dropAhead: vi.fn() };
    const open: Form = { leaving, running: false };
    const { rerender } = renderHook((p: Form) => useCrossingAhead(swaps, p.leaving, p.running), {
      initialProps: open,
    });
    wait(500);
    rerender({ leaving: { ...leaving }, running: false });
    wait(500);
    expect(swaps.proveAhead.mock.calls).toEqual([[leaving]]);
    swaps.dropAhead.mockClear();
    rerender({ leaving: null, running: true });
    expect(swaps.dropAhead).not.toHaveBeenCalled();
    rerender({ leaving: null, running: false });
    expect(swaps.dropAhead).toHaveBeenCalledOnce();
  });
});
