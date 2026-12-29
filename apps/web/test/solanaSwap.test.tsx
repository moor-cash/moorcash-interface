import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/dev/solanaTestWallet', () => ({
  solanaTestWallet: { features: {} },
  solanaOnlyTestWallet: { features: {} },
}));
vi.mock('../src/lib/pool', async (original) => ({
  ...(await original<object>()),
  usePoolLive: () => true,
}));

import { SOL } from '../src/lib/bridge';
import { SessionProvider } from '../src/lib/session';
import * as lib from '../src/lib/solanaWallet';
import { SolanaSwap } from '../src/swap/SolanaSwap';
import { announce, wallet } from './solanaWallets';

const MINE = 'FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR';
const FRIEND = 'EbURwgNnEFsdy5CBWpuDKD4jmZAAJBT9YiuCKh1sbqhs';

const open = () =>
  render(
    <LazyMotion features={domAnimation}>
      <SessionProvider>
        <SolanaSwap
          token={SOL}
          onSolana={{ value: SOL, lookUp: vi.fn(), onPick: vi.fn() }}
          onLeave={vi.fn()}
          refresh={() => Promise.resolve()}
        />
      </SessionProvider>
    </LazyMotion>,
  );
const field = () => screen.getByRole('textbox', { name: 'To wallet' });

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('offline'))),
  );
  lib.lookForWallets();
  announce(wallet('Phantom', MINE));
});
afterEach(() => {
  act(() => lib.disconnectSolana());
  vi.unstubAllGlobals();
});

describe('Where a swap to Solana arrives', () => {
  it('asks for a Solana wallet first, and then goes there', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Connect a Solana wallet' }));
    fireEvent.click(await screen.findByRole('button', { name: /Phantom/ }));
    await waitFor(() => expect(field()).toHaveValue(MINE));
    expect(await screen.findByRole('button', { name: 'Enter an amount' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'My wallet' })).toBeDisabled();
  });

  it('takes any other address without connecting anything', async () => {
    open();
    fireEvent.change(field(), { target: { value: FRIEND } });
    expect(await screen.findByRole('button', { name: 'Enter an amount' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'My wallet' })).toBeNull();
  });

  it('keeps a typed address when a wallet is connected, one press away from the own one', async () => {
    open();
    fireEvent.change(field(), { target: { value: FRIEND } });
    await act(() => lib.connectSolana(lib.solanaSideOf('Phantom')!));
    expect(field()).toHaveValue(FRIEND);
    fireEvent.click(screen.getByRole('button', { name: 'My wallet' }));
    expect(field()).toHaveValue(MINE);
  });
});
