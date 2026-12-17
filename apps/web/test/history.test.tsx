import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
const pad = (n: number) => String(n).padStart(2, '0');
const utcDay = (d: Date) =>
  `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()}`;
const hash = `0x${'ab'.repeat(32)}`;
const relayer = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';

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
    }),
  };
});
vi.mock('../src/lib/pool', async (importOriginal) => {
  const real = await importOriginal<typeof Pool>();
  return { ...real, usePoolLive: () => true };
});
vi.mock('../src/lib/market', async (importOriginal) => {
  const real = await importOriginal<typeof Market>();
  return { ...real, chainOf: () => ({ name: 'Local test chain' }) };
});

const { HistoryPanel } = await import('../src/components/Panels');

const renderPanel = () =>
  render(
    <LazyMotion features={domAnimation}>
      <HistoryPanel onClose={() => {}} />
    </LazyMotion>,
  );

describe('History panel', () => {
  it('groups entries by UTC day as MM/DD/YYYY', () => {
    renderPanel();
    const day = screen.getByRole('region', { name: '12/17/2026' });
    expect(within(day).getByText('Withdraw USDC')).toBeInTheDocument();
    const today = screen.getByRole('region', { name: utcDay(now) });
    expect(within(today).getByText('+9.9 USDC')).toBeInTheDocument();
    expect(screen.queryByText('Today')).toBeNull();
    expect(screen.queryByText('Yesterday')).toBeNull();
  });

  it('shows the network and UTC time on each row, and filters by type', () => {
    renderPanel();
    const row = screen.getByText('Withdraw USDC').closest('button')!;
    expect(row.querySelector('.hist__meta')).toHaveTextContent('Local test chain · 08:45:12 UTC');
    expect(within(row).getByText('−5 USDC')).toBeInTheDocument();
    expect(screen.queryByText('Just now')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Deposit' }));
    expect(screen.getByText('Deposit USDC')).toBeInTheDocument();
    expect(screen.queryByText('Withdraw USDC')).toBeNull();
    expect(screen.queryByText('Send USDC')).toBeNull();
  });

  it('lists only the facts of an entry, with notes in tips', async () => {
    renderPanel();
    fireEvent.click(screen.getByText('Withdraw USDC').closest('button')!);
    await screen.findByRole('button', { name: 'Back to history' });
    expect(screen.getByText('Time')).toBeInTheDocument();
    expect(screen.getByText('Dec 17, 2026, 08:45:12 UTC')).toBeInTheDocument();
    expect(screen.getByText('Private balance')).toBeInTheDocument();
    expect(screen.getByTitle(hash)).toHaveTextContent('0xabab…abab');
    expect(screen.queryByRole('button', { name: /^Copy/ })).toBeNull();
    // The local test chain has no explorer.
    expect(screen.queryByRole('link', { name: 'View on explorer' })).toBeNull();
    expect(screen.getByText('1,234')).toBeInTheDocument();
    expect(screen.getByText('0.00004 ETH')).toBeInTheDocument();
    expect(screen.getByText('Public')).toBeInTheDocument();
    for (const note of ['Paid by the relayer', 'Your wallet', 'Your private balance'])
      expect(screen.queryByText(note)).toBeNull();
    expect(screen.getByText(/^0\.0075 USDC · \$/)).toBeInTheDocument();
    expect(screen.queryByText(/chain id/)).toBeNull();
  });

  it('steps back to the list on Escape', async () => {
    renderPanel();
    fireEvent.click(screen.getByText('Deposit USDC').closest('button')!);
    const back = await screen.findByRole('button', { name: 'Back to history' });
    expect(screen.getByText('Network').nextElementSibling).toHaveTextContent('Local test chain');
    fireEvent.keyDown(back, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Back to history' })).toBeNull(),
    );
    expect(screen.getByRole('dialog', { name: 'History' })).toBeInTheDocument();
  });
});
