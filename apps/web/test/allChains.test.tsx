import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as PoolChains from '../src/lib/poolChains';

const owner = '0x00000000000000000000000000000000000000aa';
const state = vi.hoisted(() => ({ sealed: false, signs: 0, opened: [] as string[] }));

vi.mock('../src/lib/poolChains', async (importOriginal) => {
  const real = await importOriginal<typeof PoolChains>();
  const fake = (id: 'robinhood' | 'base', chainId: number, name: string) => ({
    id,
    chainId,
    name,
    native: 'ETH',
  });
  const chains: Record<string, ReturnType<typeof fake>> = {
    robinhood: fake('robinhood', 4663, 'Robinhood Chain'),
    base: fake('base', 8453, 'Base'),
  };
  return {
    ...real,
    poolChain: (id: string) => chains[id] ?? null,
    poolChainIds: ['robinhood', 'base'],
  };
});

vi.mock('../src/private/keyRootSession', () => ({
  hasKeyRoot: () => state.sealed,
  clearKeyRoot: () => {
    state.sealed = false;
  },
  keepKeyRootFor: () => {},
}));

vi.mock('../src/private/localPool', () => ({
  // Stands in for the engine: the first open with nothing sealed is the one wallet signature.
  openLocalPool: (chain: { id: string }, _p: unknown, account: string) => {
    if (!state.sealed) {
      state.signs++;
      state.sealed = true;
    }
    state.opened.push(chain.id);
    return Promise.resolve({
      chain: chain.id,
      account,
      mainAddress: `moor1${chain.id}`,
      balances: () => ({ ETH: chain.id === 'base' ? 2 : 1 }),
      moves: () => [],
      transfers: () => [],
      sent: () => [],
      received: () => [],
      swaps: () => [],
      hasScanned: () => true,
      isClosed: () => false,
      head: () => Promise.resolve(0),
      sync: () => Promise.resolve(0),
      waitingWithdrawals: () => Promise.resolve([]),
      close: vi.fn(),
    });
  },
}));

vi.mock('../src/lib/lastWallet', () => ({
  lastWalletAccount: () =>
    Promise.resolve({ provider: wallet, wallet, name: 'Test wallet', account: owner }),
  rememberWallet: () => {},
  forgetWallet: () => {},
}));

const wallet = {
  request: ({ method }: { method: string }) =>
    Promise.resolve(
      method === 'eth_chainId' ? '0x1237' : method === 'eth_accounts' ? [owner] : null,
    ),
  on: () => {},
  removeListener: () => {},
};

import { SessionProvider, useSession } from '../src/lib/session';

function Probe() {
  const s = useSession();
  return (
    <div>
      <span data-testid="connected">{String(s.connected)}</span>
      <span data-testid="chains">{Object.keys(s.privateByChain).sort().join(',')}</span>
      <button type="button" onClick={() => void s.openLocal?.()}>
        Open
      </button>
      <button type="button" onClick={s.lock}>
        Lock
      </button>
    </div>
  );
}

beforeEach(() => {
  Object.assign(state, { sealed: false, signs: 0, opened: [] });
  (window as unknown as { ethereum: unknown }).ethereum = wallet;
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('offline'))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as unknown as { ethereum?: unknown }).ethereum;
});

describe('one signature, every chain', () => {
  it('opens the private balance of every chain with a pool after one signature', async () => {
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('connected').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(screen.getByTestId('chains').textContent).toBe('base,robinhood'));
    expect(state.signs).toBe(1);
    expect(state.opened.sort()).toEqual(['base', 'robinhood']);
  });

  it('drops every chain on lock', async () => {
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('connected').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(screen.getByTestId('chains').textContent).toBe('base,robinhood'));
    act(() => screen.getByRole('button', { name: 'Lock' }).click());
    expect(screen.getByTestId('chains').textContent).toBe('');
    expect(state.sealed).toBe(false);
  });
});
