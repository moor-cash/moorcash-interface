import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as SolanaWallet from '../src/lib/solanaWallet';
import { announce, settle, wallet } from './solanaWallets';

const phantom = { request: vi.fn() };
const rabby = { request: vi.fn() };
const session = {
  connected: false,
  connecting: false,
  connectError: '',
  walletProvider: null as unknown,
  walletName: '',
  solanaOwns: false,
  evmAddress: '',
  connect: vi.fn(),
  ownWithSolana: vi.fn(),
};
vi.mock('../src/dev/solanaTestWallet', () => ({
  solanaTestWallet: { features: {} },
  solanaOnlyTestWallet: { features: {} },
}));
vi.mock('../src/lib/session', () => ({ useSession: () => session }));
vi.mock('../src/lib/wallets', async (original) => ({
  ...(await original<object>()),
  useAnnouncedWallets: () => [
    { info: { uuid: '1', name: 'Phantom', icon: '', rdns: 'app.phantom' }, provider: phantom },
    { info: { uuid: '2', name: 'Rabby', icon: '', rdns: 'io.rabby' }, provider: rabby },
  ],
}));

let lib: typeof SolanaWallet;
let onClose: ReturnType<typeof vi.fn<() => void>>;

async function open({ beside = false } = {}) {
  const { ConnectWallet } = await import('../src/components/ConnectWallet');
  onClose = vi.fn<() => void>();
  const page = () => (
    <LazyMotion features={domAnimation}>
      <ConnectWallet open onClose={onClose} beside={beside} />
    </LazyMotion>
  );
  const view = render(page());
  return () => view.rerender(page());
}
const pick = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const kinds = async () =>
  within(await screen.findByRole('list', { name: 'What to connect in Phantom' }));

beforeEach(async () => {
  localStorage.clear();
  Object.assign(session, {
    connected: false,
    connecting: false,
    connectError: '',
    walletProvider: null,
    walletName: '',
    solanaOwns: false,
    evmAddress: '',
  });
  session.connect.mockReset();
  session.ownWithSolana.mockReset();
  vi.resetModules();
  lib = await import('../src/lib/solanaWallet');
  lib.lookForWallets();
});

