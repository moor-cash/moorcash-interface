import { fireEvent, render, screen, within } from '@testing-library/react';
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
const section = (name: string) => screen.getByRole('region', { name });
const tokensIn = (name: string) =>
  [...section(name).querySelectorAll('.hold__cell:not(.hold__cell--end) > b')].map(
    (b) => b.textContent,
  );

beforeEach(() => {
  live = true;
  Object.assign(session, { unlocked: true, arriving: [], settings: { hideBalances: false } });
});

describe('Wallet panel', () => {
  it('shows the connected wallet with both of its addresses, each with its own copy button', () => {
    open();
    const card = within(section('Connected wallet'));
    expect(card.getByText('Test wallet')).toBeInTheDocument();
    expect(card.getByRole('img', { name: 'Connected' })).toBeInTheDocument();
    expect(card.getByTitle(wallet)).toHaveTextContent('0xf39F…2266');
    expect(card.getByTitle(moor)).toBeInTheDocument();
    expect(card.getByRole('button', { name: 'Copy wallet address' })).toBeInTheDocument();
    expect(card.getByRole('button', { name: 'Copy Moor address' })).toBeInTheDocument();
  });

  it('opens on the private balance and shows the public wallet when picked', () => {
    open();
    const tab = (name: RegExp) => screen.getByRole('button', { name });
    expect(tab(/^Private balance/)).toHaveAttribute('aria-pressed', 'true');
    expect(tokensIn('Private balance')).toEqual(['USDC']);
    expect(section('Private balance')).toHaveTextContent('250');
    expect(screen.getByRole('button', { name: 'Sync private balance' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /move to private/i })).toBeNull();
    fireEvent.click(tab(/^Public wallet/));
    expect(tokensIn('Public wallet')).toEqual(['USDC']);
    expect(section('Public wallet')).toHaveTextContent('12');
    expect(screen.getByRole('button', { name: 'Refresh public wallet' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Private balance' })).toBeNull();
  });

  it('hides how the balance splits along with the figures', () => {
    session.settings.hideBalances = true;
    open();
    expect(document.querySelector('.wsplit__bar')).toBeEmptyDOMElement();
  });

  it('offers one way in while the private balance is locked', () => {
    session.unlocked = false;
    open();
    expect(section('Connected wallet')).toHaveTextContent('Locked');
    expect(screen.getAllByRole('button', { name: /^Sign/ })).toHaveLength(1);
    expect(screen.queryByTitle(moor)).toBeNull();
    expect(tokensIn('Private balance')).toEqual([]);
  });

  it('starts on the public wallet where there is no private balance yet', () => {
    live = false;
    open();
    expect(screen.getByRole('button', { name: /^Public wallet/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.queryByRole('button', { name: /^Sign/ })).toBeNull();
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
