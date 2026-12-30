import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Onchain from '../src/lib/onchain';
import type * as PoolChains from '../src/lib/poolChains';

const owner = '0x00000000000000000000000000000000000000aa';
const state = vi.hoisted(() => ({
  sealed: false,
  signs: 0,
  opened: [] as string[],
  // Holds the engine back until released, as a wallet prompt the user has not answered does.
  hold: null as Promise<void> | null,
  // Runs as soon as a pool has opened, before React has rendered it.
  onOpened: null as (() => void) | null,
  // The engine's report that a node answered, which it also sends for every read after the opening.
  answered: [] as (() => void)[],
  // Whether the public balance can be read, and which pools were read before their balance was asked for.
  balances: false,
  readAhead: [] as string[],
  doubt: new Map<string, () => void>(),
  // Fails the opening once it is let go on.
  fails: false,
}));

vi.mock('../src/lib/onchain', async (importOriginal) => {
  const real = await importOriginal<typeof Onchain>();
  return {
    ...real,
    readBalances: () =>
      state.balances ? Promise.resolve({ ETH: 1 }) : Promise.reject(new Error()),
  };
});

vi.mock('../src/private/poolHistory', () => ({
  readHistoryAhead: ({ id }: { id: string }, rpc: string) => {
    state.readAhead.push(`${id} ${rpc}`);
  },
}));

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
  keyRootTimeLeft: () => 0,
  onKeyRootForgotten: () => () => {},
}));

vi.mock('../src/private/localPool', () => ({
  // Stands in for the engine: the first open with nothing sealed is the one wallet signature.
  openLocalPool: async (
    chain: { id: string },
    _p: unknown,
    account: string,
    _relayers: unknown,
    _rpc: unknown,
    _router: unknown,
    {
      mayAsk,
      onStep,
      onDoubt,
      onDeposits,
    }: {
      mayAsk: boolean;
      onStep: (step: 'reading') => void;
      onDoubt: () => void;
      onDeposits: (deposits: unknown) => void;
    },
  ) => {
    state.answered.push(() => onStep('reading'));
    onStep('reading');
    const deposits = { of: chain.id };
    onDeposits(deposits);
    if (state.hold) await state.hold;
    if (state.fails) throw new Error('no room to keep it');
    if (!state.sealed) {
      if (!mayAsk) throw new Error('asked the wallet without a press');
      state.signs++;
      state.sealed = true;
    }
    state.opened.push(chain.id);
    state.doubt.set(chain.id, onDoubt);
    return {
      chain: chain.id,
      account,
      deposits,
      mainAddress: `moor1${chain.id}`,
      balances: () => ({ ETH: chain.id === 'base' ? 2 : 1 }),
      moves: () => [],
      transfers: () => [],
      sent: () => [],
      received: () => [],
      swaps: () => [],
      hasScanned: () => true,
      isClosed: () => false,
      head: () => {
        state.onOpened?.();
        return Promise.resolve(0);
      },
      sync: () => Promise.resolve(0),
      watch: () => Promise.resolve(false),
      waitingWithdrawals: () => Promise.resolve([]),
      close: vi.fn(),
    };
  },
}));

vi.mock('../src/lib/lastWallet', () => ({
  hasLastWallet: () => true,
  lastWalletAccount: () =>
    Promise.resolve({ provider: wallet, wallet, name: 'Test wallet', account: owner }),
  rememberWallet: () => {},
  forgetWallet: () => {},
}));

const wallet = {
  request: ({ method }: { method: string }) =>
    Promise.resolve(
      method === 'eth_chainId'
        ? '0x1237'
        : method === 'eth_accounts' || method === 'eth_requestAccounts'
          ? [owner]
          : null,
    ),
  on: () => {},
  removeListener: () => {},
};

import { busyWith } from '../src/lib/busy';
import { SessionProvider, useSession } from '../src/lib/session';

let openAgain: (() => Promise<void>) | undefined;

function Probe() {
  const s = useSession();
  useEffect(() => {
    openAgain = s.openLocal;
  });
  return (
    <div>
      <span data-testid="connected">{String(s.connected)}</span>
      <span data-testid="returning">{String(s.returning)}</span>
      <span data-testid="opening">{String(s.opening)}</span>
      <span data-testid="deposits">{(s.deposits as { of?: string } | null)?.of ?? 'none'}</span>
      <span data-testid="coming">{String(s.privateComing)}</span>
      <span data-testid="reopening">{String(!!s.reopening)}</span>
      <span data-testid="chains">{Object.keys(s.privateByChain).sort().join(',')}</span>
      <button type="button" onClick={() => void s.openLocal?.()}>
        Open
      </button>
      <button type="button" onClick={s.lock}>
        Lock
      </button>
      <button type="button" onClick={s.disconnect}>
        Disconnect
      </button>
      <button type="button" onClick={() => s.connect(wallet, 'Test wallet')}>
        Connect
      </button>
    </div>
  );
}

