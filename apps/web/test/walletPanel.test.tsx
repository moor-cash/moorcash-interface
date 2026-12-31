import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { shortMoor } from '../src/lib/address';
import type * as Pool from '../src/lib/pool';
import type * as Session from '../src/lib/session';
import { announce, wallet as solanaWallet } from './solanaWallets';

const wallet = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const moor = `moort1${'q'.repeat(60)}`;
vi.mock('../src/dev/solanaTestWallet', () => ({
  solanaTestWallet: { features: {} },
  solanaOnlyTestWallet: { features: {} },
}));
const session = {
  connected: true,
  unlocked: true,
  reopening: false,
  chain: 'local',
  walletAddress: wallet,
  walletShort: '0xf39F…2266',
  walletName: 'Test wallet',
  solanaOwns: false,
  evmAddress: wallet,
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
const lib = await import('../src/lib/solanaWallet');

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
    chain: 'local',
    solanaOwns: false,
    walletName: 'Test wallet',
    walletAddress: wallet,
    walletShort: '0xf39F…2266',
    evmAddress: wallet,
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

  it('changes the Solana wallet with a button under the addresses, on Solana only', async () => {
    open();
    expect(screen.queryByRole('button', { name: /Solana wallet/ })).toBeNull();
    cleanup();

    session.chain = 'solana';
    lib.lookForWallets();
    announce(
      solanaWallet('Phantom', 'FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR', { allowed: true }),
    );
    await act(async () => {
      await lib.connectSolana(lib.solanaSideOf('Phantom')!);
    });
    open();
    const card = within(section('Connected wallet'));
    expect(card.getByTitle('FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR')).toBeInTheDocument();
    expect(card.queryByRole('button', { name: /Change/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change Solana wallet' }));
    expect(screen.getByRole('dialog', { name: 'Connect a Solana wallet' })).toBeInTheDocument();
    cleanup();

    lib.disconnectSolana();
    open();
    expect(within(section('Connected wallet')).getByText('Not connected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect a Solana wallet' })).toBeInTheDocument();
  });

  it('shows a Solana wallet as the owner, and the EVM wallet as the one beside it', async () => {
    const mine = 'FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR';
    const icon = 'data:image/png;base64,aGk=';
    lib.lookForWallets();
    const solflare = solanaWallet('Solflare', mine);
    solflare.made = { ...solflare.made, icon };
    announce(solflare);
    await act(async () => {
      await lib.connectSolana(lib.solanaSideOf('Solflare')!);
    });
    Object.assign(session, {
      chain: 'base',
      solanaOwns: true,
      walletName: 'Solflare',
      walletAddress: mine,
      walletShort: 'FLDdCk…UrsR',
      evmAddress: '',
    });
    open();
    let card = within(section('Connected wallet'));
    expect(section('Connected wallet').querySelector('img')).toHaveAttribute('src', icon);
    expect(card.getAllByTitle(mine)).toHaveLength(1);
    expect(card.getByText('EVM wallet')).toBeInTheDocument();
    expect(card.getByText('Not connected')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Solana wallet/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Connect an EVM wallet' }));
    expect(screen.getByRole('dialog', { name: 'Connect an EVM wallet' })).toBeInTheDocument();
    cleanup();

    session.evmAddress = wallet;
    open();
    card = within(section('Connected wallet'));
    expect(card.getByTitle(wallet)).toHaveTextContent('0xf39F…2266');
    expect(screen.getByRole('button', { name: 'Change EVM wallet' })).toBeInTheDocument();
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

  it('shows the Moor address short, and copies it once the wallet has signed a second time', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    let checked = false;
    const confirmKeys = vi.fn(() => {
      expect(writeText).not.toHaveBeenCalled();
      checked = true;
      return Promise.resolve();
    });
    session.localPool = { keysChecked: () => checked, confirmKeys };
    open();
    const card = within(section('Connected wallet'));
    expect(card.getByText(shortMoor(moor))).toBeInTheDocument();
    expect(card.queryByTitle(moor)).toBeNull();
    fireEvent.click(card.getByRole('button', { name: 'Copy Moor address' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(moor));
    expect(card.getByTitle(moor)).toBeInTheDocument();
    expect(confirmKeys).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it('copies nothing when the second signature is rejected, and says so', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    session.localPool = {
      keysChecked: () => false,
      confirmKeys: () => Promise.reject(Object.assign(new Error('Rejected'), { code: 4001 })),
    };
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Copy Moor address' }));
    await waitFor(() =>
      expect(session.notify).toHaveBeenCalledWith(
        'You rejected the signature. Your Moor address was not copied.',
      ),
    );
    expect(screen.queryByTitle(moor)).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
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
