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
  reopening: false,
  chain: 'local',
  walletAddress: wallet,
  walletShort: '0xf39F…2266',
  walletName: 'Test wallet',
  moorAddress: moor,
  publicBalance: { ETH: 0, USDC: 12 },
  publicByChain: { local: { ETH: 0, USDC: 12 } },
  privateBalance: { ETH: 0, USDC: 250 },
  seenByChain: {} as Record<string, Record<string, number>>,
  readingOlder: [] as string[],
  balanceStatus: 'ready',
  arriving: [] as { amount: string }[],
  settings: { hideBalances: false },
  disconnect: vi.fn(),
  notify: vi.fn(),
  localPool: null as object | null,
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
const pickPrivate = () => fireEvent.click(screen.getByRole('radio', { name: 'Private' }));
const section = (name: string) => screen.getByRole('region', { name });
const tokensIn = (name: string) =>
  [...section(name).querySelectorAll('.hold__cell:not(.hold__cell--end) > b')].map(
    (b) => b.textContent,
  );

beforeEach(() => {
  live = true;
  Object.assign(session, {
    unlocked: true,
    reopening: false,
    seenByChain: {},
    readingOlder: [],
    arriving: [],
    settings: { hideBalances: false },
    localPool: null,
  });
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

  it('says the private balance is opening instead of asking for a signature', () => {
    Object.assign(session, { unlocked: false, reopening: true });
    open();
    expect(within(section('Connected wallet')).getByText('Opening…')).toBeInTheDocument();
    pickPrivate();
    expect(screen.queryByRole('button', { name: 'Sign to open' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Opening…' })).toBeInTheDocument();
  });

  it('shows what was held last while the private balance opens, and that it is being updated', () => {
    Object.assign(session, { unlocked: false, reopening: true });
    session.seenByChain = { local: { ETH: 0, USDC: 40 } };
    open();
    pickPrivate();
    const side = within(section('Private balance'));
    expect(tokensIn('Private balance')).toEqual(['USDC']);
    expect(section('Private balance')).toHaveTextContent('40');
    expect(side.getByText('Updating…')).toBeInTheDocument();
    // Neither a way to open it again nor one to scan what is being scanned.
    expect(side.queryByRole('button')).toBeNull();
    expect(within(section('Connected wallet')).getByText('Opening…')).toBeInTheDocument();
  });

  it('says that older payments are still looked for, only beside the private balance', () => {
    session.readingOlder = ['local'];
    const text = 'Checking older payments. Your balance can still go up.';
    open();
    expect(screen.queryByText(text)).toBeNull();
    pickPrivate();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sync private balance' })).toBeInTheDocument();
  });

  it('says so for the network on screen alone', () => {
    session.readingOlder = ['base'];
    open();
    pickPrivate();
    expect(screen.queryByText(/older payments/)).toBeNull();
  });

  it('keeps the Moor address back until the wallet has signed for it a second time', async () => {
    let checked = false;
    const confirmKeys = vi.fn(() => {
      checked = true;
      return Promise.resolve();
    });
    session.localPool = { keysChecked: () => checked, confirmKeys };
    open();
    const card = within(section('Connected wallet'));
    expect(card.queryByTitle(moor)).toBeNull();
    expect(card.queryByRole('button', { name: 'Copy Moor address' })).toBeNull();
    fireEvent.click(card.getByRole('button', { name: 'Show address' }));
    expect(await card.findByTitle(moor)).toBeInTheDocument();
    expect(card.getByRole('button', { name: 'Copy Moor address' })).toBeInTheDocument();
    expect(confirmKeys).toHaveBeenCalledOnce();
  });

  it('says so when the second signature is rejected, and still shows no address', async () => {
    session.localPool = {
      keysChecked: () => false,
      confirmKeys: () => Promise.reject(Object.assign(new Error('Rejected'), { code: 4001 })),
    };
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Show address' }));
    expect(await screen.findByRole('button', { name: 'Show address' })).toBeEnabled();
    expect(session.notify).toHaveBeenCalledWith(
      'You rejected the signature. Your Moor address stays hidden.',
    );
    expect(screen.queryByTitle(moor)).toBeNull();
  });

  it('opens on the public wallet and shows the private balance when picked', () => {
    open();
    expect(screen.getByRole('radio', { name: 'Public' })).toBeChecked();
    expect(tokensIn('Public wallet')).toEqual(['USDC']);
    expect(section('Public wallet')).toHaveTextContent('12');
    expect(screen.getByRole('button', { name: 'Refresh public wallet' })).toBeInTheDocument();
    pickPrivate();
    expect(tokensIn('Private balance')).toEqual(['USDC']);
    expect(section('Private balance')).toHaveTextContent('250');
    expect(screen.getByRole('button', { name: 'Sync private balance' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /move to private/i })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Public wallet' })).toBeNull();
  });

  it('hides how the balance splits along with the figures', () => {
    session.settings.hideBalances = true;
    open();
    expect(document.querySelector('.wsplit__bar')).toBeEmptyDOMElement();
  });

  it('offers one way in while the private balance is locked', () => {
    session.unlocked = false;
    open();
    pickPrivate();
    expect(section('Connected wallet')).toHaveTextContent('Locked');
    expect(screen.getAllByRole('button', { name: /^Sign/ })).toHaveLength(1);
    expect(screen.queryByTitle(moor)).toBeNull();
    expect(tokensIn('Private balance')).toEqual([]);
  });

  it('asks for no signature where there is no private balance yet', () => {
    live = false;
    open();
    pickPrivate();
    expect(screen.queryByRole('button', { name: /^Sign/ })).toBeNull();
  });

  it('says what is still on its way in', () => {
    session.arriving = [{ amount: '5 USDC' }];
    open();
    pickPrivate();
    expect(screen.getByText('5 USDC arrives in a few seconds.')).toBeInTheDocument();
  });

  it('disconnects and closes', () => {
    const onClose = open();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(session.disconnect).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
});
