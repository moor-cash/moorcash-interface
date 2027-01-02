import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { describe, expect, it, vi } from 'vitest';

import type * as Market from '../src/lib/market';
import type * as Pool from '../src/lib/pool';
import type * as Session from '../src/lib/session';

type Activity = Market.Activity;

const now = new Date();
const short = (d: Date) =>
  d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const yesterday = new Date(now.getTime() - 86_400_000);

const at = new Date(Date.UTC(2026, 11, 17, 8, 45, 12));
const hash = `0x${'ab'.repeat(32)}`;
const relayer = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';
const wallet = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';

const activity: Activity[] = [
  {
    id: 'x2',
    chain: 'local',
    scope: 'public',
    kind: 'Withdraw',
    title: 'To 0x7099…79C8',
    amount: '−5 USDC',
    time: at.getTime() / 1000,
    status: 'Completed',
    from: 'private',
    to: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    hash,
    block: 1234,
    sender: relayer,
    relayed: true,
    moorFee: { amount: 0.0075, symbol: 'USDC', usd: 0.0075 },
    relayerFee: { amount: 0.0002, symbol: 'ETH' },
    gas: { amount: 0.00004, symbol: 'ETH' },
  },
  {
    id: 'x3',
    chain: 'local',
    scope: 'public',
    kind: 'Swap',
    title: 'To 0x7099…79C8 on Base',
    amount: '−0.02 ETH',
    pair: ['ETH', 'USDC'],
    across: 'base',
    time: at.getTime() / 1000,
    status: 'Completed',
    from: 'private',
    to: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    received: { amount: 30.96, symbol: 'USDC', usd: 30.96 },
  },
  {
    id: 'x1',
    chain: 'local',
    scope: 'public',
    kind: 'Deposit',
    title: 'Into private balance',
    amount: '+9.9 USDC',
    when: 'Just now',
    status: 'Completed',
  },
  {
    id: 'swap-7',
    chain: 'local',
    scope: 'private',
    kind: 'Swap',
    title: '10 USDC → DAI',
    amount: '+9.98 DAI',
    sold: '10 USDC',
    pair: ['USDC', 'DAI'],
    time: at.getTime() / 1000 - 60,
    status: 'Completed',
    from: 'private',
    to: 'private',
    hash: `0x${'cd'.repeat(32)}`,
    block: 1200,
    sender: wallet,
    relayed: false,
  },
  {
    id: 'sent-1',
    chain: 'local',
    scope: 'private',
    kind: 'Send',
    title: 'To moor1abc…wxyz',
    amount: '−2 USDC',
    when: short(yesterday),
    status: 'Completed',
  },
] as Activity[];

const mine = vi.hoisted(() => ({ address: '', hidden: false }));
vi.mock('../src/lib/session', async (importOriginal) => {
  const real = await importOriginal<typeof Session>();
  return {
    ...real,
    useSession: () => ({
      connected: true,
      unlocked: true,
      activity,
      allActivity: activity,
      chain: 'local',
      walletAddress: mine.address || wallet,
      paidNames: {},
    }),
    useMask: () => (text: string) => (mine.hidden ? '••••' : text),
  };
});
vi.mock('../src/lib/pool', async (importOriginal) => {
  const real = await importOriginal<typeof Pool>();
  return { ...real, usePoolLive: () => true };
});
vi.mock('../src/lib/market', async (importOriginal) => {
  const real = await importOriginal<typeof Market>();
  return { ...real, chainOf: () => ({ name: 'Localhost' }) };
});

const { HistoryPanel } = await import('../src/components/Panels');

/** The value beside a fact's label in the opened entry. */
const value = (label: string) =>
  [...document.querySelectorAll('.hist__detail dt')]
    .find((dt) => dt.textContent?.replace(/\u00a0.*/, '') === label)!
    .closest('div')!
    .querySelector('dd')!;

const renderPanel = () =>
  render(
    <LazyMotion features={domAnimation}>
      <HistoryPanel onClose={() => {}} />
    </LazyMotion>,
  );

