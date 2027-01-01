import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Session from '../src/lib/session';
import type { LocalUnpaid } from '../src/private/localPool';

const ANNA = `moor1${'q'.repeat(60)}`;
const BEN = `moor1${'z'.repeat(60)}`;
const rest: LocalUnpaid = {
  id: '42',
  token: 'USDG',
  owed: [
    { to: ANNA, amount: 10 },
    { to: BEN, amount: 25 },
  ],
  pending: false,
  unaskedFee: null,
};

const now = vi.hoisted(() => ({
  list: [] as unknown[],
  swap: vi.fn(),
  payUnpaid: vi.fn(),
  dropUnpaid: vi.fn(),
  notify: vi.fn(),
  scanned: {},
  relay: 'self',
  payer: '0x00000000000000000000000000000000000000a1',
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
  unpaidSwaps: () => Promise.resolve(now.list),
  payUnpaid: now.payUnpaid,
  dropUnpaid: now.dropUnpaid,
};
vi.mock('../src/lib/pool', async (original) => ({
  ...(await original<object>()),
  usePoolLive: () => true,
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
        payer: now.payer,
        notify: now.notify,
        syncLocal: () => Promise.resolve(0),
        refreshBalance: () => undefined,
        privateBalance: { ETH: 5 },
        privateByChain: { robinhood: now.scanned },
        settings: { ...session.settings, relay: now.relay },
      };
    },
  };
});

const { SessionProvider } = await import('../src/lib/session');
const { keepSwap } = await import('../src/swap/keptSwap');
const { PrivateSwap } = await import('../src/swap/PrivateSwap');

const tree = () => (
  <LazyMotion features={domAnimation}>
    <SessionProvider>
      <PrivateSwap />
    </SessionProvider>
  </LazyMotion>
);
const open = () => render(tree());
const button = (name: string | RegExp) => screen.findByRole('button', { name });

beforeEach(() => {
  vi.clearAllMocks();
  now.list = [];
  now.scanned = {};
  now.relay = 'self';
  now.payer = '0x00000000000000000000000000000000000000a1';
  now.dropUnpaid.mockImplementation(() => {
    now.list = [];
    return Promise.resolve();
  });
  keepSwap({ chain: 'robinhood', from: 'ETH', to: 'USDG', toPicked: true, amount: '1' });
});

describe('a swap that could not pay everyone', () => {
  it('still offers to pay the rest after the form was left and opened again', async () => {
    now.swap.mockImplementation(() => {
      now.list = [rest];
      return Promise.reject(
        Object.assign(new Error('2 recipients were not paid yet.'), {
          unpaid: 2,
          pending: false,
          retry: () => Promise.reject(new Error('of the page that is gone')),
        }),
      );
    });
    const page = open();
    fireEvent.click(await button('Swap'));
    expect(await button('Pay the 2 remaining')).toBeEnabled();
    // The form it happened in has one button for it, not two.
    expect(screen.queryByText('2 Moor addresses not paid yet')).toBeNull();
    page.unmount();

    now.payUnpaid.mockImplementation(() => {
      now.list = [];
      return Promise.resolve(2);
    });
    open();
    fireEvent.click(await button('Pay the 2 remaining'));
    await waitFor(() =>
      expect(now.notify).toHaveBeenCalledWith('Paid the 2 remaining addresses of your swap.'),
    );
    expect(now.payUnpaid).toHaveBeenCalledExactlyOnceWith('42', expect.any(Function), null);
    await waitFor(() => expect(screen.queryByText('2 Moor addresses not paid yet')).toBeNull());
  });

  it('leaves the form free for another swap', async () => {
    now.list = [rest];
    open();
    await screen.findByText('2 Moor addresses not paid yet');
    expect(screen.getByText('10 USDG')).toBeInTheDocument();
    expect(await button('Swap')).toBeEnabled();
  });

  it('shows once the scan finds the swap, on a page opened too early for it', async () => {
    const page = open();
    await button('Swap');
    now.list = [rest];
    now.scanned = {};
    page.rerender(tree());
    expect(await screen.findByText('2 Moor addresses not paid yet')).toBeInTheDocument();
  });

  it('offers no second payment while the first can still arrive', async () => {
    now.list = [{ ...rest, pending: true }];
    open();
    expect(await screen.findByText(/It can still arrive/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /remaining|Don’t pay/ })).toBeNull();
  });

  it('says why a try failed, stays, and can be tried again', async () => {
    now.list = [rest];
    now.payUnpaid.mockRejectedValue(
      Object.assign(new Error('not paid yet', { cause: new Error('No relayer answered.') }), {
        retry: () => undefined,
      }),
    );
    open();
    fireEvent.click(await button('Pay the 2 remaining'));
    expect(await screen.findByRole('alert')).toHaveTextContent('No relayer answered.');
    expect(await button('Pay the 2 remaining')).toBeEnabled();
  });

  it('stays in view while it is being paid, and takes one press only', async () => {
    now.list = [rest];
    let finish = (_: number) => {};
    now.payUnpaid.mockImplementation((_id, progress: (note: string) => void) => {
      now.list = [];
      progress('Making the proof');
      return new Promise<number>((done) => (finish = done));
    });
    const page = open();
    fireEvent.click(await button('Pay the 2 remaining'));
    now.scanned = {};
    page.rerender(tree());
    const busy = await button('Making the proof…');
    fireEvent.click(busy);
    expect(now.payUnpaid).toHaveBeenCalledTimes(1);
    act(() => finish(0));
    await waitFor(() => expect(now.notify).toHaveBeenCalledWith('Everyone was paid already.'));
  });

  it('can be taken off the list', async () => {
    now.list = [rest];
    open();
    fireEvent.click(await button('Don’t pay them'));
    await waitFor(() => expect(screen.queryByText('2 Moor addresses not paid yet')).toBeNull());
    expect(now.dropUnpaid).toHaveBeenCalledExactlyOnceWith('42');
    expect(now.payUnpaid).not.toHaveBeenCalled();
  });

  it('asks for a wallet first when none is there to pay', async () => {
    now.payer = '';
    now.list = [rest];
    open();
    await screen.findByText('2 Moor addresses not paid yet');
    expect(screen.queryByRole('button', { name: 'Pay the 2 remaining' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Connect an EVM wallet' }).length).toBeGreaterThan(
      1,
    );
  });
});
