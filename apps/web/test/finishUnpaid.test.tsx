import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Session from '../src/lib/session';
import type { LocalRelay, LocalUnpaid } from '../src/private/localPool';

const ANNA = `moor1${'q'.repeat(60)}`;
const BEN = `moor1${'z'.repeat(60)}`;
const RELAYER = '0x00000000000000000000000000000000000000f1';
/** Another swap in every test: the app counts its failed tries for each. */
let id = 0;
const owing = (more: Partial<LocalUnpaid> = {}): LocalUnpaid => ({
  id: String(id),
  token: 'USDG',
  owed: [
    { to: ANNA, amount: 10 },
    { to: BEN, amount: 25 },
  ],
  pending: false,
  unaskedFee: 0.0012,
  ...more,
});
const byRelayer = {
  relay: 'network',
  relayerId: RELAYER,
  chain: 'robinhood',
  native: 'ETH',
  fee: 0.001,
  feeFrom: 0.001,
  transactions: 1,
  auto: true,
  order: [{ id: RELAYER, address: '0x0000…00f1', host: 'relayer', fee: 0.001 }],
  fallback: null,
};
const byWallet = { ...byRelayer, relay: 'self', fee: 0, order: null };

const now = vi.hoisted(() => ({
  list: [] as unknown[],
  relay: {},
  relayers: 'ready',
  swap: vi.fn(),
  payUnpaid: vi.fn<(id: string, progress: unknown, relay: unknown) => Promise<number>>(),
  notify: vi.fn(),
  scanned: {},
}));
const pool = {
  chain: 'robinhood',
  canSwap: true,
  spendable: () => 5,
  loadProver: () => Promise.resolve(),
  dropAhead: () => undefined,
  waitingWithdrawals: () => Promise.resolve([]),
  swaps: () => [],
  sent: () => [],
  planSwap: () => ({
    merges: 0,
    notes: 1,
    followUps: 2,
    followUpSends: 1,
    inProof: 3,
    inRoute: true,
    mixesLabels: false,
  }),
  swap: now.swap,
  receipt: () => Promise.resolve(null),
  head: () => Promise.resolve(1),
  isCounted: () => true,
  unpaidSwaps: () => Promise.resolve(now.list),
  payUnpaid: now.payUnpaid,
};
vi.mock('../src/lib/pool', async (original) => ({
  ...(await original<object>()),
  usePoolLive: () => true,
}));
vi.mock('../src/lib/registry', async (original) => ({
  ...(await original<object>()),
  useRegistry: () => ({ status: now.relayers, relayers: [] }),
}));
vi.mock('../src/swap/privacy', async (original) => ({
  ...(await original<object>()),
  useRelay: () => now.relay,
  drawRelay: () => now.relay,
}));
vi.mock('../src/swap/useLocalQuote', async (original) => ({
  ...(await original<object>()),
  useLocalQuote: () => ({
    quote: { amountOut: 2_000_000_000n, out: 2000, swapFee: 0, route: null, paysRelayer: false },
    previous: null,
    failed: null,
    loading: false,
    waiting: null,
    refresh: () => undefined,
  }),
}));
vi.mock('../src/lib/session', async (original) => {
  const real = await original<typeof Session>();
  return {
    ...real,
    useSession: () => {
      const session = real.useSession();
      return {
        ...session,
        chain: 'robinhood',
        localPool: pool,
        connected: true,
        payer: '0x00000000000000000000000000000000000000a1',
        notify: now.notify,
        syncLocal: () => Promise.resolve(0),
        refreshBalance: () => undefined,
        privateBalance: { ETH: 5 },
        privateByChain: { robinhood: now.scanned },
      };
    },
  };
});

const { SessionProvider } = await import('../src/lib/session');
const { keepSwap } = await import('../src/swap/keptSwap');
const { FinishUnpaid } = await import('../src/swap/FinishUnpaid');
const { PrivateSwap } = await import('../src/swap/PrivateSwap');

