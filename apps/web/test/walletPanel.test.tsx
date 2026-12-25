import { fireEvent, render, screen } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Pool from '../src/lib/pool';
import type * as Session from '../src/lib/session';

const wallet = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const moor = `moort1${'q'.repeat(60)}`;
const session = {
  connected: true,
  unlocked: true,
  chain: 'local',
  walletAddress: wallet,
  walletShort: '0xf39F…2266',
  walletName: 'Test wallet',
  moorAddress: moor,
  publicBalance: { ETH: 0, USDC: 12 },
  publicByChain: { local: { ETH: 0, USDC: 12 } },
  privateBalance: { ETH: 0, USDC: 250 },
  balanceStatus: 'ready',
  arriving: [] as { amount: string }[],
  settings: { hideBalances: false },
  disconnect: vi.fn(),
};
let live = true;
vi.mock('../src/lib/session', async (original) => ({
  ...(await original<typeof Session>()),
  useSession: () => session,
  useMask: () => (text: string) => text,
}));
vi.mock('../src/lib/pool', async (original) => ({
  ...(await original<typeof Pool>()),
  usePoolLive: () => live,
}));

const { WalletPanel } = await import('../src/components/Panels');

const open = () => {
  const onClose = vi.fn();
  render(
    <LazyMotion features={domAnimation}>
      <WalletPanel onClose={onClose} />
    </LazyMotion>,
  );
  return onClose;
};
const tokens = () => [...document.querySelectorAll('.hold__name b')].map((b) => b.textContent);

beforeEach(() => {
  live = true;
  Object.assign(session, { unlocked: true, arriving: [] });
});

describe('Wallet panel', () => {
  it('opens on the private balance, with only the tokens held', () => {
    open();
    expect(screen.getByRole('button', { name: /^Private balance/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(tokens()).toEqual(['USDC']);
    expect(screen.getByTitle(moor)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy Moor address' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /move to private/i })).toBeNull();
  });

  it('shows the public wallet and its address when picked', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: /^Public wallet/ }));
    expect(screen.getByTitle(wallet)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy wallet address' })).toBeInTheDocument();
    expect(screen.queryByTitle(moor)).toBeNull();
  });

  it('offers one way in while the private balance is locked', () => {
    session.unlocked = false;
    open();
    expect(screen.getByRole('button', { name: /^Private balance/ })).toHaveTextContent('Locked');
    expect(screen.getAllByRole('button', { name: 'Sign to open' })).toHaveLength(1);
    expect(tokens()).toEqual([]);
  });

  it('starts on the public wallet where there is no private balance yet', () => {
    live = false;
    open();
    expect(screen.getByRole('button', { name: /^Public wallet/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('says what is still on its way in', () => {
    session.arriving = [{ amount: '5 USDC' }];
    open();
    expect(screen.getByText('5 USDC on its way in. About a minute.')).toBeInTheDocument();
  });

  it('disconnects and closes', () => {
    const onClose = open();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(session.disconnect).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
});
