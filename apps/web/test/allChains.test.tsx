import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { getAddress } from 'viem';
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
  // The engine's way to say what was held when the chain was last read.
  seen: new Map<string, (balances: Record<string, number>) => void>(),
  step: new Map<string, (step: string) => void>(),
  // What each pool has, and whether the older part of it is still being read.
  received: [] as { id: string; amount: number; token: string; block: number; older?: boolean }[],
  readsOlder: false,
  waits: 0,
  silent: 0,
  // How often no node says where the chain is, and whether the scan stopped short of it.
  headMisses: 0,
  isShort: false,
  waiting: [] as { id: string }[],
  held: Object.create(null) as Record<string, Record<string, number>>,
  lookedUp: [] as string[],
  slowHeld: null as Promise<void> | null,
  // How the wallet writes the account when it is connected by hand.
  writesAs: '',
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
    { address: account }: { address: string },
    _relayers: unknown,
    _rpc: unknown,
    _router: unknown,
    {
      mayAsk,
      onStep,
      onDoubt,
      onDeposits,
      onSeen,
    }: {
      mayAsk: boolean;
      onStep: (step: string) => void;
      onDoubt: () => void;
      onSeen: (balances: Record<string, number>) => void;
      onDeposits: (deposits: unknown) => void;
    },
  ) => {
    state.answered.push(() => onStep('reading'));
    onStep('reading');
    state.seen.set(chain.id, onSeen);
    state.step.set(chain.id, onStep);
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
      received: () => (chain.id === 'robinhood' ? [...state.received] : []),
      swaps: () => [],
      hasScanned: () => !state.isShort,
      isSettling: () => false,
      isCounted: () => true,
      scannedTo: () => 100,
      readingOlder: () => chain.id === 'robinhood' && state.readsOlder,
      isClosed: () => false,
      head: () => {
        state.onOpened?.();
        if (state.headMisses-- > 0) return Promise.reject(new Error('No node answered.'));
        return Promise.resolve(0);
      },
      sync: () => {
        state.isShort = false;
        return Promise.resolve(0);
      },
      watch: () => Promise.resolve(false),
      waitingWithdrawals: () => {
        if (chain.id === 'robinhood') state.waits++;
        if (chain.id === 'robinhood' && state.silent-- > 0)
          return Promise.reject(new Error('No node answered.'));
        return Promise.resolve(chain.id === 'robinhood' ? [...state.waiting] : []);
      },
      close: vi.fn(),
    };
  },
}));