const tree = () => (
  <LazyMotion features={domAnimation}>
    <SessionProvider>
      <FinishUnpaid />
      <PrivateSwap />
    </SessionProvider>
  </LazyMotion>
);
const card = () => screen.queryByText('2 Moor addresses not paid yet');
/** Long enough for everything that needs no clock. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(50));

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  id++;
  now.list = [];
  now.relay = byRelayer;
  now.relayers = 'ready';
  now.scanned = {};
  now.payUnpaid.mockImplementation(() => {
    now.list = [];
    return Promise.resolve(2);
  });
  keepSwap({ chain: 'robinhood', from: 'ETH', to: 'USDG', toPicked: true, amount: '1' });
});
afterEach(() => void vi.useRealTimers());

describe('the rest of a swap that was cut off', () => {
  it('is paid through a relayer without a press, once', async () => {
    now.list = [owing()];
    render(tree());
    await waitFor(() =>
      expect(now.notify).toHaveBeenCalledWith('Paid the 2 remaining addresses of your swap.'),
    );
    await settle();
    expect(now.payUnpaid).toHaveBeenCalledExactlyOnceWith(
      String(id),
      expect.any(Function),
      expect.objectContaining({ order: [{ address: RELAYER }] }),
    );
    expect(card()).toBeNull();
  });

  it.each([
    ['the wallet has to send it', byWallet, {}],
    ['the relayer asks for more than before', { ...byRelayer, fee: 0.002 }, {}],
    ['it is for the user to decide', byRelayer, { unaskedFee: null }],
  ])('waits for a press when %s', async (_, relay, more) => {
    now.list = [owing(more)];
    now.relay = relay;
    render(tree());
    expect(await screen.findByText('2 Moor addresses not paid yet')).toBeInTheDocument();
    await settle();
    expect(now.payUnpaid).not.toHaveBeenCalled();
  });

  it('asks nobody anything while the relayers are still being read', async () => {
    now.list = [owing()];
    now.relay = { ...byWallet, fallback: 'no-relayer' };
    now.relayers = 'loading';
    const page = render(tree());
    await settle();
    expect(card()).toBeNull();
    expect(now.payUnpaid).not.toHaveBeenCalled();
    now.relay = byRelayer;
    now.relayers = 'ready';
    page.rerender(tree());
    await waitFor(() => expect(now.payUnpaid).toHaveBeenCalledTimes(1));
  });

  it('says so while no relayer can send, and is paid once one can', async () => {
    now.list = [owing()];
    now.relay = { ...byWallet, fallback: 'no-relayer' };
    const page = render(tree());
    expect(await screen.findByText(/Moor pays them as soon as one can\./)).toBeInTheDocument();
    await settle();
    expect(now.payUnpaid).not.toHaveBeenCalled();
    now.relay = byRelayer;
    page.rerender(tree());
    await waitFor(() => expect(now.payUnpaid).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(card()).toBeNull());
  });

  it('is left alone while a send to them can still arrive', async () => {
    now.list = [owing({ pending: true })];
    render(tree());
    await settle();
    expect(now.payUnpaid).not.toHaveBeenCalled();
    expect(card()).toBeNull();
  });

  it('is tried three times, then asks', async () => {
    now.list = [owing()];
    now.payUnpaid.mockRejectedValue(new Error('No relayer answered.'));
    render(tree());
    await waitFor(() => expect(now.payUnpaid).toHaveBeenCalledTimes(1));
    await settle();
    expect(card()).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(20_100));
    expect(now.payUnpaid).toHaveBeenCalledTimes(2);
    expect(now.notify).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(20_100));
    expect(now.payUnpaid).toHaveBeenCalledTimes(3);
    expect(now.notify).toHaveBeenCalledExactlyOnceWith(
      '2 Moor addresses not paid yet. You can pay them in Swap.',
    );
    expect(await screen.findByText('2 Moor addresses not paid yet')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(now.payUnpaid).toHaveBeenCalledTimes(3);
  });

  it('never costs more than that without a yes', async () => {
    now.list = [owing()];
    render(tree());
    await waitFor(() => expect(now.payUnpaid).toHaveBeenCalled());
    const { confirmFeeIncrease: ask } = now.payUnpaid.mock.calls[0]![2] as LocalRelay;
    const more = { previousFee: 0.001, relayer: RELAYER };
    expect(await ask({ ...more, newFee: 0.0011 })).toBe(true);
    expect(await ask({ ...more, newFee: 0.0013 })).toBe(false);
    expect(await ask({ ...more, newFee: 0.0001, token: 'USDG' })).toBe(false);
  });

  it('follows the swap it belongs to, and the form is free for the next one', async () => {
    const swapDone = { proofSeconds: 1, proofs: 1, txHash: '0x1', relayer: RELAYER };
    now.swap.mockImplementation(() => {
      now.list = [owing()];
      return Promise.reject(
        Object.assign(new Error('2 recipients were not paid yet.'), {
          ...{ swapDone, unpaid: 2, pending: false },
          retry: () => Promise.reject(new Error('nobody presses')),
        }),
      );
    });
    const page = render(tree());
    fireEvent.click(await screen.findByRole('button', { name: 'Swap privately' }));
    await waitFor(() =>
      expect(now.notify).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(
          /^Swapped 1 ETH for about [\d,.]+ USDG\. 2 Moor addresses are still being paid\.$/,
        ),
      ),
    );
    expect(screen.queryByRole('button', { name: /remaining/ })).toBeNull();
    now.scanned = {};
    page.rerender(tree());
    await waitFor(() => expect(now.payUnpaid).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(now.notify).toHaveBeenLastCalledWith('Paid the 2 remaining addresses of your swap.'),
    );
  });
});
