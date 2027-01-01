import { fireEvent, render, screen } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Session from '../src/lib/session';

const now = vi.hoisted(() => ({ chain: 'solana', payer: '', relay: 'self' }));
const pool = vi.hoisted(() => ({
  canSwap: true,
  spendable: () => 0,
  dropAhead: () => undefined,
  loadProver: () => Promise.resolve(),
  waitingWithdrawals: () => Promise.resolve([]),
  unfinishedSwap: () => Promise.resolve(null),
}));
vi.mock('../src/dev/solanaTestWallet', () => ({
  solanaTestWallet: { features: {} },
  solanaOnlyTestWallet: { features: {} },
}));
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
        chain: now.chain,
        connected: true,
        solanaOwns: true,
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
import { PrivateDeposit } from '../src/swap/PrivateDeposit';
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
  now.chain = 'solana';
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

const FORMS = [
  ['withdrawal', <PrivateWithdraw key="w" />],
  ['send', <PrivateSend key="s" />],
  ['swap', <PrivateSwap key="p" />],
] as const;

describe.each(FORMS)(
  'A %s on an EVM network, for a balance that belongs to a Solana wallet',
  (_name, form) => {
    beforeEach(() => {
      now.chain = 'base';
    });

    it('asks for an EVM wallet when no relayer sends it', async () => {
      open(form);
      fireEvent.click(screen.getByRole('button', { name: 'Connect an EVM wallet' }));
      expect(await screen.findByRole('dialog', { name: 'Connect an EVM wallet' })).toBeVisible();
    });

    it('needs none with a relayer', () => {
      now.relay = 'network';
      open(form);
      expect(screen.queryByRole('button', { name: 'Connect an EVM wallet' })).toBeNull();
    });
  },
);

describe('A deposit', () => {
  it.each([
    ['solana', 'Connect a Solana wallet'],
    ['base', 'Connect an EVM wallet'],
  ])('on %s asks for the wallet that pays it', async (chain, name) => {
    now.chain = chain;
    now.relay = 'network';
    open(<PrivateDeposit />);
    fireEvent.click(screen.getByRole('button', { name }));
    expect(await screen.findByRole('dialog', { name })).toBeVisible();
  });
});

describe('A withdrawal to my wallet', () => {
  it('goes to the wallet that is connected by then', () => {
    now.relay = 'network';
    now.payer = 'FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR';
    const page = () => (
      <LazyMotion features={domAnimation}>
        <SessionProvider>
          <PrivateWithdraw />
        </SessionProvider>
      </LazyMotion>
    );
    const { rerender } = render(page());
    fireEvent.click(screen.getByRole('button', { name: 'My wallet' }));
    expect(screen.getByLabelText('To wallet')).toHaveValue(now.payer);
    now.payer = 'EbURwgNnEFsdy5CBWpuDKD4jmZAAJBT9YiuCKh1sbqhs';
    rerender(page());
    expect(screen.getByLabelText('To wallet')).toHaveValue(now.payer);
  });
});

describe.each(FORMS)('A %s on Solana without a relayer', (_name, form) => {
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
