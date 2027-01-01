import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import type * as Market from '../src/lib/market';
import type * as Onchain from '../src/lib/onchain';
import type * as PoolChains from '../src/lib/poolChains';
import type * as SessionModule from '../src/lib/session';
import type { Owner } from '../src/private/walletRoot';
import { announce, listenedTo, settle, wallet as solanaWalletOf } from './solanaWallets';

const EVM_A = '0x00000000000000000000000000000000000000aa';
const EVM_B = '0x00000000000000000000000000000000000000bb';

type Told = { onSeen: (balances: Record<string, number>) => void; onDoubt: () => void };

const seen = vi.hoisted(() => ({
  /** Whose balance each engine was opened for, and the wallet it would have pay. */
  opened: [] as {
    chain: string;
    owner: Owner;
    payer?: (() => { address: string } | null) | undefined;
  }[],
  closed: [] as string[],
  told: new Map<string, Told>(),
  /** Chains whose opening waits for this. */
  hold: new Map<string, Promise<void>>(),
  lookedUp: [] as string[],
  read: [] as string[],
  sealed: new Set<string>(),
}));

vi.mock('../src/dev/solanaTestWallet', () => ({
  solanaTestWallet: { features: {} },
  solanaOnlyTestWallet: { features: {} },
}));
vi.mock('../src/lib/solanaChain', () => ({
  SOLANA_MAINNET: 101,
  SOLANA_CHAIN: { chainId: 104, rpcs: [], tokens: [] },
}));
vi.mock('../src/lib/market', async (importOriginal) => ({
  ...(await importOriginal<typeof Market>()),
  poolLive: () => true,
}));
vi.mock('../src/lib/onchain', async (importOriginal) => ({
  ...(await importOriginal<typeof Onchain>()),
  readBalances: (chain: string, _native: string, who: string) => {
    seen.read.push(`${chain} ${who}`);
    return Promise.resolve({ ETH: 1 });
  },
  rpcFor: () => Promise.resolve('https://node'),
}));
vi.mock('../src/private/poolHistory', () => ({ readHistoryAhead: () => {} }));
vi.mock('../src/lib/registry', () => ({
  localRelayers: () => [],
  registryRelayers: () => [],
  readRelayRouter: () => Promise.resolve(null),
}));
vi.mock('../src/lib/poolChains', async (importOriginal) => {
  const real = await importOriginal<typeof PoolChains>();
  return {
    ...real,
    SOLANA_IN_USE: true,
    poolChain: (id: string) =>
      id === 'robinhood' ? { id, chainId: 4663, name: 'Robinhood Chain', native: 'ETH' } : null,
    poolChainIds: ['robinhood'],
  };
});
vi.mock('../src/private/keyRootSession', () => ({
  hasKeyRoot: (_chain: number, account: string) => seen.sealed.has(account),
  clearKeyRoot: (account: string) => void seen.sealed.delete(account),
  keepKeyRootFor: () => {},
  keyRootTimeLeft: () => 0,
  onKeyRootForgotten: () => () => {},
}));

