import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as SolanaWallet from '../src/lib/solanaWallet';
import { announce, settle, wallet } from './solanaWallets';

const session = { walletName: '' };
vi.mock('../src/dev/solanaTestWallet', () => ({
  solanaTestWallet: { features: {} },
  solanaOnlyTestWallet: { features: {} },
}));
vi.mock('../src/lib/session', () => ({ useSession: () => session }));

let lib: typeof SolanaWallet;

async function open(onConnected?: () => void) {
  const { useConnectSolana } = await import('../src/components/ConnectSolana');
  function Page() {
    const solana = useConnectSolana({ onConnected });
    return (
      <>
        <button type="button" onClick={solana.open}>
          Open
        </button>
        {solana.dialog}
      </>
    );
  }
  render(
    <LazyMotion features={domAnimation}>
      <Page />
    </LazyMotion>,
  );
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const list = async () =>
  within(await screen.findByRole('list', { name: 'Solana wallets in this browser' }));

beforeEach(async () => {
  localStorage.clear();
  session.walletName = '';
  vi.resetModules();
  lib = await import('../src/lib/solanaWallet');
  lib.lookForWallets();
});

describe('Connecting a Solana wallet', () => {
  it('lists the wallets, the one already in use on the other networks first', async () => {
    const onConnected = vi.fn();
    announce(wallet('Solflare', 'SolflareSolana'), wallet('Phantom', 'PhantomSolana'));
    session.walletName = 'Phantom';
    await open(onConnected);
    press('Open');
    const [first, second] = (await list()).getAllByRole('button');
    expect(first).toHaveTextContent('Phantom');
    expect(second).toHaveTextContent('Solflare');
    fireEvent.click(first!);
    await waitFor(() => expect(onConnected).toHaveBeenCalledOnce());
    expect(lib.solanaWallet()?.address).toBe('PhantomSolana');
  });

  it('marks the one connected now', async () => {
    announce(
      wallet('Solflare', 'SolflareSolana'),
      wallet('Phantom', 'PhantomSolana', { allowed: true }),
    );
    lib.followWallet('Phantom');
    await settle();
    await open();
    press('Open');
    expect((await list()).getByRole('button', { current: true })).toHaveTextContent('Phantom');
  });

  it('offers the others, or another try, after a wallet refused', async () => {
    const phantom = wallet('Phantom', 'PhantomSolana', { refuses: true });
    announce(phantom, wallet('Solflare', 'SolflareSolana'));
    await open();
    press('Open');
    fireEvent.click((await list()).getByRole('button', { name: /Phantom/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Phantom did not share an account.');
    press('Try again');
    await waitFor(() => expect(phantom.connect).toHaveBeenCalledTimes(2));
    await screen.findByRole('alert');
    press('Other wallets');
    fireEvent.click((await list()).getByRole('button', { name: /Solflare/ }));
    await waitFor(() => expect(lib.solanaWallet()?.address).toBe('SolflareSolana'));
  });

  it('leaves the page alone when an older request is answered late', async () => {
    const onConnected = vi.fn();
    let answer = () => {};
    const slow = wallet('Phantom', 'PhantomSolana');
    slow.connect.mockImplementation(
      () =>
        new Promise((done) => {
          answer = () => done({ accounts: [{ address: 'PhantomSolana', features: [] }] });
        }),
    );
    announce(slow, wallet('Solflare', 'SolflareSolana'));
    await open(onConnected);
    press('Open');
    fireEvent.click((await list()).getByRole('button', { name: /Phantom/ }));
    const waiting = within(await screen.findByRole('dialog', { name: 'Connect to Phantom' }));
    fireEvent.click(waiting.getByRole('button', { name: 'Close' }));
    press('Open');
    fireEvent.click((await list()).getByRole('button', { name: /Solflare/ }));
    await waitFor(() => expect(onConnected).toHaveBeenCalledOnce());
    answer();
    await settle();
    expect(onConnected).toHaveBeenCalledOnce();
    expect(lib.solanaWallet()?.address).toBe('SolflareSolana');
  });
});
