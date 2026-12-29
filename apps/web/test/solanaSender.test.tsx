import { fireEvent, render, screen } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Session from '../src/lib/session';

const now = vi.hoisted(() => ({ payer: '', relay: 'self' }));
const pool = vi.hoisted(() => ({
  canSwap: true,
  spendable: () => 0,
  dropAhead: () => undefined,
  loadProver: () => Promise.resolve(),
  waitingWithdrawals: () => Promise.resolve([]),
}));
vi.mock('../src/dev/solanaTestWallet', () => ({ solanaTestWallet: { features: {} } }));
vi.mock('../src/lib/pool', async (original) => ({
  ...(await original<object>()),
  usePoolLive: () => true,
}));
vi.mock('../src/lib/session', async (original) => {
  const session = await original<typeof Session>();
  return {
    ...session,
    useSession: () => {
      const value = session.useSession();
      return {
        ...value,
        chain: 'solana',
        localPool: pool,
        payer: now.payer,
        payerShort: now.payer.slice(0, 6),
        settings: { ...value.settings, relay: now.relay },
      };
    },
  };
});

import { SessionProvider } from '../src/lib/session';
import * as lib from '../src/lib/solanaWallet';
import { PrivateSend } from '../src/swap/PrivatePanel';
import { PrivateSwap } from '../src/swap/PrivateSwap';
import { PrivateWithdraw } from '../src/swap/PrivateWithdraw';
import { announce, wallet } from './solanaWallets';

const open = (form: ReactElement) =>
  render(
    <LazyMotion features={domAnimation}>
      <SessionProvider>{form}</SessionProvider>
    </LazyMotion>,
  );
const connect = () => screen.queryByRole('button', { name: 'Connect a Solana wallet' });

beforeEach(() => {
  now.payer = '';
  now.relay = 'self';
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('offline'))),
  );
  lib.lookForWallets();
  announce(wallet('Phantom', 'FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR'));
});
afterEach(() => vi.unstubAllGlobals());

describe.each([
  ['withdrawal', <PrivateWithdraw key="w" />],
  ['send', <PrivateSend key="s" />],
  ['swap', <PrivateSwap key="p" />],
])('A %s on Solana without a relayer', (_name, form) => {
  it('asks for the wallet that has to send it', async () => {
    open(form);
    fireEvent.click(connect()!);
    expect(await screen.findByRole('dialog', { name: 'Connect a Solana wallet' })).toBeVisible();
  });

  it('goes on as usual with a wallet, or with a relayer', () => {
    now.payer = 'FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR';
    const { unmount } = open(form);
    expect(connect()).toBeNull();
    unmount();
    now.payer = '';
    now.relay = 'network';
    open(form);
    expect(connect()).toBeNull();
  });
});