describe('History panel', () => {
  it('groups entries by UTC day, today first by name', () => {
    renderPanel();
    const day = screen.getByRole('region', { name: 'Dec 17, 2026' });
    expect(within(day).getByText('Withdrawn')).toBeInTheDocument();
    const today = screen.getByRole('region', { name: 'Today' });
    expect(within(today).getByText('+9.9 USDC')).toBeInTheDocument();
  });

  it('says on each row what happened and with whom, and filters by type', () => {
    renderPanel();
    const row = screen.getByText('5 USDC').closest('button')!;
    expect(row.querySelector('.hist__meta')).toHaveTextContent(/^To 0x7099…79C8$/);
    expect(within(row).getByText('Withdrawn')).toBeInTheDocument();
    // One network in the history: no network mark on the rows and no filter for it.
    expect(row.querySelector('.hist__net')).toBeNull();
    expect(screen.queryByRole('button', { name: /network/i })).toBeNull();
    expect(screen.queryByText('Just now')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Deposit' }));
    expect(screen.getByText('+9.9 USDC')).toBeInTheDocument();
    expect(screen.queryByText('5 USDC')).toBeNull();
    expect(screen.queryByText('2 USDC')).toBeNull();
  });

  it('names the wallet on Solana that a swap went to', () => {
    activity.push({
      ...activity[0]!,
      id: 'x3',
      kind: 'Swap',
      title: 'To EbURwg…bqhs on Solana',
      amount: '−0.1 ETH',
      to: 'EbURwgNnEFsdy5CBWpuDKD4jmZAAJBT9YiuCKh1sbqhs',
    });
    try {
      renderPanel();
      const row = (text: string) => screen.getByText(text).closest('button')!;
      expect(row('0.1 ETH').querySelector('.hist__meta')).toHaveTextContent(
        /^To EbURwg…bqhs on Solana$/,
      );
      expect(row('+9.98 DAI').querySelector('.hist__meta')).toHaveTextContent(/^Private$/);
    } finally {
      activity.pop();
    }
  });

  it('shows no amount while balances are hidden, in the list, in an entry or on hover', async () => {
    mine.hidden = true;
    try {
      const { container } = renderPanel();
      const amounts = () =>
        [...document.querySelectorAll('.hist__amt, .hist-detail__amt')].map((e) => e.textContent);
      expect(amounts().length).toBeGreaterThan(2);
      for (const text of amounts()) expect(text).toMatch(/^(•{4})+$/);
      const hover = () =>
        [...document.querySelectorAll('[title]')].map((e) => e.getAttribute('title'));
      expect(hover().filter((t) => /\d (USDC|ETH|DAI)/.test(t ?? ''))).toEqual([]);

      fireEvent.click(within(container).getAllByText('Withdrawn')[0]!.closest('button')!);
      await screen.findByRole('button', { name: 'Back to history' });
      expect(value('Moor fee')).toHaveTextContent('••••');
      expect(value('Relayer fee')).toHaveTextContent('••••');
      expect(document.querySelector('.hist-detail')).not.toHaveTextContent(/\d (USDC|ETH)/);
    } finally {
      mine.hidden = false;
    }
  });

  it('lists only the facts of an entry, with notes in tips', async () => {
    renderPanel();
    fireEvent.click(screen.getByText('5 USDC').closest('button')!);
    await screen.findByRole('button', { name: 'Back to history' });
    expect(screen.getByText('Time')).toBeInTheDocument();
    expect(screen.getByText('Dec 17, 2026, 08:45:12 UTC')).toBeInTheDocument();
    expect(screen.getByText('Private balance')).toBeInTheDocument();
    expect(screen.getByTitle(hash)).toHaveTextContent('0xabab…abab');
    expect(screen.queryByRole('button', { name: /^Copy/ })).toBeNull();
    // The local test chain has no explorer.
    expect(screen.queryByRole('link', { name: 'View on explorer' })).toBeNull();
    expect(screen.getByText('1,234')).toBeInTheDocument();
    // The relayer paid the gas; what it cost this wallet is the relayer fee.
    expect(value('Relayer fee')).toHaveTextContent('0.0002 ETH');
    expect(screen.queryByText('0.00004 ETH')).toBeNull();
    expect(screen.queryByText('Visibility')).toBeNull();
    for (const note of ['Paid by the relayer', 'Your wallet', 'Your private balance'])
      expect(screen.queryByText(note)).toBeNull();
    expect(screen.getByText(/^0\.0075 USDC · \$/)).toBeInTheDocument();
    expect(screen.queryByText(/chain id/)).toBeNull();
  });

  it('says what reached a wallet on another network', async () => {
    renderPanel();
    fireEvent.click(screen.getByText('0.02 ETH').closest('button')!);
    await screen.findByRole('button', { name: 'Back to history' });
    expect(value('Received')).toHaveTextContent('30.96 USDC · $30.96');
  });

  it('names the wallet, the relayer and the transaction of an entry', async () => {
    renderPanel();
    fireEvent.click(screen.getByText('5 USDC').closest('button')!);
    await screen.findByRole('button', { name: 'Back to history' });
    expect(value('Wallet')).toHaveTextContent('0xf39F…2266');
    expect(value('Relayer')).toHaveTextContent('0x9965…A4dc');
    expect(value('Transaction')).toHaveTextContent('0xabab…abab');
    expect(document.querySelectorAll('.hist-detail__facts > dl')).toHaveLength(3);
  });

  it('shows "Your wallet" as the relayer of an entry the wallet sent itself', async () => {
    renderPanel();
    fireEvent.click(screen.getByText('+9.98 DAI').closest('button')!);
    await screen.findByRole('button', { name: 'Back to history' });
    expect(value('Relayer')).toHaveTextContent('Your wallet');
    expect(value('Transaction')).toHaveTextContent('0xcdcd…cdcd');
    // Both sides of a swap are the private balance, and the amounts are in the heading.
    expect(screen.queryByText('Private balance')).toBeNull();
    expect(document.querySelector('.hist-detail__amt')).toHaveTextContent('−10 USDC');
  });

  it('links a wallet only where the explorer of that network knows it', async () => {
    activity[0]!.chain = 'base';
    renderPanel();
    fireEvent.click(screen.getByText('5 USDC').closest('button')!);
    await screen.findByRole('button', { name: 'Back to history' });
    expect(value('Relayer').querySelector('a')).toHaveAttribute(
      'href',
      expect.stringContaining('/address/0x9965'),
    );
    expect(value('Wallet').querySelector('a')).not.toBeNull();
    cleanup();

    mine.address = 'FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR';
    renderPanel();
    fireEvent.click(screen.getByText('5 USDC').closest('button')!);
    await screen.findByRole('button', { name: 'Back to history' });
    expect(value('Wallet')).toHaveTextContent('FLDdCk…UrsR');
    expect(value('Wallet').querySelector('a')).toBeNull();
    mine.address = '';
    activity[0]!.chain = 'local';
  });

  it('opens the entry that was pressed when two networks number theirs alike', async () => {
    const complaints = vi.spyOn(console, 'error').mockImplementation(() => {});
    const twin = {
      ...activity[0]!,
      chain: 'base' as const,
      amount: '−7 USDC',
      time: at.getTime() / 1000 - 120,
      block: 4321,
    };
    activity.push(twin);
    renderPanel();
    fireEvent.click(screen.getByText('7 USDC').closest('button')!);
    await screen.findByRole('button', { name: 'Back to history' });
    expect(value('Block')).toHaveTextContent('4,321');
    expect(complaints).not.toHaveBeenCalled();
    activity.pop();
    complaints.mockRestore();
  });

  it('steps back to the list on Escape', async () => {
    renderPanel();
    fireEvent.click(screen.getByText('+9.9 USDC').closest('button')!);
    const back = await screen.findByRole('button', { name: 'Back to history' });
    expect(screen.getByText('Network').nextElementSibling).toHaveTextContent('Localhost');
    fireEvent.keyDown(back, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Back to history' })).toBeNull(),
    );
    expect(screen.getByRole('dialog', { name: 'History' })).toBeInTheDocument();
  });
});
