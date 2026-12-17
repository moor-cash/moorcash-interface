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

const activity: Activity[] = [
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
    useSession: () => ({ connected: true, unlocked: true, activity, chain: 'local' }),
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
  it('groups entries by day', () => {
    renderPanel();
    const today = screen.getByRole('region', { name: 'Today' });
    expect(within(today).getByText('+9.9 USDC')).toBeInTheDocument();
    const before = screen.getByRole('region', { name: 'Yesterday' });
    expect(within(before).getByText('−2 USDC')).toBeInTheDocument();
  });

  it('opens an entry with its privacy facts and steps back on Escape', async () => {
    renderPanel();
    fireEvent.click(screen.getByText('Into private balance').closest('button')!);
    const back = await screen.findByRole('button', { name: 'Back to history' });
    expect(screen.getByText('Public onchain')).toBeInTheDocument();
    expect(screen.getByText('Local test chain')).toBeInTheDocument();
    fireEvent.keyDown(back, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Back to history' })).toBeNull(),
    );
    expect(screen.getByRole('dialog', { name: 'History' })).toBeInTheDocument();
  });
});