const engine = async (
  chain: string,
  owner: Owner,
  told: Told,
  payer?: () => { address: string } | null,
) => {
  seen.opened.push({ chain, owner, payer });
  seen.told.set(chain, told);
  seen.sealed.add(owner.address);
  await seen.hold.get(chain);
  return {
    chain,
    account: owner.address,
    deposits: { chain },
    mainAddress: `moor1${owner.address}`,
    balances: () => ({ ETH: 1 }),
    moves: () => [],
    transfers: () => [],
    sent: () => [],
    received: () => [],
    swaps: () => [],
    hasScanned: () => true,
    isSettling: () => false,
    isCounted: () => true,
    scannedTo: () => 100,
    readingOlder: () => false,
    paidNames: () => Promise.resolve([]),
    isClosed: () => false,
    head: () => Promise.resolve(0),
    sync: () => Promise.resolve(0),
    watch: () => Promise.resolve(false),
    waitingWithdrawals: () => Promise.resolve([]),
    unpaidSwaps: () => Promise.resolve([]),
    close: () => void seen.closed.push(owner.address),
  };
};
vi.mock('../src/private/localPool', () => ({
  openLocalPool: (
    chain: { id: string },
    owner: Owner,
    _relayers: unknown,
    _rpc: unknown,
    _router: unknown,
    { payer, ...told }: Told & { payer: () => { address: string } | null },
  ) => engine(chain.id, owner, told, payer),
}));
vi.mock('../src/private/solanaPool', () => ({
  openSolanaPool: (_chain: unknown, owner: Owner, told: Told) => engine('solana', owner, told),
}));
vi.mock('../src/private/lastSeen', () => ({
  heldHere: (chain: { id: string }, owner: string) =>
    Promise.resolve(void seen.lookedUp.push(`${chain.id} ${owner}`)),
}));

function evmWallet(first: string) {
  let account = first;
  const waiting: (() => void)[] = [];
  let open = false;
  let tell: ((accounts: string[]) => void) | undefined;
  return {
    request: ({ method }: { method: string }) =>
      new Promise((done) => {
        const answer = () =>
          done(method === 'eth_chainId' ? '0x1237' : method.startsWith('eth_') ? [account] : null);
        if (open && method === 'eth_requestAccounts') waiting.push(answer);
        else answer();
      }),
    /** Its window stays open until `approve`. */
    leaveOpen: () => void (open = true),
    approve: () => waiting.splice(0).forEach((answer) => answer()),
    on: (event: string, listener: (...args: unknown[]) => void) => {
      if (event === 'accountsChanged') tell = listener;
    },
    removeListener: () => {},
    switchTo: (next: string) => {
      account = next;
      tell?.([next]);
    },
  };
}

type Session = ReturnType<typeof SessionModule.useSession>;
let session: Session;

async function visit() {
  vi.resetModules();
  const { SessionProvider, useSession } = await import('../src/lib/session');
  function Probe() {
    session = useSession();
    return (
      <button type="button" onClick={() => void session.openLocal?.()}>
        Open
      </button>
    );
  }
  return render(
    <SessionProvider>
      <Probe />
    </SessionProvider>,
  );
}
/** Connects a Solana wallet as the one the private balance belongs to, as the dialog does. */
async function own(name: string) {
  const { connectSolana, solanaSideOf } = await import('../src/lib/solanaWallet');
  await act(async () => {
    await connectSolana(solanaSideOf(name)!);
    session.ownWithSolana();
  });
}
const open = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  await waitFor(() => expect(session.unlocked).toBe(true));
};
const aMoment = () => act(settle);