beforeEach(() => {
  Object.assign(state, {
    sealed: false,
    signs: 0,
    opened: [],
    hold: null,
    onOpened: null,
    answered: [],
    balances: false,
    readAhead: [],
    doubt: new Map(),
    fails: false,
  });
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

describe('the pool of the chain on screen', () => {
  const visit = async () => {
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('connected').textContent).toBe('true'));
  };
  const aMoment = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

  it('is read while its owner has yet to sign, after the public balance', async () => {
    await visit();
    await aMoment();
    expect(state.readAhead).toEqual([]);

    state.balances = true;
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(state.readAhead).toHaveLength(1));
    expect(state.readAhead[0]).toMatch(/^robinhood https:/);
    expect(state.signs).toBe(0);
  });

  describe('while it is being read', () => {
    const deposits = () => screen.getByTestId('deposits').textContent;
    const reading = async () => {
      state.sealed = true;
      let open = () => {};
      state.hold = new Promise<void>((resolve) => (open = resolve));
      await visit();
      await waitFor(() => expect(deposits()).toBe('robinhood'));
      return () => act(() => Promise.resolve(open()));
    };

    it('takes deposits before there is a balance, and after', async () => {
      const open = await reading();
      expect(screen.getByTestId('chains').textContent).toBe('');
      await open();
      await waitFor(() => expect(screen.getByTestId('chains').textContent).not.toBe(''));
      expect(deposits()).toBe('robinhood');
    });

    it('takes none once it is locked', async () => {
      await reading();
      fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
      expect(deposits()).toBe('none');
    });

    it('takes none when it could not be opened', async () => {
      const open = await reading();
      state.fails = true;
      await open();
      await waitFor(() => expect(deposits()).toBe('none'));
    });
  });

  describe('when figures are in doubt', () => {
    const chains = () => screen.getByTestId('chains').textContent;
    /** Both are open, and what opens from here on waits for the returned call. */
    const bothOpen = async () => {
      state.sealed = true;
      await visit();
      await waitFor(() => expect(chains()).toBe('base,robinhood'));
      state.opened = [];
      let open = () => {};
      state.hold = new Promise<void>((resolve) => (open = resolve));
      return () => act(() => Promise.resolve(open()));
    };

    it.each([
      ['on screen', 'robinhood', 'base'],
      ['out of sight', 'base', 'robinhood'],
    ])('closes the one %s, and opens it again without a signature', async (_, doubted, other) => {
      const open = await bothOpen();
      act(() => state.doubt.get(doubted)!());
      expect(chains()).toBe(other);
      expect(screen.getByTestId('reopening').textContent).toBe(String(doubted === 'robinhood'));
      await open();
      await waitFor(() => expect(chains()).toBe('base,robinhood'));
      expect(state.opened).toEqual([doubted]);
      expect(state.signs).toBe(0);
    });

    it('closes a second one while the first is still on its way back', async () => {
      const open = await bothOpen();
      const before = state.answered.length;
      act(() => state.doubt.get('robinhood')!());
      await waitFor(() => expect(state.answered.length).toBeGreaterThan(before));
      expect(chains()).toBe('base');
      act(() => state.doubt.get('base')!());
      expect(chains()).toBe('');
      await open();
      await waitFor(() => expect(chains()).toBe('base,robinhood'));
    });

    it.each(['robinhood', 'base'])('keeps totals waiting until %s is back', async (doubted) => {
      const open = await bothOpen();
      const waits = () => screen.getByTestId('coming').textContent;
      await waitFor(() => expect(waits()).toBe('false'));
      act(() => state.doubt.get(doubted)!());
      expect(waits()).toBe('true');
      await open();
      await waitFor(() => expect(waits()).toBe('false'));
    });

    it.each(['robinhood', 'base'])(
      'gives up on %s when it cannot open unasked',
      async (doubted) => {
        const open = await bothOpen();
        await open();
        state.sealed = false;
        act(() => state.doubt.get(doubted)!());
        await waitFor(() => expect(screen.getByTestId('coming').textContent).toBe('false'));
        expect(chains()).toBe(doubted === 'base' ? 'robinhood' : 'base');
        expect(state.signs).toBe(0);
      },
    );

    it('does so again and again', async () => {
      const open = await bothOpen();
      await open();
      for (let time = 1; time <= 3; time++) {
        act(() => state.doubt.get('robinhood')!());
        await waitFor(() => expect(state.opened).toHaveLength(time));
        await waitFor(() => expect(chains()).toBe('base,robinhood'));
      }
    });

    it('takes no notice of a pool that is closed already', async () => {
      const open = await bothOpen();
      const first = state.doubt.get('robinhood')!;
      act(() => first());
      await open();
      await waitFor(() => expect(chains()).toBe('base,robinhood'));
      act(() => first());
      expect(chains()).toBe('base,robinhood');
    });

    it('lets a transaction that is under way end first', async () => {
      await bothOpen();
      let end = () => {};
      void busyWith(new Promise<void>((resolve) => (end = resolve)));
      act(() => state.doubt.get('robinhood')!());
      expect(chains()).toBe('base,robinhood');
      await act(() => Promise.resolve(end()));
      await waitFor(() => expect(chains()).toBe('base'));
    });
  });

  it('is left to the scan when the balance opens by itself', async () => {
    state.balances = true;
    state.sealed = true;
    await visit();
    await waitFor(() => expect(screen.getByTestId('chains').textContent).toBe('base,robinhood'));
    await aMoment();
    expect(state.readAhead).toEqual([]);
  });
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

  it('asks for the signature after a lock, however often the open balance was read again', async () => {
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('connected').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(screen.getByTestId('chains').textContent).toBe('base,robinhood'));
    act(() => state.answered.forEach((answer) => answer()));
    expect(screen.getByTestId('opening').textContent).toBe('null');
    act(() => screen.getByRole('button', { name: 'Lock' }).click());
    act(() => state.answered.forEach((answer) => answer()));
    expect(screen.getByTestId('opening').textContent).toBe('null');
  });

  it('stops saying it opens the moment the app locks', async () => {
    let release = () => {};
    state.hold = new Promise((resolve) => (release = resolve));
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('connected').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(screen.getByTestId('opening').textContent).toBe('reading'));
    act(() => screen.getByRole('button', { name: 'Lock' }).click());
    expect(screen.getByTestId('opening').textContent).toBe('null');
    await act(() => {
      release();
      return Promise.resolve();
    });
    expect(screen.getByTestId('opening').textContent).toBe('null');
  });

  it('opens again without a signature when the same wallet comes back', async () => {
    const visit = () =>
      render(
        <SessionProvider>
          <Probe />
        </SessionProvider>,
      );
    const page = visit();
    await waitFor(() => expect(screen.getByTestId('connected').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(screen.getByTestId('chains').textContent).toBe('base,robinhood'));

    act(() => screen.getByRole('button', { name: 'Disconnect' }).click());
    expect(screen.getByTestId('connected').textContent).toBe('false');
    expect(screen.getByTestId('chains').textContent).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(screen.getByTestId('chains').textContent).toBe('base,robinhood'));

    page.unmount();
    visit();
    await waitFor(() => expect(screen.getByTestId('chains').textContent).toBe('base,robinhood'));
    expect(state.signs).toBe(1);
  });

  it('says private money is still coming until every chain is open on a reload', async () => {
    const read = (id: string) => screen.getByTestId(id).textContent;
    let release = () => {};
    state.sealed = true;
    state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    expect(read('returning')).toBe('true');
    await waitFor(() => expect(read('connected')).toBe('true'));
    expect(read('returning')).toBe('false');
    expect(read('coming')).toBe('true');
    release();
    await waitFor(() => expect(read('coming')).toBe('false'));
    expect(read('chains')).toBe('base,robinhood');
    expect(state.signs).toBe(0);
  });

  it('does not bring up the wallet by itself after a lock', async () => {
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('connected').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(screen.getByTestId('chains').textContent).toBe('base,robinhood'));
    act(() => screen.getByRole('button', { name: 'Lock' }).click());
    act(() => screen.getByRole('button', { name: 'Disconnect' }).click());
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(screen.getByTestId('connected').textContent).toBe('true'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.getByTestId('chains').textContent).toBe('');
    expect(state.signs).toBe(1);
  });

  it('does not open a chain twice when asked again before the first open is on screen', async () => {
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('connected').textContent).toBe('true'));
    state.onOpened = () => {
      state.onOpened = null;
      // Past the first open's own cleanup, still ahead of the render that shows it.
      void (async () => {
        for (let i = 0; i < 10; i++) await Promise.resolve();
        await openAgain?.();
      })();
    };
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(screen.getByTestId('chains').textContent).toBe('base,robinhood'));
    expect([...state.opened].sort()).toEqual(['base', 'robinhood']);
  });

  it('keeps nothing when the app locks while the wallet is still being asked', async () => {
    let release = () => {};
    state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('connected').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    // Let the open reach the engine before the lock.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    act(() => screen.getByRole('button', { name: 'Lock' }).click());
    release();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(state.signs).toBe(1);
    expect(state.sealed).toBe(false);
    expect(screen.getByTestId('chains').textContent).toBe('');
  });
});
