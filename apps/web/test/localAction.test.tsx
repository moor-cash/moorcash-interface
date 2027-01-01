import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isBehind } from '../src/lib/catchUp';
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

describe('the balance after an action', () => {
  it('counts as behind until the scan has the action, on its own network only', async () => {
    let scanned = false;
    const pool = {
      chain: 'robinhood',
      receipt: () => Promise.resolve({ block: 9, gas: 0 }),
      isCounted: () => true,
      isClosed: () => false,
      hasScanned: () => scanned,
    };
    Object.assign(session, { localPool: pool });
    const { result } = renderHook(() => useLocalAction());
    expect(isBehind('robinhood')).toBe(false);
    await act(() => result.current.run(() => Promise.resolve({ txHash: '0xd1' } as never), null));
    expect([isBehind('robinhood'), isBehind('base')]).toEqual([true, false]);
    scanned = true;
    await vi.waitFor(() => expect(isBehind('robinhood')).toBe(false), { timeout: 3_000 });
  });
});

describe('an action that went through while no node answers', () => {
  const done = { txHash: '0xd1', relayer: null, sender: '0xaa' } as never;
  const noNode = () => Promise.reject(new Error('No node answered.'));
  const head = vi.fn<() => Promise<number>>();
  const at = { scanned: 0 };
  const pool = {
    ...{ chain: 'robinhood', receipt: noNode, head, isClosed: () => false },
    isCounted: (block: number) => at.scanned >= block,
    hasScanned: (block: number) => at.scanned >= block,
  };
  beforeEach(() => {
    vi.useFakeTimers();
    at.scanned = 0;
    head.mockReset().mockImplementationOnce(noNode).mockResolvedValue(9);
    Object.assign(session, { localPool: pool });
  });
  afterEach(() => vi.useRealTimers());
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it('still says what is on its way, and counts the balance as behind until it is in', async () => {
    const { result } = renderHook(() => useLocalAction());
    const entry = { scope: 'public', kind: 'Deposit', amount: '+1 ETH' } as NewActivity;
    await act(() => result.current.run(() => Promise.resolve(done), entry));
    await wait(0);
    // The history does not wait for the network.
    expect(session.record).toHaveBeenCalledTimes(1);
    expect(isBehind('robinhood')).toBe(true);
    await wait(2_000);
    expect(session.expectArrival).toHaveBeenCalledWith({
      ...{ chain: 'robinhood', hash: '0xd1', block: 9, amount: '1 ETH' },
    });
    expect(isBehind('robinhood')).toBe(true);
    at.scanned = 9;
    await wait(5_000);
    expect(isBehind('robinhood')).toBe(false);
    expect(session.record).toHaveBeenCalledTimes(1);
  });

  it('is told once in the history, by the entry its own scan makes', async () => {
    const { result } = renderHook(() => useLocalAction());
    const entry = {
      engine: () => (at.scanned >= 9 ? 'swap-1' : undefined),
      facts: {},
      fallback: { kind: 'Swap' },
    };
    await act(() => result.current.run(() => Promise.resolve(done), entry as never));
    await wait(2_000);
    at.scanned = 9;
    await wait(5_000);
    expect(session.record).not.toHaveBeenCalled();
    expect(session.annotate.mock.calls[0]!.slice(0, 2)).toEqual(['robinhood', 'swap-1']);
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
    const pool = {
      ...waits,
      deposits: waits,
      hasScanned: () => true,
      isSettling: () => false,
      isCounted: () => true,
      head: () => 9,
    };
    Object.assign(session, { localPool: pool });
    rerender();
    await act(async () => {
      send(sent);
      await open;
    });
    await expect(open).resolves.toBe(true);
    await vi.waitFor(() => expect(session.syncLocal).toHaveBeenCalled());
  });

  it.each([
    ['the balance was open', { chain: 'robinhood' }],
    ['the balance was still opening', null],
  ])('stays with its own chain when another one is picked: %s', async (_, first) => {
    const head = () => Promise.resolve(9);
    const own = first && {
      ...deposits,
      deposits,
      hasScanned: () => true,
      isSettling: () => false,
      isCounted: () => true,
      head,
      sync: vi.fn(),
    };
    Object.assign(session, { localPool: own, deposits });
    const { result, rerender } = renderHook(() => useLocalAction());
    const receipt = vi.fn(() => Promise.resolve(null));
    const other = { chain: 'base', receipt, hasScanned: () => true, isCounted: () => true, head };
    const [syncOwn, syncOther] = [session.syncLocal, vi.fn(() => Promise.resolve(0))];
    let open: boolean | undefined;
    await act(async () => {
      open = await result.current.runDeposit(async (d) => {
        const done = await (d as never as typeof deposits).deposit();
        Object.assign(session, { localPool: other, deposits: null, syncLocal: syncOther });
        rerender();
        return done;
      }, entry);
    });
    session.syncLocal = syncOwn;
    expect(open).toBe(!!first);
    await vi.waitFor(() => expect(session.annotate).toHaveBeenCalledTimes(1));
    expect(session.annotate.mock.calls[0]!.slice(0, 2)).toEqual(['robinhood', '0xd1']);
    expect(receipt).not.toHaveBeenCalled();
    expect(syncOther).not.toHaveBeenCalled();
    expect(syncOwn).toHaveBeenCalledTimes(first ? 1 : 0);
  });

  it.each([
    ['counts it already', true, 0],
    ['is still behind it', false, 1],
  ])('is said to be on its way only while the balance %s', async (_, isCounted, times) => {
    const expectArrival = vi.fn();
    const pool = {
      ...{ ...deposits, deposits, head: () => Promise.resolve(9) },
      ...{ hasScanned: () => false, isCounted: () => isCounted, isClosed: () => true },
    };
    Object.assign(session, { localPool: pool, deposits, expectArrival });
    const { result } = renderHook(() => useLocalAction());
    await act(async () => {
      await result.current.runDeposit(deposit as never, entry);
    });
    await vi.waitFor(() => expect(session.refreshBalance).toHaveBeenCalled());
    await act(() => new Promise((done) => setTimeout(done)));
    expect(expectArrival).toHaveBeenCalledTimes(times);
  });

  it('cannot start before the wallet has signed', async () => {
    Object.assign(session, { localPool: null });
    const { result } = renderHook(() => useLocalAction());
    await expect(result.current.runDeposit(deposit as never, entry)).rejects.toThrow('Open your');
  });
});