beforeEach(() => {
  localStorage.clear();
  Object.assign(seen, { opened: [], closed: [], read: [], sealed: new Set() });
  Object.assign(seen, { told: new Map(), hold: new Map(), lookedUp: [] });
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('offline'))),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('a private balance that belongs to a Solana wallet', () => {
  it('is connected and opened with no EVM wallet at all', async () => {
    await visit();
    announce(solanaWalletOf('Solflare', 'SolflareSolana'));
    await own('Solflare');
    expect(session).toMatchObject({
      connected: true,
      walletName: 'Solflare',
      walletAddress: 'SolflareSolana',
      evmAddress: '',
      walletProvider: null,
      chain: 'solana',
      payer: 'SolflareSolana',
    });
    await open();
    await waitFor(() => expect(seen.opened).toHaveLength(2));
    expect(seen.opened.map((o) => o.owner)).toMatchObject([
      { kind: 'solana', address: 'SolflareSolana', signsAlike: false },
      { kind: 'solana', address: 'SolflareSolana', signsAlike: false },
    ]);
    expect(seen.opened.find((o) => o.chain === 'robinhood')!.payer!()).toBeNull();
    expect(seen.read.filter((r) => !r.startsWith('solana'))).toEqual([]);
  });

  it('has nothing on the networks its wallet cannot be on, rather than an unknown amount', async () => {
    await visit();
    expect(session.publicByChain).toEqual({});
    announce(solanaWalletOf('Solflare', 'SolflareSolana'));
    await own('Solflare');
    expect(session.publicByChain.base).toMatchObject({ ETH: 0, USDC: 0 });
    const evm = evmWallet(EVM_A);
    act(() => session.connect(evm, 'Rabby', { beside: true }));
    await waitFor(() => expect(session.evmAddress).toBe(EVM_A));
    expect(session.publicByChain.base).toBeUndefined();
  });

  it('is the one a reload brings back, also when an EVM wallet answers first', async () => {
    const solflare = solanaWalletOf('Solflare', 'SolflareSolana');
    const { unmount } = await visit();
    announce(solflare);
    await own('Solflare');
    await open();
    const evm = evmWallet(EVM_A);
    act(() => session.connect(evm, 'Rabby', { beside: true }));
    await waitFor(() => expect(session.evmAddress).toBe(EVM_A));
    unmount();

    seen.opened = [];
    seen.sealed.add(EVM_A);
    (window as unknown as { ethereum: unknown }).ethereum = { ...evm, isRabby: true };
    await visit();
    await act(() => new Promise((done) => setTimeout(done, 800)));
    expect(session).toMatchObject({ connected: false, returning: true, evmAddress: '' });
    expect(seen.opened).toEqual([]);
    announce(solflare);
    await waitFor(() => expect(session.unlocked).toBe(true));
    expect(session).toMatchObject({ walletAddress: 'SolflareSolana', evmAddress: EVM_A });
    expect(seen.opened.every((o) => o.owner.address === 'SolflareSolana')).toBe(true);
    delete (window as unknown as { ethereum?: unknown }).ethereum;
  });

  it('stays open while the EVM wallet beside it comes, changes account and is what pays there', async () => {
    await visit();
    announce(solanaWalletOf('Solflare', 'SolflareSolana'));
    await own('Solflare');
    await open();
    await waitFor(() => expect(seen.opened).toHaveLength(2));
    const pays = seen.opened.find((o) => o.chain === 'robinhood')!.payer!;
    const evm = evmWallet(EVM_A);
    act(() => session.connect(evm, 'MetaMask', { beside: true }));
    await waitFor(() => expect(pays()?.address).toBe(EVM_A));
    act(() => evm.switchTo(EVM_B));
    await waitFor(() => expect(pays()?.address).toBe(EVM_B));
    expect(session).toMatchObject({
      unlocked: true,
      walletName: 'Solflare',
      walletAddress: 'SolflareSolana',
      evmAddress: EVM_B,
    });
    expect(seen.closed).toEqual([]);
  });

  it('closes when the wallet switches to another account, and opens for that one', async () => {
    const solflare = solanaWalletOf('Solflare', 'SolflareSolana');
    const changes = listenedTo(solflare);
    await visit();
    announce(solflare);
    await own('Solflare');
    await open();
    act(() => changes.tell([{ address: 'AnotherSolana', features: [] }]));
    await waitFor(() => expect(seen.closed).toContain('SolflareSolana'));
    expect(session).toMatchObject({ unlocked: false, walletAddress: 'AnotherSolana' });
    expect(session.privateByChain).toEqual({});
    expect(session.allActivity).toEqual([]);
    await open();
    expect(seen.opened.at(-1)!.owner.address).toBe('AnotherSolana');
  });

  it('locks for good: nothing opens it again without a signature', async () => {
    await visit();
    announce(solanaWalletOf('Solflare', 'SolflareSolana'));
    await own('Solflare');
    await open();
    const before = seen.opened.length;
    act(() => session.lock());
    await aMoment();
    expect(session.unlocked).toBe(false);
    expect(seen.sealed.size).toBe(0);
    expect(seen.opened).toHaveLength(before);
  });

  it('gives way to an EVM wallet picked in its place', async () => {
    await visit();
    announce(solanaWalletOf('Solflare', 'SolflareSolana'));
    await own('Solflare');
    await open();
    act(() => session.connect(evmWallet(EVM_A), 'MetaMask'));
    await waitFor(() => expect(session.walletAddress).toBe(EVM_A));
    expect(session).toMatchObject({ unlocked: false, walletName: 'MetaMask' });
    expect(seen.closed).toContain('SolflareSolana');
  });

  it('keeps its place when an EVM request from before it is approved late', async () => {
    await visit();
    const metaMask = evmWallet(EVM_A);
    metaMask.leaveOpen();
    act(() => session.connect(metaMask, 'MetaMask'));
    announce(solanaWalletOf('Solflare', 'SolflareSolana'));
    await own('Solflare');
    await open();
    await waitFor(() => expect(session.balanceStatus).toBe('live'));
    await act(async () => {
      metaMask.approve();
      await settle();
    });
    await waitFor(() => expect(session.evmAddress).toBe(EVM_A));
    expect(session).toMatchObject({
      walletAddress: 'SolflareSolana',
      solanaOwns: true,
      unlocked: true,
      balanceStatus: 'live',
    });
    expect(seen.closed).toEqual([]);
  });

  it('shows what it was last while it opens, and only what it is from then on', async () => {
    let go = () => {};
    seen.hold.set('solana', new Promise((done) => (go = done)));
    await visit();
    announce(solanaWalletOf('Solflare', 'SolflareSolana'));
    await own('Solflare');
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(seen.told.has('solana')).toBe(true));
    act(() => seen.told.get('solana')!.onSeen({ SOL: 7 }));
    expect(session.seenByChain?.solana).toMatchObject({ SOL: 7 });
    // Nothing to spend, and not taken for the balance itself.
    expect(session).toMatchObject({ unlocked: false, localPool: null, deposits: null });
    expect(session.privateByChain.solana).toBeUndefined();
    await act(async () => {
      go();
      await settle();
    });
    await waitFor(() => expect(session.unlocked).toBe(true));
    expect(session.seenByChain?.solana).toBeUndefined();
    expect(session.deposits).toEqual({ chain: 'solana' });
    // The other chains' figures of before are looked up for this account too.
    expect(seen.lookedUp).toEqual(['robinhood SolflareSolana']);
  });

  it('is taken down while its figures are in doubt, and opens again without a signature', async () => {
    await visit();
    announce(solanaWalletOf('Solflare', 'SolflareSolana'));
    await own('Solflare');
    await open();
    await waitFor(() => expect(seen.opened).toHaveLength(2));
    let go = () => {};
    seen.hold.set('solana', new Promise((done) => (go = done)));
    act(() => seen.told.get('solana')!.onDoubt());
    expect(session).toMatchObject({ unlocked: false, localPool: null, privateComing: true });
    expect(session.privateByChain.solana).toBeUndefined();
    await waitFor(() => expect(seen.opened).toHaveLength(3));
    expect(seen.opened.at(-1)).toMatchObject({ chain: 'solana' });
    // The balances of the other chains are not in doubt.
    expect(Object.keys(session.privateByChain)).toEqual(['robinhood']);
    await act(async () => {
      go();
      await settle();
    });
    await waitFor(() => expect(session.unlocked).toBe(true));
    expect(session.privateComing).toBe(false);
  });

  it('is forgotten on disconnect', async () => {
    const { unmount } = await visit();
    const solflare = solanaWalletOf('Solflare', 'SolflareSolana');
    announce(solflare);
    await own('Solflare');
    act(() => session.disconnect());
    expect(session.connected).toBe(false);
    unmount();
    await visit();
    announce(solflare);
    await aMoment();
    expect(session).toMatchObject({ connected: false, returning: false });
  });
});
