import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useLocalAction } from '../src/lib/localAction';
import type { NewActivity } from '../src/lib/session';

const session = vi.hoisted(() => ({
  localPool: {},
  deposits: null as object | null,
  chain: 'robinhood',
  walletAddress: '0xaa',
  syncLocal: vi.fn(() => Promise.resolve(0)),
  refreshBalance: vi.fn(),
  record: vi.fn(),
  annotate: vi.fn(),
  notify: vi.fn(),
  expectArrival: vi.fn(),
}));
vi.mock('../src/lib/session', async (original) => ({
  ...(await original<object>()),
  useSession: () => session,
}));

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(session, { localPool: {}, deposits: null });
});

describe('a payment that ends without an answer', () => {
  it('still brings the balance up to date, since it may have gone through', async () => {
    const { result } = renderHook(() => useLocalAction());
    const lost = new Error('the relayer never confirmed it');
    await act(async () => {
      await expect(result.current.run(() => Promise.reject(lost), null)).rejects.toBe(lost);
    });
    expect(session.syncLocal).toHaveBeenCalledTimes(1);
  });
});

describe('a deposit made while the balance is still being read', () => {
  const sent = { txHash: '0xd1', relayer: null, sender: '0xaa', proofSeconds: 1, proofs: 1 };
  const deposits = {
    chain: 'robinhood',
    receipt: () => Promise.resolve({ block: 9, gas: 0.001 }),
    deposit: () => Promise.resolve(sent),
  };
  const entry: NewActivity = {
    scope: 'public',
    kind: 'Deposit',
    title: 'Into private balance',
    amount: '+1 ETH',
    status: 'Completed',
    from: '0xaa',
    to: 'private',
  };
  const deposit = (d: { deposit: () => Promise<typeof sent> }) => d.deposit() as never;

  it('is in the history at once, and left to the scan that is running', async () => {
    Object.assign(session, { localPool: null, deposits });
    const { result } = renderHook(() => useLocalAction());
    let open: boolean | undefined;
    await act(async () => {
      open = await result.current.runDeposit(deposit as never, entry);
    });
    expect(open).toBe(false);
    await vi.waitFor(() => expect(session.record).toHaveBeenCalledTimes(1));
    expect(session.record.mock.calls[0]![0]).toMatchObject({ ...entry, hash: '0xd1', block: 9 });
    expect(session.annotate.mock.calls[0]!.slice(0, 2)).toEqual(['robinhood', '0xd1']);
    expect(session.refreshBalance).toHaveBeenCalled();
    expect(session.syncLocal).not.toHaveBeenCalled();
  });

  it('is read back when the balance has opened meanwhile', async () => {
    Object.assign(session, { localPool: null, deposits });
    const { result, rerender } = renderHook(() => useLocalAction());
    let send: (done: typeof sent) => void = () => {};
    const waits = { ...deposits, deposit: () => new Promise((resolve) => (send = resolve)) };
    Object.assign(session, { deposits: waits });
    rerender();
    let open: Promise<boolean> | undefined;
    act(() => void (open = result.current.runDeposit(deposit as never, entry)));
    const pool = { ...waits, deposits: waits, hasScanned: () => true, head: () => 9 };
    Object.assign(session, { localPool: pool });
    rerender();
    await act(async () => {
      send(sent);
      await open;
    });
    await expect(open).resolves.toBe(true);
    await vi.waitFor(() => expect(session.syncLocal).toHaveBeenCalled());
  });

  it('cannot start before the wallet has signed', async () => {
    Object.assign(session, { localPool: null });
    const { result } = renderHook(() => useLocalAction());
    await expect(result.current.runDeposit(deposit as never, entry)).rejects.toThrow('Open your');
  });
});
