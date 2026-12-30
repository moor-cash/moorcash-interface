import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Pool from '../src/lib/pool';

const session = {
  connected: true,
  unlocked: false,
  openLocal: vi.fn<() => Promise<void>>(),
  walletProvider: null,
  walletName: 'MetaMask',
  walletAddress: '0xA1',
  allActivity: [],
  chain: 'local',
  opening: null as 'reading' | 'silent' | 'checking' | null,
  deposits: null as object | null,
  seenByChain: {} as Record<string, Record<string, number>>,
};

vi.mock('../src/lib/session', () => ({
  useSession: () => session,
  useMask: () => (text: string) => text,
}));
vi.mock('../src/lib/pool', async (importOriginal) => {
  const real = await importOriginal<typeof Pool>();
  return { ...real, usePoolLive: () => true };
});

const { SignProvider } = await import('../src/components/SignDialog');
const { HistoryPanel } = await import('../src/components/Panels');
const { OpenTab, useOpenSign } = await import('../src/swap/connect');

function Locked() {
  const openSign = useOpenSign();
  return (
    <button type="button" onClick={openSign}>
      Sign to read your activity
    </button>
  );
}

function renderWith(children = <Locked />, openTab: (tab: string) => void = () => undefined) {
  const onConnect = vi.fn();
  const page = () => (
    <LazyMotion features={domAnimation}>
      <OpenTab.Provider value={openTab}>
        <SignProvider onConnect={onConnect}>{children}</SignProvider>
      </OpenTab.Provider>
    </LazyMotion>
  );
  const { rerender } = render(page());
  return { onConnect, update: () => rerender(page()) };
}

/** A wallet request the test answers by hand. */
function walletRequest() {
  let answer!: { resolve: () => void; reject: (e: unknown) => void };
  session.openLocal.mockImplementationOnce(
    () => new Promise<void>((resolve, reject) => (answer = { resolve, reject })),
  );
  return () => answer;
}

/** Answers the wallet inside act and lets the dialog's handlers run before the test looks. */
const settle = (answer: () => void) =>
  act(async () => {
    answer();
    await Promise.resolve();
  });

const press = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Sign to read your activity' }));

beforeEach(() => {
  session.connected = true;
  session.walletAddress = '0xA1';
  session.unlocked = false;
  session.opening = null;
  session.deposits = null;
  session.seenByChain = {};
  session.openLocal.mockReset();
});

describe('sign dialog', () => {
  it('says what was held last once that is known, and nothing of it before', async () => {
    const answer = walletRequest();
    session.opening = 'reading';
    renderWith();
    press();
    const dialog = await screen.findByRole('dialog');
    expect(dialog).not.toHaveTextContent('Last private balance');
    session.seenByChain = { base: { ETH: 3 }, local: { ETH: 0.5 } };
    cleanup();
    const second = walletRequest();
    renderWith();
    press();
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'Last private balance: 0.5 ETH. Updating…',
    );
    expect(screen.getByRole('dialog')).toHaveTextContent('Reading your private balance');
    await settle(() => second().resolve());
    void answer;
  });

  it('asks the wallet in a dialog over the page and closes itself once the balance is open', async () => {
    const answer = walletRequest();
    renderWith();
    press();
    const dialog = screen.getByRole('dialog', { name: 'Open your private balance' });
    expect(dialog).toHaveTextContent('Confirm in your wallet');
    expect(session.openLocal).toHaveBeenCalledTimes(1);
    // The page under it stays: the button that opened it is still there.
    expect(screen.getByRole('button', { name: 'Sign to read your activity' })).toBeInTheDocument();
    await settle(() => answer().resolve());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says it waits for the network, not the wallet, once signed and nothing answers', () => {
    walletRequest();
    session.opening = 'silent';
    renderWith();
    press();
    const dialog = screen.getByRole('dialog', { name: 'Open your private balance' });
    expect(dialog).toHaveTextContent('Waiting for the network');
    expect(dialog).not.toHaveTextContent('Confirm in your wallet');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('asks the new wallet when another one is connected while the first still waits', async () => {
    walletRequest();
    const { update } = renderWith();
    press();
    session.walletAddress = '0xB2';
    update();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    walletRequest();
    press();
    expect(session.openLocal).toHaveBeenCalledTimes(2);
  });

  it('says it is checking while two nodes tell different things', () => {
    walletRequest();
    session.opening = 'checking';
    renderWith();
    press();
    expect(screen.getByRole('dialog', { name: 'Open your private balance' })).toHaveTextContent(
      'Checking your private balance',
    );
  });

  describe('with a long history to read', () => {
    const OFFER = { name: 'Deposit while it opens' };
    afterEach(() => void vi.useRealTimers());
    const opening = (deposits: object | null) => {
      vi.useFakeTimers();
      walletRequest();
      Object.assign(session, { opening: 'reading', deposits });
      const openTab = vi.fn();
      renderWith(<Locked />, openTab);
      press();
      return openTab;
    };
    const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

    it('lets the user deposit meanwhile, but not before it is plain that it takes long', async () => {
      const openTab = opening({});
      wait(1_500);
      expect(screen.queryByRole('button', OFFER)).toBeNull();
      wait(2_000);
      fireEvent.click(screen.getByRole('button', OFFER));
      expect(openTab).toHaveBeenCalledWith('deposit');
      vi.useRealTimers();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('offers nothing it cannot do yet', () => {
      opening(null);
      wait(10_000);
      expect(screen.queryByRole('button', OFFER)).toBeNull();
    });
  });

  it('shows one line and Try again when the signature is rejected', async () => {
    const answer = walletRequest();
    renderWith();
    press();
    await settle(() => answer().reject({ code: 4001, message: 'User rejected the request.' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You rejected the signature. Nothing was opened.',
    );
    walletRequest();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(session.openLocal).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('Confirm in your wallet')).toBeInTheDocument();
  });

  it('keeps the first line of a longer error', async () => {
    const answer = walletRequest();
    renderWith();
    press();
    await settle(() => answer().reject(new Error('Your wallet signed differently.\nDetails: …')));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^Your wallet signed differently\.$/,
    );
  });

  it('closes on Escape and the close button, and waits on the open request when reopened', async () => {
    const answer = walletRequest();
    renderWith();
    press();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    press();
    expect(session.openLocal).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Signed after the dialog closed: nothing reopens.
    await settle(() => answer().resolve());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leads to the wallet list while no wallet is connected', () => {
    session.connected = false;
    const { onConnect } = renderWith();
    press();
    expect(onConnect).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(session.openLocal).not.toHaveBeenCalled();
  });

  it('opens from the locked history panel without leaving it', () => {
    walletRequest();
    renderWith(<HistoryPanel onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign to read it' }));
    expect(screen.getByRole('dialog', { name: 'Open your private balance' })).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'History' })).toBeInTheDocument();
    expect(session.openLocal).toHaveBeenCalledTimes(1);
  });
});