describe('A wallet with an EVM and a Solana account', () => {
  it('asks which one to connect, and closes once EVM is', async () => {
    const solana = wallet('Phantom', 'PhantomSolana');
    announce(solana);
    const update = await open();
    pick(/Phantom/);
    expect(session.connect).not.toHaveBeenCalled();
    const list = await kinds();
    expect(list.getAllByRole('button')).toHaveLength(2);

    fireEvent.click(list.getByRole('button', { name: /^EVM/ }));
    expect(session.connect).toHaveBeenCalledWith(phantom, 'Phantom');
    expect(solana.connect).not.toHaveBeenCalled();
    Object.assign(session, { connected: true, walletProvider: phantom });
    update();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('comes back for EVM after Solana, since the private balance opens with it', async () => {
    announce(wallet('Phantom', 'PhantomSolana'));
    await open();
    pick(/Phantom/);
    fireEvent.click((await kinds()).getByRole('button', { name: /^Solana/ }));
    await waitFor(() => expect(lib.solanaWallet()?.address).toBe('PhantomSolana'));
    const list = await kinds();
    expect(list.getByRole('button', { name: /^Solana/ })).toHaveTextContent('Connected');
    expect(list.getByRole('button', { name: /^EVM/ })).not.toHaveTextContent('Connected');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('is done after Solana when EVM was connected before', async () => {
    announce(wallet('Phantom', 'PhantomSolana'));
    Object.assign(session, { connected: true, walletProvider: phantom, walletName: 'Phantom' });
    await open();
    pick(/Phantom/);
    fireEvent.click((await kinds()).getByRole('button', { name: /^Solana/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it('goes back to all wallets, by the arrow or after a refusal', async () => {
    announce(wallet('Phantom', 'PhantomSolana', { refuses: true }));
    await open();
    pick(/Phantom/);
    await kinds();
    pick(/^Back$/);
    expect(await screen.findByRole('list', { name: 'Wallets in this browser' })).toBeVisible();
    pick(/Phantom/);
    fireEvent.click((await kinds()).getByRole('button', { name: /^Solana/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Phantom did not share an account.');
    const waiting = within(screen.getByRole('dialog', { name: 'Connect to Phantom' }));
    fireEvent.click(waiting.getByRole('button', { name: 'Other wallets' }));
    expect(await screen.findByRole('list', { name: 'Wallets in this browser' })).toBeVisible();
  });
});

it('connects a wallet with only an EVM account straight away', async () => {
  announce(wallet('Phantom', 'PhantomSolana'));
  await open();
  pick(/Rabby/);
  expect(session.connect).toHaveBeenCalledWith(rabby, 'Rabby');
});

describe('A wallet with only a Solana account', () => {
  it('is in the list, and opens the private balance with that account', async () => {
    announce(wallet('Phantom', 'PhantomSolana'), wallet('Solflare', 'SolflareSolana'));
    await open();
    const list = within(screen.getByRole('list', { name: 'Wallets in this browser' }));
    expect(list.getAllByRole('button', { name: /Phantom/ })).toHaveLength(1);
    pick(/Solflare/);
    await waitFor(() => expect(session.ownWithSolana).toHaveBeenCalledOnce());
    expect(lib.solanaWallet()?.address).toBe('SolflareSolana');
    expect(session.connect).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('does not take the private balance when its answer comes after the window was closed', async () => {
    const solflare = wallet('Solflare', 'SolflareSolana');
    const asked = await solflare.connect({ silent: false });
    let approve = () => {};
    solflare.connect.mockImplementation(() => new Promise((done) => (approve = () => done(asked))));
    announce(solflare);
    await open();
    pick(/Solflare/);
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    approve();
    await waitFor(() => expect(lib.solanaWallet()?.address).toBe('SolflareSolana'));
    await settle();
    expect(session.ownWithSolana).not.toHaveBeenCalled();
  });

  it('is marked while it is connected', async () => {
    announce(wallet('Solflare', 'SolflareSolana'));
    await lib.connectSolana(lib.solanaSideOf('Solflare')!);
    Object.assign(session, { connected: true, solanaOwns: true, walletName: 'Solflare' });
    await open();
    expect(screen.getByRole('button', { current: true })).toHaveTextContent('Solflare');
    pick(/Solflare/);
    expect(onClose).toHaveBeenCalledOnce();
    expect(session.ownWithSolana).not.toHaveBeenCalled();
  });

  it('gives way to an EVM wallet that was only beside it', async () => {
    announce(wallet('Solflare', 'SolflareSolana'));
    await lib.connectSolana(lib.solanaSideOf('Solflare')!);
    Object.assign(session, { connected: true, solanaOwns: true, walletProvider: rabby });
    const update = await open();
    pick(/Rabby/);
    expect(session.connect).toHaveBeenCalledWith(rabby, 'Rabby');
    expect(onClose).not.toHaveBeenCalled();
    Object.assign(session, { solanaOwns: false });
    update();
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('A wallet with both kinds, and no EVM account to use', () => {
  it('can open the private balance with its Solana account, once that is connected', async () => {
    announce(wallet('Phantom', 'PhantomSolana'));
    await open();
    pick(/Phantom/);
    expect(
      screen.queryByRole('button', { name: 'Open your private balance with Solana' }),
    ).toBeNull();
    fireEvent.click((await kinds()).getByRole('button', { name: /^Solana/ }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Open your private balance with Solana' }),
    );
    expect(session.ownWithSolana).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('An EVM wallet beside a Solana one', () => {
  it('is picked from the EVM wallets alone, and only pays', async () => {
    announce(wallet('Phantom', 'PhantomSolana'), wallet('Solflare', 'SolflareSolana'));
    Object.assign(session, { connected: true, solanaOwns: true, walletName: 'Solflare' });
    const update = await open({ beside: true });
    expect(screen.getByRole('heading', { name: 'Connect an EVM wallet' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Solflare/ })).toBeNull();
    pick(/Phantom/);
    expect(session.connect).toHaveBeenCalledWith(phantom, 'Phantom', { beside: true });
    Object.assign(session, { walletProvider: phantom });
    update();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