vi.mock('../src/private/lastSeen', () => ({
  heldHere: async (chain: { id: string }) => {
    state.lookedUp.push(chain.id);
    if (state.slowHeld) await state.slowHeld;
    return state.held[chain.id];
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
          ? [state.writesAs]
          : null,
    ),
  on: () => {},
  removeListener: () => {},
};

import { busyWith } from '../src/lib/busy';
import { SessionProvider, useSession, useSessionStatus, useToasts } from '../src/lib/session';

let openAgain: (() => Promise<void>) | undefined;

function Probe() {
  const s = useSession();
  const { newMoney: news } = useSessionStatus();
  useEffect(() => {
    openAgain = s.openLocal;
  });
  return (
    <div>
      <span data-testid="connected">{String(s.connected)}</span>
      <span data-testid="account">{s.walletAddress}</span>
      <span data-testid="returning">{String(s.returning)}</span>
      <span data-testid="opening">{String(s.opening)}</span>
      <span data-testid="deposits">{(s.deposits as { of?: string } | null)?.of ?? 'none'}</span>
      <span data-testid="coming">{String(s.privateComing)}</span>
      <span data-testid="on-its-way">{[...(s.comingChains ?? [])].sort().join(',')}</span>
      <button type="button" onClick={() => s.setSettings({ rpc: 'https://node.example' })}>
        Own node
      </button>
      <span data-testid="seen">
        {JSON.stringify(s.seenByChain, (_, v: unknown) => v || undefined)}
      </span>
      <span data-testid="spendable">{String(s.unlocked || !!s.localPool)}</span>
      <span data-testid="older">{s.readingOlder?.join(',')}</span>
      <span data-testid="kinds">{s.allActivity.map((a) => a.kind).join(',')}</span>
      <span data-testid="news">{String(news)}</span>
      <button type="button" onClick={() => void s.syncLocal()}>
        Sync
      </button>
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

function Toasts() {
  return (
    <span data-testid="toasts">
      {useToasts()
        .toasts.map((t) => t.text)
        .join(',')}
    </span>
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
    seen: new Map(),
    step: new Map(),
    received: [],
    readsOlder: false,
    waits: 0,
    silent: 0,
    headMisses: 0,
    isShort: false,
    waiting: [],
    held: {},
    lookedUp: [],
    slowHeld: null,
    writesAs: owner,
  });
  localStorage.clear();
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

  it('stays open when another wallet writes the same account in other letters', async () => {
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('connected').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(screen.getByTestId('chains').textContent).toBe('base,robinhood'));
    state.opened = [];

    const checksummed = getAddress(owner);
    expect(checksummed).not.toBe(owner);
    state.writesAs = checksummed;
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(screen.getByTestId('account').textContent).toBe(checksummed));
    expect(screen.getByTestId('chains').textContent).toBe('base,robinhood');
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(state.opened).toEqual([]);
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

describe('which private balances are on their way', () => {
  const text = (id: string) => screen.getByTestId(id).textContent;
  const visit = async () => {
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(text('connected')).toBe('true'));
  };
  const held = () => {
    let open = () => {};
    state.hold = new Promise<void>((resolve) => (open = resolve));
    return () => act(() => Promise.resolve(open()));
  };

  it('is told from the start of a visit until each is in', async () => {
    state.sealed = true;
    const openFirst = held();
    await visit();
    await waitFor(() => expect(text('on-its-way')).toBe('base,robinhood'));
    let openSecond = () => Promise.resolve();
    state.onOpened = () => {
      state.onOpened = null;
      openSecond = held();
    };
    await openFirst();
    await waitFor(() => expect(text('on-its-way')).toBe('base'));
    expect(text('chains')).toBe('robinhood');
    await openSecond();
    await waitFor(() => expect(text('on-its-way')).toBe(''));
    expect(text('chains')).toBe('base,robinhood');
  });

  it('counts none before the wallet has signed, and none after a lock or a failure', async () => {
    const open = held();
    await visit();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(state.seen.has('robinhood')).toBe(true));
    expect(text('on-its-way')).toBe('');
    await open();
    await waitFor(() => expect(text('chains')).toBe('base,robinhood'));
    expect(text('on-its-way')).toBe('');
    cleanup();

    state.seen.clear();
    held();
    await visit();
    await waitFor(() => expect(text('on-its-way')).toBe('base,robinhood'));
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    expect(text('on-its-way')).toBe('');
    cleanup();

    state.sealed = true;
    const fail = held();
    await visit();
    await waitFor(() => expect(text('on-its-way')).toBe('base,robinhood'));
    state.fails = true;
    await fail();
    await waitFor(() => expect(text('on-its-way')).toBe(''));
  });

  it('goes on over another node that is set while the second one is opening', async () => {
    state.sealed = true;
    let openOld = () => Promise.resolve();
    state.onOpened = () => {
      state.onOpened = null;
      openOld = held();
    };
    await visit();
    await waitFor(() => expect(text('chains')).toBe('robinhood'));
    state.seen.clear();
    state.hold = null;
    fireEvent.click(screen.getByRole('button', { name: 'Own node' }));
    await waitFor(() => expect(text('chains')).toBe('base,robinhood'));
    expect(text('on-its-way')).toBe('');
    await openOld();
    expect(text('chains')).toBe('base,robinhood');
  });
});

describe('what was held when a chain was last read', () => {
  const text = (id: string) => screen.getByTestId(id).textContent;
  const seen = () => text('seen');
  /** Opens by itself, and waits on both chains until the returned call. */
  const opening = async () => {
    state.sealed = true;
    let open = () => {};
    state.hold = new Promise<void>((resolve) => (open = resolve));
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(state.seen.has('robinhood')).toBe(true));
    return () => act(() => Promise.resolve(open()));
  };
  const tell = (chain: string, ETH: number) => act(() => state.seen.get(chain)!({ ETH }));

  it('is there while the chain is read, apart from the balance, and gone once that is in', async () => {
    const open = await opening();
    expect(seen()).toBe('{}');
    tell('robinhood', 3);
    expect(seen()).toBe('{"robinhood":{"ETH":3}}');
    expect(text('chains')).toBe('');
    tell('robinhood', 4);
    expect(seen()).toBe('{"robinhood":{"ETH":4}}');
    // Something to look at: no form can spend before the chain was read to its end.
    expect(text('spendable')).toBe('false');
    await open();
    await waitFor(() => expect(text('chains')).toBe('base,robinhood'));
    expect(text('spendable')).toBe('true');
    expect(seen()).toBe('{}');
    // It can come in late, from the server.
    tell('robinhood', 3);
    expect(seen()).toBe('{}');
  });

  it('is there for the other chains before the first one is in', async () => {
    state.held = { base: { ETH: 7 }, robinhood: { ETH: 9 } };
    const open = await opening();
    await waitFor(() => expect(seen()).toBe('{"base":{"ETH":7}}'));
    // Not opened for that, and the chain on screen tells its own.
    expect(state.seen.has('base')).toBe(false);
    expect(state.lookedUp).toEqual(['base']);
    await open();
    await waitFor(() => expect(text('chains')).toBe('base,robinhood'));
    expect(seen()).toBe('{}');
  });

  it('does not stay for the other chains when the first one cannot be opened', async () => {
    state.held = { base: { ETH: 7 } };
    const open = await opening();
    await waitFor(() => expect(seen()).toBe('{"base":{"ETH":7}}'));
    state.fails = true;
    await open();
    await waitFor(() => expect(seen()).toBe('{}'));
  });

  it('does not stay for the other chains when nothing opens them any more', async () => {
    state.held = { base: { ETH: 7 } };
    const open = await opening();
    await waitFor(() => expect(seen()).toBe('{"base":{"ETH":7}}'));
    // The time without use ran out meanwhile, or another tab locked: the first one is in, and no root is kept.
    state.onOpened = () => (state.sealed = false);
    await open();
    await waitFor(() => expect(text('chains')).toBe('robinhood'));
    await waitFor(() => expect(seen()).toBe('{}'));
    expect(text('on-its-way')).toBe('');
  });

  it('does not come late for another chain, over its balance or after a lock', async () => {
    state.held = { base: { ETH: 7 } };
    let tellHeld = () => {};
    state.slowHeld = new Promise<void>((resolve) => (tellHeld = resolve));
    const open = await opening();
    await open();
    await waitFor(() => expect(text('chains')).toBe('base,robinhood'));
    await act(() => Promise.resolve(tellHeld()));
    expect(seen()).toBe('{}');
    cleanup();
    state.slowHeld = new Promise<void>((resolve) => (tellHeld = resolve));
    state.seen.clear();
    await opening();
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    await act(() => Promise.resolve(tellHeld()));
    expect(seen()).toBe('{}');
  });

  it('goes with a lock, and does not come after one', async () => {
    await opening();
    tell('robinhood', 3);
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    expect(seen()).toBe('{}');
    tell('robinhood', 3);
    expect(seen()).toBe('{}');
  });

  it('goes when two nodes tell different things, and stays away until they agree', async () => {
    const open = await opening();
    tell('robinhood', 3);
    act(() => state.step.get('robinhood')!('checking'));
    expect(seen()).toBe('{}');
    tell('robinhood', 3);
    expect(seen()).toBe('{}');
    await open();
    await waitFor(() => expect(text('chains')).toBe('base,robinhood'));
  });

  it('goes when the balance cannot be opened', async () => {
    const open = await opening();
    tell('robinhood', 3);
    state.fails = true;
    await open();
    await waitFor(() => expect(seen()).toBe('{}'));
  });

  it('is not shown for a balance that was closed in doubt', async () => {
    const open = await opening();
    await open();
    await waitFor(() => expect(text('chains')).toBe('base,robinhood'));
    let again = () => {};
    state.hold = new Promise<void>((resolve) => (again = resolve));
    state.seen.clear();
    act(() => state.doubt.get('robinhood')!());
    await waitFor(() => expect(state.seen.has('robinhood')).toBe(true));
    tell('robinhood', 3);
    expect(seen()).toBe('{}');
    await act(() => Promise.resolve(again()));
    await waitFor(() => expect(text('chains')).toBe('base,robinhood'));
  });
});

describe('an account whose older payments are still being looked for', () => {
  const text = (id: string) => screen.getByTestId(id).textContent;
  const payment = (at: number, older = false) => ({
    ...{ id: `recv-${at}`, amount: 1, token: 'ETH', block: at, older },
  });
  const sync = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Sync' }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  };
  const visit = async () => {
    state.sealed = true;
    render(
      <SessionProvider>
        <Probe />
        <Toasts />
      </SessionProvider>,
    );
    await waitFor(() => expect(text('chains')).toBe('base,robinhood'));
  };

  it('says so until they are in, and they are no news then', async () => {
    state.readsOlder = true;
    await visit();
    expect(text('older')).toBe('robinhood');
    await sync();
    expect(text('older')).toBe('robinhood');
    const before = state.waits;

    state.readsOlder = false;
    state.received = [payment(40, true), payment(50, true)];
    await sync();
    expect(text('older')).toBe('');
    expect(text('kinds')).toBe('Receive,Receive');
    expect(text('toasts')).toBe('');
    expect(text('news')).toBe('false');
    // One of them can have left a withdrawal on its way.
    expect(state.waits).toBe(before + 1);
    await sync();
    expect(state.waits).toBe(before + 1);
  });

  it('hears once of a withdrawal that waits, and of another that turns up', async () => {
    const said = () => (text('toasts') ?? '').split('hasn’t reached its wallet').length - 1;
    state.readsOlder = true;
    state.waiting = [{ id: 'one' }];
    await visit();
    await waitFor(() => expect(said()).toBe(1));
    state.readsOlder = false;
    await sync();
    expect(said()).toBe(1);
    cleanup();

    state.readsOlder = true;
    await visit();
    await waitFor(() => expect(said()).toBe(1));
    state.readsOlder = false;
    state.waiting = [{ id: 'one' }, { id: 'two' }];
    await sync();
    expect(said()).toBe(2);
  });

  it('hears of a withdrawal that waits when no node answered at first', async () => {
    state.silent = 1;
    state.waiting = [{ id: 'one' }];
    await visit();
    await waitFor(() => expect(text('toasts')).toContain('hasn’t reached its wallet'), {
      timeout: 4_000,
    });
  });

  it('reads on to the present when no node said at first where that is', async () => {
    Object.assign(state, { headMisses: 2, isShort: true });
    await visit();
    await waitFor(() => expect(state.isShort).toBe(false), { timeout: 4_000 });
  });

  it('hears of what comes in meanwhile', async () => {
    state.readsOlder = true;
    await visit();
    state.received = [payment(110)];
    await sync();
    expect(text('toasts')).toContain('received');
    expect(text('news')).toBe('true');
  });
});
