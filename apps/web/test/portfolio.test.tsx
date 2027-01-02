import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CHAINS,
  chainOf,
  setPrices,
  TOKENS,
  ZERO_BALANCES,
  type Activity,
  type ChainId,
} from '../src/lib/market';
import type * as Market from '../src/lib/market';
import { recordSnapshot, type Move, type Snapshot } from '../src/lib/portfolioHistory';
import { clearDayCharts } from '../src/lib/dayCharts';
import { clearPriceHistory } from '../src/lib/priceHistory';
import { PRICE_IDS } from '../src/lib/prices';
import { addCustomToken, removeCustomToken } from '../src/lib/tokens';
import { tokenTone } from '../src/lib/tokenTone';

const session = {
  connected: true,
  returning: false,
  unlocked: false,
  reopening: false,
  privateComing: false,
  publicByChain: {} as Record<string, typeof ZERO_BALANCES>,
  privateByChain: {} as Record<string, typeof ZERO_BALANCES>,
  seenByChain: {} as Record<string, typeof ZERO_BALANCES>,
  comingChains: [] as ChainId[],
  readingOlder: [] as string[],
  privateMoves: {} as Record<string, Move[] | null>,
  loadAllChains: vi.fn(),
  allLoading: false,
  silentChains: [] as ChainId[],
  settings: { hideBalances: false },
  walletAddress: '0x00000000000000000000000000000000000000a1',
  walletShort: '0x0000…00a1',
  evmAddress: '0x00000000000000000000000000000000000000a1',
  solanaOwns: false,
  allActivity: [] as Activity[],
  chain: 'robinhood' as ChainId,
  moorAddress: '',
  openPools: [] as object[],
  notify: vi.fn(),
};

vi.mock('../src/lib/session', () => ({
  useSession: () => session,
  useMask: () => (text: string) => (session.settings.hideBalances ? '••••' : text),
}));

const solana = vi.hoisted(() => ({ isOpen: false, address: '' }));
const name: {
  on: boolean;
  now: { state: string; name?: string };
  /** The addresses a name was looked up for, with their chains. */
  asked?: [string, string | null][];
  list: { status: string; open?: boolean };
} = vi.hoisted(() => ({
  on: false,
  now: { state: 'none' },
  list: { status: 'ready', open: true },
}));
// Test builds have no pool on any chain, and a username belongs to a pool's address.
vi.mock('../src/lib/market', async (importOriginal) => {
  const market = await importOriginal<typeof Market>();
  return {
    ...market,
    poolLive: () => name.on,
    countedChains: () => [...market.CHAINS, ...(solana.isOpen ? [market.chainOf('solana')] : [])],
  };
});
vi.mock('../src/lib/solanaWallet', () => ({
  useSolanaWallet: () => (solana.address ? { name: 'Solflare', address: solana.address } : null),
}));
vi.mock('../src/lib/usernames', () => ({
  useAddressName: (chain: string, address: string | null) => {
    (name.asked ??= []).push([chain, address]);
    return name.now;
  },
  useNames: () => name.list,
  usernamesOn: () => name.on,
}));

const { Portfolio } = await import('../src/swap/Portfolio');

function renderPage() {
  const props = {
    onOpenPrivate: vi.fn(),
    onConnect: vi.fn(),
    onTab: vi.fn(),
    onUsername: vi.fn(),
  };
  render(<Portfolio {...props} />);
  return props;
}

beforeEach(() => {
  setPrices({ ETH: 2000, USDC: 1 });
  Object.assign(solana, { isOpen: false, address: '' });
  name.on = false;
  session.connected = true;
  session.returning = false;
  session.unlocked = false;
  session.reopening = false;
  session.privateComing = false;
  session.walletAddress = '0x00000000000000000000000000000000000000a1';
  session.evmAddress = session.walletAddress;
  session.solanaOwns = false;
  session.allLoading = false;
  session.silentChains = [];
  session.publicByChain = {};
  session.privateByChain = {};
  session.seenByChain = {};
  session.comingChains = [];
  session.readingOlder = [];
  session.privateMoves = {};
  session.settings.hideBalances = false;
  session.allActivity = [];
  localStorage.clear();
  sessionStorage.clear();
  clearPriceHistory();
  clearDayCharts();
  // Past prices are unavailable unless a test serves them, so the chart falls back to recorded points.
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('offline'))),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a wallet beside the one that owns the balance', () => {
  it('is read as soon as it is connected', () => {
    const page = () => <Portfolio {...props} />;
    const props = {
      onOpenPrivate: vi.fn(),
      onConnect: vi.fn(),
      onTab: vi.fn(),
      onUsername: vi.fn(),
    };
    session.loadAllChains.mockClear();
    const { rerender } = render(page());
    expect(session.loadAllChains).toHaveBeenCalledOnce();
    session.evmAddress = '0x00000000000000000000000000000000000000b2';
    rerender(page());
    expect(session.loadAllChains).toHaveBeenCalledTimes(2);
    session.evmAddress = session.walletAddress;
  });
});

describe('what the page remembers', () => {
  it('is kept apart for each pair of wallets, so connecting a second one never reads as a gain', () => {
    session.publicByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
    session.publicByChain.base = { ...ZERO_BALANCES, ETH: 1 };
    const { unmount } = render(
      <Portfolio
        onOpenPrivate={vi.fn()}
        onConnect={vi.fn()}
        onTab={vi.fn()}
        onUsername={vi.fn()}
      />,
    );
    unmount();
    const saved = () => Object.keys(localStorage).filter((k) => k.startsWith('moor:pv:'));
    const alone = saved();
    expect(alone).toHaveLength(1);
    session.solanaOwns = true;
    session.evmAddress = '0x00000000000000000000000000000000000000b2';
    renderPage();
    expect(saved()).toHaveLength(2);
    expect(saved().filter((k) => !alone.includes(k))[0]).toContain(session.evmAddress);
    Object.assign(session, { solanaOwns: false, evmAddress: session.walletAddress });
  });
});

describe('networks that do not answer', () => {
  it('names the ones still missing and shows the figures of the rest', () => {
    session.publicByChain = { base: { ...ZERO_BALANCES, ETH: 1 } };
    session.silentChains = ['ethereum', 'bnb'];
    renderPage();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Still waiting for Ethereum and BNB Chain. Their figures may be missing until they answer.',
    );
    expect(screen.getByRole('table')).not.toHaveAttribute('aria-busy', 'true');
  });

  it('keeps loading, and points at the connection, while none has answered', () => {
    session.silentChains = CHAINS.map((c) => c.id);
    renderPage();
    expect(screen.getByRole('status')).toHaveTextContent('Check your connection, VPN or proxy.');
    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true');
  });

  it('keeps loading while the only network with a wallet has not answered', () => {
    session.publicByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
    Object.assign(session, { solanaOwns: true, evmAddress: '' });
    Object.assign(solana, { isOpen: true, address: 'So1' });
    session.silentChains = ['solana'];
    renderPage();
    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true');
    Object.assign(session, { solanaOwns: false, evmAddress: session.walletAddress });
  });

  it('waits for none where the only wallet is on Solana and Moor is not there yet', () => {
    session.publicByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
    Object.assign(session, { solanaOwns: true, evmAddress: '' });
    solana.address = 'So1';
    renderPage();
    expect(screen.getByRole('table')).not.toHaveAttribute('aria-busy', 'true');
    // The wallet can hold plenty there, so the page never calls it empty.
    expect(screen.getAllByText('Tokens on Solana don’t show here yet')).toHaveLength(2);
    expect(screen.queryByText('No tokens in this wallet yet')).toBeNull();
    Object.assign(session, { solanaOwns: false, evmAddress: session.walletAddress });
  });

  it('says nothing when all of them answered', () => {
    session.publicByChain = { base: { ...ZERO_BALANCES, ETH: 1 } };
    renderPage();
    expect(screen.queryByText(/Still waiting|No network/)).toBeNull();
  });
});

describe('portfolio dashboard', () => {
  it('shows skeleton rows while balances load', () => {
    session.allLoading = true;
    renderPage();
    const table = screen.getByRole('table');
    expect(table).toHaveAttribute('aria-busy', 'true');
    expect(within(table).getAllByRole('row')).toHaveLength(4);
  });

  it('shows the network filter and the three views', () => {
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'Portfolio' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Network: All networks' })).toBeInTheDocument();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Overview', 'Tokens', 'Activity']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
  });

  describe('the wallet at the top', () => {
    const who = () => document.querySelector('.pfd__who')!;
    const MOOR = 'moorrh1qqqqqqqqqqqqqqqqqqqqqqqqqq9x4k';
    const ON_BASE = 'moor1zzzzzzzzzzzzzzzzzzzzzzzzzzzzz7dv3';
    const open = (chain: ChainId, mainAddress: string, checked = true) => ({
      chain,
      mainAddress,
      keysChecked: () => checked,
      confirmKeys: vi.fn(() => {
        checked = true;
        return Promise.resolve();
      }),
    });
    beforeEach(() => {
      name.now = { state: 'none' };
      name.asked = [];
      Object.assign(session, { unlocked: true, openPools: [open('robinhood', MOOR)] });
    });
    afterEach(() => {
      Object.assign(session, { unlocked: false, reopening: false, openPools: [] });
    });

    it('is the Moor wallet, whichever public wallets are connected', () => {
      renderPage();
      expect(who()).toHaveTextContent(/^moorrh1…9x4k$/);
      expect(who().querySelector('.pfd__addr')).toHaveAttribute(
        'title',
        `Moor address on Robinhood Chain: ${MOOR}`,
      );
      expect(document.body.innerHTML).not.toMatch(/0x0000/);
    });

    it('has the username above the address', () => {
      name.now = { state: 'named', name: 'linh.tran' };
      renderPage();
      expect([...who().children].map((e) => e.textContent)).toEqual(['@linh.tran', 'moorrh1…9x4k']);
    });

    it('is the one on another network while the network on screen has none open', () => {
      Object.assign(session, { unlocked: false, openPools: [open('base', ON_BASE)] });
      renderPage();
      expect(who()).toHaveTextContent(/^moor1zz…7dv3$/);
      expect(who().querySelector('.pfd__addr')).toHaveAttribute(
        'title',
        `Moor address on Base: ${ON_BASE}`,
      );
      // Its username is the one of the address shown.
      expect(name.asked!.at(-1)).toEqual(['base', ON_BASE]);

      cleanup();
      Object.assign(session, {
        unlocked: true,
        openPools: [open('base', ON_BASE), open('robinhood', MOOR)],
      });
      renderPage();
      expect(who()).toHaveTextContent(/^moorrh1…9x4k$/);
    });

    it('is one signature away before the balance is open', () => {
      Object.assign(session, { unlocked: false, openPools: [] });
      const { onOpenPrivate } = renderPage();
      expect(who()).not.toHaveTextContent('Moor wallet');
      fireEvent.click(within(who() as HTMLElement).getByRole('button', { name: 'Sign to open' }));
      expect(onOpenPrivate).toHaveBeenCalledOnce();
    });

    it('stands there short as soon as the balance is open, and whole only once the wallet can rebuild its keys', () => {
      session.openPools = [open('robinhood', MOOR, false)];
      renderPage();
      expect(who()).toHaveTextContent(/^moorrh1…9x4k$/);
      expect(within(who() as HTMLElement).queryByRole('button')).toBeNull();
      expect(document.body.innerHTML).not.toContain(MOOR);
    });

    it('waits for the address while the balance opens by itself', () => {
      Object.assign(session, { unlocked: false, reopening: true, openPools: [] });
      renderPage();
      expect(who().querySelector('.pfd__addr .skel')).toBeInTheDocument();
      expect(who()).toHaveTextContent(/^$/);
    });
  });

  it('offers a username above a wallet without one, and only while one can be set', () => {
    name.on = true;
    name.now = { state: 'none' };
    const { onUsername } = renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Add username' }));
    expect(onUsername).toHaveBeenCalledOnce();
    expect(document.querySelector('.pfd__who')).toHaveTextContent(/^Add usernameSign to open$/);

    cleanup();
    name.now = { state: 'off' };
    renderPage();
    expect(screen.getByRole('button', { name: 'Add or show username' })).toBeVisible();

    const offers = () => screen.queryByRole('button', { name: /username/ });
    cleanup();
    name.now = { state: 'named', name: 'linh.tran' };
    renderPage();
    expect(offers()).toBeNull();

    cleanup();
    name.now = { state: 'none' };
    name.list = { status: 'ready', open: false };
    renderPage();
    expect(offers()).toBeNull();

    cleanup();
    name.list = { status: 'ready', open: true };
    name.on = false;
    renderPage();
    expect(offers()).toBeNull();
  });

  it('lists held tokens by value, with the networks each sits on', () => {
    session.publicByChain = { base: { ...ZERO_BALANCES, ETH: 1, USDC: 500 } };
    renderPage();
    const region = screen.getByRole('region', { name: /^Tokens/ });
    expect(region).toHaveTextContent('2 tokens');
    const group = within(region).getByRole('rowgroup', { name: 'Public tokens' });
    const rows = within(group).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Ethereum');
    expect(rows[0]).toHaveTextContent('$2,000.00');
    expect(rows[0]!.querySelector('.pfd__chainsq')).not.toBeNull();
    expect(rows[1]).toHaveTextContent('USD Coin');
  });

  it('lists a token added by address under its own label, and leaves it out of the total', () => {
    const pons = addCustomToken('robinhood', {
      label: 'PONS·39dB',
      symbol: 'PONS',
      name: 'Pons',
      address: '0x39dBED3a2bd333467115dE45665cC57F813C4571',
      decimals: 18,
    });
    session.unlocked = true;
    for (const c of CHAINS) session.publicByChain[c.id] = { ...ZERO_BALANCES };
    session.publicByChain.robinhood = { ...ZERO_BALANCES, ETH: 1, [pons.label]: 60.5 };
    renderPage();
    const row = screen.getAllByText('PONS·39dB')[0]!.closest('tr')!;
    expect(row).toHaveTextContent('Pons');
    expect(row).toHaveTextContent('60.5');
    expect(screen.getAllByText('$2,000.00').length).toBeGreaterThan(0);
    removeCustomToken('robinhood', pons.address);
  });

  it('shows the held tokens with their allocation on the Tokens tab, and no others', () => {
    session.publicByChain = { base: { ...ZERO_BALANCES, ETH: 1, USDC: 500 } };
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Tokens' }));
    const table = screen.getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Allocation' })).toBeInTheDocument();
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('80%');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search tokens' }), {
      target: { value: 'usd' },
    });
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(screen.queryByText('Tether USD')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search tokens' }), {
      target: { value: 'tether' },
    });
    expect(screen.getByText('No token matches this search.')).toBeInTheDocument();
  });

  it('claims no allocation for a token nobody prices', () => {
    const pons = addCustomToken('robinhood', {
      ...{ label: 'PONS·9dBe', symbol: 'PONS', name: 'Pons', decimals: 18 },
      address: '0x9dBe00000000000000000000000000000000c0De',
    });
    session.publicByChain = { robinhood: { ...ZERO_BALANCES, ETH: 1, [pons.label]: 5 } };
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Tokens' }));
    const row = screen.getAllByText('PONS·9dBe')[0]!.closest('tr')!;
    expect(row.querySelector('.pfd__alloc')).toHaveTextContent(/^—$/);
    removeCustomToken('robinhood', pons.address);
  });

  it('shows no change until two values are recorded', () => {
    session.publicByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
    session.publicByChain.base = { ...ZERO_BALANCES, ETH: 1 };
    renderPage();
    expect(screen.getAllByText('$0.00 (–)').length).toBeGreaterThan(0);
    expect(screen.getByText('today')).toBeInTheDocument();
  });

  it('shows an empty token table and no recent activity', () => {
    session.publicByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
    renderPage();
    const tokens = screen.getByRole('region', { name: /^Tokens/ });
    expect(within(tokens).getByRole('columnheader', { name: 'Token' })).toBeInTheDocument();
    expect(tokens).toHaveTextContent('No data found');
    expect(within(tokens).getByRole('button', { name: 'View all tokens' })).toBeInTheDocument();
    const recent = screen.getByRole('region', { name: 'Recent activity' });
    expect(recent).toHaveTextContent('0 transactions');
    expect(recent).toHaveTextContent('No recent activity');
    fireEvent.click(within(recent).getByRole('button', { name: 'See activity on all networks' }));
    expect(session.loadAllChains).toHaveBeenCalled();
  });

  it('draws the holdings at past prices when the price service answers', async () => {
    const now = Date.now();
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const ids = decodeURIComponent(new URL(url).pathname.replace('/chart/', '')).split(',');
        const coins = Object.fromEntries(
          ids.map((id) => {
            const [from, to] = id === PRICE_IDS.ETH ? [1000, 2000] : [1, 1];
            const prices = [
              { timestamp: Math.floor((now - 86_400_000) / 1000), price: from },
              { timestamp: Math.floor(now / 1000), price: to },
            ];
            return [id, { prices }];
          }),
        );
        return Promise.resolve(new Response(JSON.stringify({ coins })));
      }),
    );
    session.publicByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
    session.publicByChain.base = { ...ZERO_BALANCES, ETH: 1 };
    renderPage();
    // A day ago the same ether was worth half, and nothing was moved in, so the whole rise is gain.
    await waitFor(() => {
      const move = document.querySelector('.pfd__figure .pfd__move');
      expect(move).toHaveAttribute('data-tone', 'up');
      // The chart's first step sits a moment after the first price, so the rise reads a cent or so under $1,000.
      expect(move?.textContent).toMatch(/^\$(999\.9\d|1,000\.00) \((99\.9\d|100\.00)%\)$/);
    });
    // This browser was not here a day ago, so the token's own change comes from the same service.
    fireEvent.click(screen.getByRole('tab', { name: 'Tokens' }));
    await waitFor(() =>
      expect(within(screen.getByRole('table')).getAllByRole('row')[1]).toHaveTextContent('100.00%'),
    );
  });

  it('says what a token cost and what it has earned since, where both are known', () => {
    const book = CHAINS.map((c) => c.id).join('+');
    const t = Date.now() - 3_600_000;
    recordSnapshot(session.walletAddress, book, { t, v: { public: 900 }, p: { ETH: 1800 } });
    session.allActivity = [
      {
        ...{ id: 'r1', chain: 'base', scope: 'public', kind: 'Receive', title: '' },
        ...{ amount: '+1 ETH', status: 'Completed', to: '0xfriend' },
        time: Math.floor((t + 60_000) / 1000),
      },
    ];
    session.publicByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
    session.publicByChain.base = { ...ZERO_BALANCES, ETH: 1, USDC: 5 };
    renderPage();
    fireEvent.click(screen.getByRole('radio', { name: 'Public' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Tokens' }));
    const cells = (row: number) =>
      within(within(screen.getByRole('table')).getAllByRole('row')[row]!)
        .getAllByRole('cell')
        .map((cell) => cell.textContent);
    expect([cells(1)[2], cells(1)[6]]).toEqual(['$1,800.00', '+$200.00']);
    expect([cells(2)[2], cells(2)[6]]).toEqual(['—', '—']);
  });

  it('shows the change from recorded values, without money moved in', () => {
    const book = CHAINS.map((c) => c.id).join('+');
    const t = Date.now() - 3_600_000;
    recordSnapshot(session.walletAddress, book, { t, v: { public: 900 }, p: { ETH: 1800 } });
    session.allActivity = [
      {
        id: 'r1',
        chain: 'base',
        scope: 'public',
        kind: 'Receive',
        title: '',
        amount: '+0.5 ETH',
        status: 'Completed',
        time: Math.floor((t + 60_000) / 1000),
        to: '0xfriend',
      },
    ];
    // Every network read, so the public total is known and gets recorded.
    session.publicByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
    session.publicByChain.base = { ...ZERO_BALANCES, ETH: 1 };
    renderPage();
    const keys = Object.keys(localStorage);
    // The page records under the networks it reads; the fixture above must match that key.
    expect(keys).toHaveLength(1);
    expect(keys[0]).toContain(book);
    const scopes = screen.getByRole('radiogroup', { name: 'Balance to show' });
    expect(within(scopes).getByRole('radio', { name: 'All' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    fireEvent.click(within(scopes).getByRole('radio', { name: 'Public' }));
    expect(within(scopes).getByRole('radio', { name: 'Public' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    // $900 at the start, 0.5 ETH received (worth $900 at the price then), $2,000 now: $200 gained.
    expect(screen.getByText('$200.00 (22.22%)')).toBeInTheDocument();
    expect(screen.getByText('today')).toBeInTheDocument();
    // 1 ETH held, 0.5 ETH of it received at a recorded $1,800: the other half has no known cost.
    const perf = screen.getByRole('region', { name: 'Performance' });
    expect(perf).toHaveTextContent(/^Performance.*Public/);
    expect(perf).toHaveTextContent('Unrealized return—');
    expect(perf).toHaveTextContent('Realized return$0.00');
    expect(perf).toHaveTextContent('Total return—');
    expect(screen.getByRole('img', { name: 'Public value over the past day' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: '1W' }));
    expect(screen.getByText('this week')).toBeInTheDocument();
  });

  it('does not call money a locked balance hides a loss', () => {
    // 1 ETH of 2 went into the private balance half an hour ago, and the price rose from $1,800 to $2,000.
    name.on = true;
    const book = CHAINS.map((c) => c.id).join('+');
    const now = Date.now();
    recordSnapshot(session.walletAddress, book, {
      ...{ t: now - 3_600_000, v: { public: 3800 }, p: { ETH: 1900 } },
    });
    const path = [
      { t: now - 86_400_000, v: 1800 },
      { t: now, v: 2000 },
    ];
    sessionStorage.setItem('moor:prices:1D', JSON.stringify({ at: now, data: { ETH: path } }));
    session.publicByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
    session.publicByChain.base = { ...ZERO_BALANCES, ETH: 1 };
    const change = () => document.querySelector('.pfd__pnl')?.textContent;
    renderPage();
    expect(change()).toMatch(/^\$200\.00 \(11\.11%\)/);
    cleanup();

    // Without past prices nothing says how much of the difference was moved.
    sessionStorage.clear();
    clearPriceHistory();
    renderPage();
    expect(change()).toMatch(/^\$0\.00 \(–\)/);
  });

  it('draws a rising line green even where the holdings lost, and says what moved in', () => {
    const book = CHAINS.map((c) => c.id).join('+');
    const t = Date.now() - 3_600_000;
    recordSnapshot(session.walletAddress, book, { t, v: { public: 900 }, p: { ETH: 1800 } });
    const receive: Activity = {
      id: 'r1',
      chain: 'base',
      scope: 'public',
      kind: 'Receive',
      title: '',
      amount: '+0.5 ETH',
      status: 'Completed',
      time: Math.floor((t + 60_000) / 1000),
      to: '0xfriend',
    };
    session.allActivity = [receive];
    session.publicByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
    session.publicByChain.base = { ...ZERO_BALANCES, ETH: 1 };
    setPrices({ ETH: 1700, USDC: 1 });
    renderPage();
    fireEvent.click(screen.getByRole('radio', { name: 'Public' }));
    // $900 became $1,700, of which $900 came in: the line rose, the holdings are down $100.
    expect(screen.getByText('$100.00 (11.11%)')).toHaveAttribute('data-tone', 'down');
    expect(screen.getByText('moved in')).toHaveTextContent(/^\$900\.00\s*moved in$/);
    const chart = () =>
      screen.getByRole('img', { name: 'Public value over the past day' }).closest('.vchart');
    expect(chart()).toHaveClass('vchart--up');
  });

  it('fills the whole token ring when the balance is under a dollar', () => {
    session.publicByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
    session.publicByChain.base = { ...ZERO_BALANCES, ETH: 0.0001, USDC: 0.14 };
    setPrices({ ETH: 2000, USDC: 1 });
    renderPage();
    const ring = screen.getByRole('img', { name: /^Public by token/ });
    const drawn = [...ring.querySelectorAll<SVGElement>('.pfd__arc')].map((x) =>
      parseFloat(x.style.strokeDasharray),
    );
    expect(drawn).toHaveLength(2);
    // All of it, and a hair more where each arc goes on under the next.
    expect(drawn[0]! + drawn[1]!).toBeCloseTo(100.6, 6);
  });

  it('draws every token on the ring and lists the three largest beside it', () => {
    session.publicByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
    session.publicByChain.base = { ...ZERO_BALANCES, ETH: 1, USDC: 500, DAI: 300, USDT: 200 };
    setPrices({ ETH: 2000, USDC: 1, DAI: 1, USDT: 1 });
    renderPage();
    const ring = screen.getByRole('img', { name: /^Public by token.*USDT \$200\.00, 6\.67%$/ });
    expect(ring.querySelectorAll('.pfd__arc')).toHaveLength(4);
    const mixed = ring.closest('.pfd__mixed')!;
    expect(mixed.querySelectorAll('.pfd__mix > li')).toHaveLength(3);
    const middle = mixed.querySelector('.pfd__ring-mid')!;
    expect(middle.textContent).toBe('Public');

    // One without a line is named in the ring when pointed at.
    ring.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
    fireEvent.pointerMove(ring, { clientX: 48, clientY: 5 });
    expect(middle.textContent).toBe('USDT6.67%');
  });

  it('hides the figures of a side but not which tokens it holds', () => {
    session.publicByChain = { base: { ...ZERO_BALANCES, ETH: 1, USDC: 500 } };
    session.settings = { ...session.settings, hideBalances: true };
    renderPage();
    const side = screen.getByRole('region', { name: 'Public' });
    expect(screen.queryByRole('img', { name: /^Public by token/ })).toBeNull();
    expect(side).toHaveTextContent(/ETH.*USDC/);
    expect(side.textContent).not.toMatch(/\d/);
  });

  it('colours a move under a cent, and draws no amounts on the chart of a phone', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 640px)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const book = CHAINS.map((c) => c.id).join('+');
    const t = Date.now() - 3_600_000;
    recordSnapshot(session.walletAddress, book, { t, v: { public: 0.3365 }, p: { ETH: 1980 } });
    session.publicByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
    session.publicByChain.base = { ...ZERO_BALANCES, ETH: 0.00017 };
    renderPage();
    fireEvent.click(screen.getByRole('radio', { name: 'Public' }));
    expect(screen.getByText('<$0.01 (1.04%)')).toHaveAttribute('data-tone', 'up');
    const chart = screen.getByRole('img', { name: 'Public value over the past day' });
    expect(chart.closest('.vchart')).toHaveClass('vchart--up');
    expect(chart.textContent).toBe('');
    expect(chart.querySelector('.vchart__open')).not.toBeNull();

    fireEvent.pointerDown(chart, { clientX: 0 });
    expect(chart.querySelector('.vchart__when')).toHaveTextContent(/^\w{3} \d+, \d{4}, .* UTC$/);
    expect(document.querySelector('.pfd__pnl')).toHaveTextContent('today');
  });

  it('lists 20 tokens to a page on the Tokens tab, largest first', () => {
    setPrices(Object.fromEntries(TOKENS.map((t) => [t.symbol, 1])));
    session.publicByChain = {
      base: {
        ...ZERO_BALANCES,
        ...Object.fromEntries(TOKENS.map((t, i) => [t.symbol, TOKENS.length - i])),
      },
    };
    Element.prototype.scrollIntoView = vi.fn();
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Tokens' }));
    const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
    const pager = within(screen.getByRole('navigation', { name: 'Token pages' }));
    expect(rows()).toHaveLength(20);
    expect(rows()[0]).toHaveTextContent(TOKENS[0]!.name);
    expect(pager.getByText(`1–20 of ${TOKENS.length}`)).toBeInTheDocument();
    fireEvent.click(pager.getByRole('button', { name: 'Page 2' }));
    expect(rows()).toHaveLength(TOKENS.length - 20);
    expect(rows()[0]).toHaveTextContent(TOKENS[20]!.name);

    // Turning the order around starts again from the first page.
    fireEvent.click(screen.getByRole('button', { name: 'Value' }));
    expect(pager.getByText(`1–20 of ${TOKENS.length}`)).toBeInTheDocument();
    expect(rows()[0]).toHaveTextContent(TOKENS.at(-1)!.name);
  });

  it('lists the five largest tokens of a side and leaves the rest to the Tokens tab', () => {
    setPrices({ ETH: 2000, USDC: 1, USDT: 1, DAI: 1, USDG: 1, BNB: 1 });
    const held = { ETH: 1, USDC: 60, USDT: 50, DAI: 40, USDG: 30, BNB: 20 };
    session.publicByChain = { base: { ...ZERO_BALANCES, ...held } };
    renderPage();
    const region = screen.getByRole('region', { name: /^Tokens/ });
    const rows = within(
      within(region).getByRole('rowgroup', { name: 'Public tokens' }),
    ).getAllByRole('row');
    expect(rows[0]).toHaveTextContent('Top 5 of 6');
    expect(rows).toHaveLength(6);
    expect(region).not.toHaveTextContent('BNB');

    fireEvent.click(within(region).getByRole('button', { name: 'View all tokens' }));
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(7);
  });

  it('says so when a side holds nothing, and not before that is known', () => {
    for (const c of CHAINS) session.publicByChain[c.id] = { ...ZERO_BALANCES };
    session.publicByChain.base = { ...ZERO_BALANCES, ETH: 1 };
    renderPage();
    const side = (name: string) => screen.getByRole('region', { name });
    expect(side('Public')).not.toHaveTextContent('No tokens in this wallet yet');
    // Not signed in to the private balance: it is not known to be empty.
    expect(side('Private')).not.toHaveTextContent('Nothing private yet');
    cleanup();

    session.publicByChain.base = { ...ZERO_BALANCES };
    renderPage();
    expect(side('Public')).toHaveTextContent('No tokens in this wallet yet');
  });

  it('gives each side its own ring, in the colours of its tokens, and names the one pointed at', () => {
    for (const c of CHAINS) session.publicByChain[c.id] = { ...ZERO_BALANCES };
    session.publicByChain.base = { ...ZERO_BALANCES, ETH: 1, USDC: 500 };
    renderPage();
    const ring = screen.getByRole('img', { name: /^Public by token/ });
    expect(ring).toHaveAccessibleName(
      'Public by token: ETH $2,000.00, 80.00%; USDC $500.00, 20.00%',
    );
    const arcs = [...ring.querySelectorAll<SVGElement>('.pfd__arc')];
    expect(arcs.map((x) => x.style.getPropertyValue('--tone'))).toEqual(
      ['ETH', 'USDC'].map((x) => tokenTone(x)),
    );
    // Not signed in to the private balance, so that side has nothing to show yet.
    expect(screen.queryByRole('img', { name: /^Private by token/ })).toBeNull();

    ring.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
    // Each arc has a line with its share; the picked one shows its value.
    const lines = [...ring.closest('.pfd__mixed')!.querySelectorAll('.pfd__mix > li')];
    const texts = () =>
      lines.map((x) => x.querySelector('.pfd__mix-name')!.parentElement!.textContent);
    expect(texts().map((x) => x.slice(-6))).toEqual(['80.00%', '20.00%']);
    // Clockwise from the top: ETH takes the first four fifths, USDC the last.
    fireEvent.pointerMove(ring, { clientX: 24, clientY: 14 });
    expect(lines[1]).toHaveTextContent('USDC$500.00');
    expect(lines[1]).toHaveAttribute('data-on');
    fireEvent.pointerMove(ring, { clientX: 76, clientY: 14 });
    expect(lines[0]).toHaveTextContent('ETH$2,000.00');
    // A line picks its arc as well.
    fireEvent.pointerEnter(lines[1]!);
    expect(arcs[1]).toHaveAttribute('data-on');
    // A tap elsewhere lets go of it, for a finger that cannot leave the ring.
    fireEvent.pointerDown(document.body);
    expect(lines[1]).not.toHaveAttribute('data-on');
  });

  it('asks to sign for the private balance', () => {
    session.publicByChain = { base: { ...ZERO_BALANCES, ETH: 1 } };
    const props = renderPage();
    fireEvent.click(screen.getByRole('radio', { name: 'Private' }));
    const sign = screen.queryByRole('button', { name: 'Sign to see your private balance' });
    if (sign) {
      fireEvent.click(sign);
      expect(props.onOpenPrivate).toHaveBeenCalled();
    } else {
      expect(screen.getAllByText('Coming soon').length).toBeGreaterThan(0);
    }
  });

  it('waits, and asks for no signature, while a balance signed for before is opening', () => {
    name.on = true;
    session.publicByChain = { base: { ...ZERO_BALANCES, ETH: 1 } };
    const asks = () => screen.queryAllByRole('button', { name: /^Sign to/ }).length;
    renderPage();
    expect(asks()).toBeGreaterThan(0);
    cleanup();
    session.reopening = true;
    renderPage();
    expect(asks()).toBe(0);
    fireEvent.click(screen.getByRole('radio', { name: 'Private' }));
    expect(asks()).toBe(0);
    fireEvent.click(screen.getByRole('tab', { name: /Activity/ }));
    expect(asks()).toBe(0);
    expect(screen.queryByText('Nothing here yet.')).toBeNull();
    name.on = false;
  });

  it('gives no total of both sides while a private balance signed for before is opening', () => {
    name.on = true;
    session.publicByChain = Object.fromEntries(
      CHAINS.map((c) => [c.id, { ...ZERO_BALANCES, USDC: 1 }]),
    );
    const figure = () => document.querySelector('.pfd__figure');
    renderPage();
    // Locked: the public side is all there is to tell.
    expect(figure()).toHaveTextContent('$4.00');
    cleanup();
    session.reopening = true;
    session.privateComing = true;
    renderPage();
    expect(figure()).not.toHaveTextContent('$');
    expect(figure()?.querySelector('.skel')).not.toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Public' }));
    expect(figure()).toHaveTextContent('$4.00');
  });

  describe('a private balance that takes long, or does not open', () => {
    const [first, second, ...rest] = CHAINS;
    const others = CHAINS.slice(1).map((c) => c.id);
    const each = (b: Record<string, number>, on = CHAINS) =>
      Object.fromEntries(on.map((c) => [c.id, { ...ZERO_BALANCES, ...b }]));
    const figure = () => document.querySelector<HTMLElement>('.pfd__figure')!;
    const card = () => screen.getByRole('heading', { name: 'Private' }).closest('section')!;
    beforeEach(() => {
      name.on = true;
      session.publicByChain = each({ USDC: 1 });
    });

    it('does not hold up the public one for good, and no zero stands in for it', () => {
      session.reopening = true;
      renderPage();
      expect(figure()).toHaveTextContent('$4.00');
      expect(within(figure()).getByRole('status')).toHaveTextContent(
        'Still reading your private balance…',
      );
      expect(card()).toHaveTextContent('Still reading your private balance…');
      expect(card()).not.toHaveTextContent('$');
      expect(screen.queryByRole('button', { name: /^Sign to/ })).toBeNull();
      fireEvent.click(screen.getByRole('radio', { name: 'Private' }));
      expect(figure()).not.toHaveTextContent('$');
      expect(figure().querySelector('.skel')).not.toBeNull();
      expect(figure()).toHaveTextContent('Still reading your private balance…');
    });

    it('is named beside the total of those that are in', () => {
      session.unlocked = true;
      session.privateByChain = each({ USDC: 5 }, [first!]);
      session.comingChains = [second!.id];
      session.seenByChain = each({ USDC: 7 }, rest);
      renderPage();
      expect(figure()).toHaveTextContent(`$${4 + 5 + 7 * rest.length}.00`);
      expect(figure()).toHaveTextContent(`Still reading ${second!.name}…`);
      cleanup();

      session.comingChains = others;
      session.seenByChain = {};
      renderPage();
      expect(figure()).toHaveTextContent('$9.00');
      for (const id of others) expect(figure()).toHaveTextContent(chainOf(id).name);
      expect(figure()).not.toHaveTextContent('Updating…');
      cleanup();

      // It could not be opened, and nothing goes on trying.
      session.comingChains = [];
      session.privateByChain = each({ USDC: 5 }, [first!, ...rest]);
      renderPage();
      expect(figure()).toHaveTextContent(`Without your private balance on ${second!.name}`);
    });

    it('leaves nothing to say where the network picked is in', () => {
      session.unlocked = true;
      session.privateByChain = each({ USDC: 5 }, [first!]);
      session.comingChains = others;
      session.privateComing = true;
      renderPage();
      expect(figure()).not.toHaveTextContent('$');
      fireEvent.click(screen.getByRole('button', { name: /All networks/ }));
      const list = screen.getByRole('group', { name: 'Network' });
      fireEvent.click(within(list).getByText(first!.name));
      expect(figure()).toHaveTextContent('$6.00');
      expect(figure()).not.toHaveTextContent('Still reading');
    });

    it('is no loss on the chart', () => {
      session.unlocked = true;
      session.privateByChain = each({ USDC: 5 }, [first!]);
      session.comingChains = others;
      const book = CHAINS.map((c) => c.id).join('+');
      for (const h of [3, 2, 1])
        recordSnapshot(session.walletAddress, book, {
          ...{ t: Date.now() - h * 3_600_000, v: { all: 24, public: 4 }, p: { USDC: 1 } },
        });
      renderPage();
      expect(figure()).toHaveTextContent('$9.00');
      const chart = screen.getByRole('img', { name: 'All value over the past day' });
      expect(chart.closest('.vchart')).not.toHaveClass('vchart--down');
    });

    it('keeps the returns waiting while its swaps can be missing', () => {
      session.unlocked = true;
      session.privateByChain = each({ USDC: 5 }, [first!]);
      session.comingChains = others;
      session.seenByChain = each({ USDC: 5 }, CHAINS.slice(1));
      const waits = () =>
        screen.getByRole('region', { name: 'Performance' }).querySelectorAll('.skel').length;
      renderPage();
      expect(waits()).toBeGreaterThan(0);
      expect(screen.queryByText('Nothing here yet.')).toBeNull();
      cleanup();
      session.comingChains = [];
      session.seenByChain = {};
      session.privateByChain = each({ USDC: 5 });
      renderPage();
      expect(waits()).toBe(0);
    });

    it('is not taken for closed while another network is on screen', () => {
      session.reopening = true;
      session.privateByChain = each({ USDC: 5 }, [first!]);
      session.comingChains = others;
      renderPage();
      expect(figure()).toHaveTextContent('$9.00');
      expect(card()).toHaveTextContent('$5.00');
    });
  });

  it('shows neither the sample nor a guest while the wallet of the last visit is picked up', () => {
    name.on = true;
    session.connected = false;
    session.returning = true;
    session.walletAddress = '';
    renderPage();
    expect(document.querySelector('.pfd__avatar--demo')).toBeNull();
    expect(screen.queryByRole('button', { name: /connect/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Sign to/ })).toBeNull();
    expect(document.querySelectorAll('.skel').length).toBeGreaterThan(0);
  });

  describe('the private group of the token list', () => {
    const tokens = () => screen.getByRole('region', { name: /^Tokens/ });
    const title = () => within(tokens()).getByRole('heading');
    const priv = () => within(tokens()).getByRole('rowgroup', { name: 'Private tokens' });
    beforeEach(() => {
      name.on = true;
      session.publicByChain = Object.fromEntries(
        CHAINS.map((c) => [c.id, { ...ZERO_BALANCES, USDC: 1 }]),
      );
    });

    it('offers the signature while the balance is locked', () => {
      const props = renderPage();
      fireEvent.click(within(priv()).getByRole('button', { name: 'Sign to see' }));
      expect(props.onOpenPrivate).toHaveBeenCalled();
    });

    const openAndEmpty = () => {
      session.unlocked = true;
      session.privateByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
    };

    it('does not call a side empty that holds a token without a price', () => {
      const pons = addCustomToken('robinhood', {
        ...{ label: 'PONS·9dBe', symbol: 'PONS', name: 'Pons', decimals: 18 },
        address: '0x9dBe00000000000000000000000000000000c0De',
      });
      openAndEmpty();
      session.privateByChain.robinhood = { ...ZERO_BALANCES, [pons.label]: 30 };
      renderPage();
      const card = screen.getByRole('region', { name: 'Private' });
      expect(card).toHaveTextContent('No price yet for the tokens here');
      expect(card).not.toHaveTextContent('Nothing private yet');
      removeCustomToken('robinhood', pons.address);
    });

    it('offers a deposit when the balance is open and empty', () => {
      openAndEmpty();
      const props = renderPage();
      expect(priv()).toHaveTextContent('Nothing private yet');
      fireEvent.click(within(priv()).getByRole('button', { name: 'Deposit' }));
      expect(props.onTab).toHaveBeenCalledWith('deposit');
    });

    it('lists the private tokens once there are some', () => {
      session.unlocked = true;
      session.privateByChain = { base: { ...ZERO_BALANCES, USDC: 5 } };
      renderPage();
      expect(priv()).toHaveTextContent('5 USDC');
      expect(within(priv()).queryByRole('button')).toBeNull();
    });

    it('keeps its place, and holds the total back, while the networks are still opening', () => {
      openAndEmpty();
      delete session.privateByChain[CHAINS[1]!.id];
      session.comingChains = [CHAINS[1]!.id];
      session.privateComing = true;
      renderPage();
      expect(within(priv()).queryByRole('button')).toBeNull();
      expect(priv().querySelectorAll('.skel').length).toBeGreaterThan(0);
      expect(title()).not.toHaveTextContent('$');
      cleanup();
      session.privateComing = false;
      renderPage();
      expect(title()).toHaveTextContent('$4.00');
    });

    it('still offers the signature when the public wallet holds nothing', () => {
      session.publicByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
      renderPage();
      expect(within(priv()).getByRole('button', { name: 'Sign to see' })).toBeInTheDocument();
      expect(tokens()).not.toHaveTextContent('No data found');
      cleanup();
      openAndEmpty();
      renderPage();
      expect(tokens()).toHaveTextContent('No data found');
    });
  });

  describe('what was held when the networks were last read', () => {
    const each = (b: Record<string, number>) =>
      Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES, ...b }]));
    const total = () => document.querySelector('.pfd__figure')!;
    const tokens = () => screen.getByRole('region', { name: /^Tokens/ });
    const priv = () => within(tokens()).getByRole('rowgroup', { name: 'Private tokens' });
    const first = CHAINS[0]!.id;
    const recorded = () =>
      Object.entries(localStorage)
        .map(([, v]) => String(v))
        .join(' ');
    beforeEach(() => {
      localStorage.clear();
      name.on = true;
      session.reopening = true;
      session.privateComing = true;
      session.publicByChain = each({ USDC: 1 });
    });

    it('stands in while they open, with a word that it is being updated', () => {
      session.seenByChain = each({ USDC: 5 });
      renderPage();
      expect(total()).toHaveTextContent('$24.00');
      expect(within(total() as HTMLElement).getByRole('status')).toHaveTextContent('Updating…');
      expect(priv()).toHaveTextContent('20 USDC');
      expect(screen.queryByRole('button', { name: /^Sign to/ })).toBeNull();
      fireEvent.click(screen.getByRole('radio', { name: 'Public' }));
      expect(total()).toHaveTextContent('$4.00');
      expect(total()).not.toHaveTextContent('Updating…');
      // The card beside it still shows the private side.
      const card = screen.getByRole('heading', { name: 'Private' }).closest('section');
      expect(card).toHaveTextContent('$20.00');
      expect(card).toHaveTextContent('Updating…');
    });

    it('has the same word on the Tokens tab, and no change worked out from it', () => {
      session.seenByChain = each({ USDC: 5 });
      renderPage();
      fireEvent.click(screen.getByRole('tab', { name: /Tokens/ }));
      const head = document.querySelector<HTMLElement>('.pfd__thead')!;
      expect(head).toHaveTextContent('$24.00');
      expect(within(head).getByRole('status')).toHaveTextContent('Updating…');
      expect(head).toHaveTextContent('1 token');
      expect(head.querySelector('.pfd__move')).toBeNull();
    });

    it('has the word also where a token without a price leaves no total', () => {
      setPrices({ ETH: undefined });
      session.seenByChain = each({ ETH: 1 });
      renderPage();
      expect(total()).not.toHaveTextContent(/\d/);
      expect(total()).toHaveTextContent('Updating…');
    });

    it('makes no gain out of it for a moment picked on the chart', () => {
      session.seenByChain = each({ USDC: 5 });
      const now = Date.now();
      const book = CHAINS.map((c) => c.id).join('+');
      for (const h of [3, 2, 1])
        recordSnapshot(session.walletAddress, book, {
          ...{ t: now - h * 3_600_000, v: { all: 9 + h, public: 4 }, p: { USDC: 1 } },
        });
      renderPage();
      const chart = screen.getByRole('img', { name: 'All value over the past day' });
      fireEvent.pointerDown(chart, { clientX: 0 });
      expect(total()).toHaveTextContent('Updating…');
      expect(total()).toHaveTextContent('UTC');
      expect(total().querySelector('.pfd__move')).toBeNull();
    });

    it('fills in for the networks that are still to open once the first one has', () => {
      session.unlocked = true;
      session.reopening = false;
      session.privateComing = true;
      const { [first]: _, ...others } = each({ USDC: 5 });
      session.seenByChain = others;
      session.privateByChain = { [first]: { ...ZERO_BALANCES, USDC: 6 } };
      renderPage();
      expect(total()).toHaveTextContent('$25.00');
      expect(total()).toHaveTextContent('Updating…');
    });

    it('is not shown in part when one network has never been read', () => {
      const { [first]: _, ...others } = each({ USDC: 5 });
      session.seenByChain = others;
      renderPage();
      expect(total()).not.toHaveTextContent('$');
      expect(total().querySelector('.skel')).not.toBeNull();
      expect(priv().querySelectorAll('.skel').length).toBeGreaterThan(0);
    });

    it('is not recorded, and says nothing yet of what happened or what was earned', () => {
      session.seenByChain = each({ USDC: 5 });
      renderPage();
      expect(recorded()).not.toContain('"private"');
      expect(recorded()).not.toContain('"all"');
      expect(screen.queryByText('Nothing here yet.')).toBeNull();
      const performance = screen.getByRole('region', { name: 'Performance' });
      expect(performance.querySelectorAll('.skel').length).toBeGreaterThan(0);
      cleanup();
      session.unlocked = true;
      session.reopening = false;
      session.privateComing = false;
      session.seenByChain = {};
      session.privateByChain = each({ USDC: 5 });
      renderPage();
      expect(recorded()).toContain('"private":20');
    });

    it('offers no deposit into a balance that only was empty then', () => {
      session.seenByChain = each({});
      renderPage();
      expect(priv()).toHaveTextContent('Updating…');
      expect(priv()).not.toHaveTextContent('Nothing private yet');
      expect(within(priv()).queryByRole('button')).toBeNull();
    });
  });

  describe('an account whose older payments are still being looked for', () => {
    const text = 'Checking older payments…';
    beforeEach(() => {
      localStorage.clear();
      name.on = true;
      session.unlocked = true;
      session.publicByChain = Object.fromEntries(
        CHAINS.map((c) => [c.id, { ...ZERO_BALANCES, USDC: 1 }]),
      );
      session.privateByChain = session.publicByChain;
      session.readingOlder = [CHAINS[0]!.id];
    });

    it('sees what is known, and that more can come', () => {
      renderPage();
      const figure = document.querySelector('.pfd__figure')!;
      expect(figure).toHaveTextContent('$8.00');
      expect(figure).toHaveTextContent(text);
      const saved = Object.values(localStorage)
        .map(String)
        .find((v) => v.startsWith('[{"v"'));
      const [{ v, c }] = JSON.parse(saved!) as [Snapshot];
      expect(v).toEqual({ public: 4 });
      expect(c?.[CHAINS[0]!.id]).toEqual({ public: 1 });
      expect(c?.[CHAINS[1]!.id]).toEqual({ public: 1, private: 1, all: 2 });
    });

    it('is not told that nothing is private yet', () => {
      session.privateByChain = Object.fromEntries(CHAINS.map((c) => [c.id, { ...ZERO_BALANCES }]));
      renderPage();
      const tokens = screen.getByRole('region', { name: /^Tokens/ });
      const priv = within(tokens).getByRole('rowgroup', { name: 'Private tokens' });
      expect(priv).toHaveTextContent(text);
      expect(document.body).not.toHaveTextContent('Nothing private yet');
    });
  });

  it('lists recent activity and the full list on the Activity tab', () => {
    session.allActivity = [
      {
        id: 'd1',
        chain: 'base',
        scope: 'public',
        kind: 'Deposit',
        title: '',
        amount: '+1.5 ETH',
        status: 'Completed',
        time: Date.UTC(2026, 11, 16, 8, 45, 12) / 1000,
      },
    ];
    renderPage();
    const recent = screen.getByRole('region', { name: 'Recent activity' });
    expect(recent).toHaveTextContent('1 transaction');
    expect(recent).toHaveTextContent('Deposited');
    expect(recent).toHaveTextContent('1.5 ETH');
    fireEvent.click(within(recent).getByRole('button', { name: 'View all activity' }));
    expect(screen.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true');
    const table = screen.getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Network' })).toBeInTheDocument();
    expect(within(table).getByText('Deposited')).toBeInTheDocument();
    expect(within(table).getByTitle(/08:45:12 UTC/)).toBeInTheDocument();
  });

  it('lists as many in Recent activity as the tokens beside it, and 25 to a page on the Activity tab', () => {
    setPrices({ ETH: 2000, USDC: 1, USDT: 1, DAI: 1, USDG: 1 });
    const held = { ETH: 1, USDC: 60, USDT: 50, DAI: 40, USDG: 30 };
    session.publicByChain = { base: { ...ZERO_BALANCES, ...held } };
    const newest = Date.UTC(2026, 11, 16) / 1000;
    session.allActivity = Array.from({ length: 60 }, (_, i) => ({
      id: `d${i}`,
      chain: 'base',
      scope: 'public',
      kind: i < 26 ? 'Deposit' : 'Withdraw',
      title: '',
      amount: `+${i + 1} ETH`,
      status: 'Completed',
      time: newest - i * 60,
    }));
    Element.prototype.scrollIntoView = vi.fn();
    renderPage();
    const recent = screen.getByRole('region', { name: 'Recent activity' });
    // Five tokens and the name of their side.
    expect(within(recent).getAllByRole('listitem')).toHaveLength(6);
    expect(recent).toHaveTextContent('Latest 6 of 60');

    fireEvent.click(within(recent).getByRole('button', { name: 'View all activity' }));
    const rows = () => within(screen.getByRole('table')).getAllByRole('row').length - 1;
    const pager = within(screen.getByRole('navigation', { name: 'Activity pages' }));
    expect(rows()).toBe(25);
    expect(pager.getByText('1–25 of 60')).toBeInTheDocument();
    expect(pager.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    fireEvent.click(pager.getByRole('button', { name: 'Page 3' }));
    expect(rows()).toBe(10);
    expect(pager.getByText('51–60 of 60')).toBeInTheDocument();
    expect(pager.getByRole('button', { name: 'Next page' })).toBeDisabled();

    // A filter starts again from its first page, and one page needs no pager.
    fireEvent.change(screen.getByRole('combobox', { name: 'Type' }), {
      target: { value: 'Deposit' },
    });
    expect(pager.getByText('1–25 of 26')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search activity' }), {
      target: { value: '26 ETH' },
    });
    expect(screen.queryByRole('navigation', { name: 'Activity pages' })).toBeNull();
  });

  it('runs the quick actions', () => {
    const props = renderPage();
    const nav = screen.getByRole('navigation', { name: 'Actions' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Deposit' }));
    fireEvent.click(within(nav).getByRole('button', { name: 'Send' }));
    expect(props.onTab).toHaveBeenCalledWith('deposit');
    expect(props.onTab).toHaveBeenCalledWith('send');
  });

  it('hides figures when balances are hidden', () => {
    session.settings.hideBalances = true;
    session.publicByChain = { base: { ...ZERO_BALANCES, ETH: 0.5 } };
    renderPage();
    expect(screen.queryByText(/\$1,000/)).toBeNull();
    expect(screen.queryByText('0.5')).toBeNull();
  });

  it('moves between balances with the arrow keys', () => {
    renderPage();
    const group = within(screen.getByRole('radiogroup', { name: 'Balance to show' }));
    const all = group.getByRole('radio', { name: 'All' });
    expect(all).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(all, { key: 'ArrowRight' });
    expect(group.getByRole('radio', { name: 'Public' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.keyDown(group.getByRole('radio', { name: 'Public' }), { key: 'ArrowLeft' });
    fireEvent.keyDown(all, { key: 'ArrowLeft' });
    expect(group.getByRole('radio', { name: 'Private' })).toHaveAttribute('aria-checked', 'true');
  });
});

describe('portfolio before a wallet is connected', () => {
  beforeEach(() => {
    session.connected = false;
    session.walletAddress = '';
    session.walletShort = '';
  });

  afterEach(() => {
    session.walletAddress = '0x00000000000000000000000000000000000000a1';
    session.walletShort = '0x0000…00a1';
  });

  it('offers to connect from the banner, the action tiles and the floating bar', () => {
    const props = renderPage();
    expect(screen.getByText('Connect a wallet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    const nav = screen.getByRole('navigation', { name: 'Actions' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Swap' }));
    fireEvent.click(screen.getByRole('button', { name: 'Connect wallet', hidden: true }));
    expect(props.onConnect).toHaveBeenCalledTimes(3);
    expect(props.onTab).not.toHaveBeenCalled();
    expect(session.loadAllChains).not.toHaveBeenCalled();
  });

  it('moves the focus to the tab of the view a link inside the overview opens', () => {
    renderPage();
    for (const [link, tab] of [
      ['View all tokens', 'Tokens'],
      ['View all activity', 'Activity'],
    ] as const) {
      fireEvent.click(screen.getByRole('button', { name: link }));
      expect(screen.getByRole('tab', { name: tab })).toHaveFocus();
      fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    }
  });

  it('lays out a labelled sample wallet with tokens, returns and activity', () => {
    renderPage();
    expect(screen.getByText('Demo wallet')).toBeInTheDocument();
    const tokens = screen.getByRole('region', { name: /^Tokens/ });
    expect(tokens).toHaveTextContent('4 tokens');
    const namesIn = (side: string) =>
      within(within(tokens).getByRole('rowgroup', { name: `${side} tokens` }))
        .getAllByRole('row')
        .slice(1)
        .map((r) => r.querySelector('b')?.textContent);
    expect(namesIn('Private')).toHaveLength(3);
    expect(namesIn('Public')).toHaveLength(4);
    expect(namesIn('Private')).toContain('Ethereum');
    for (const side of ['Private', 'Public'])
      expect(screen.getByRole('region', { name: side })).toHaveTextContent(
        new RegExp(`^${side}\\$[\\d,.]+`),
      );
    const perf = screen.getByRole('region', { name: 'Performance' });
    expect(perf).not.toHaveTextContent('—');
    const recent = screen.getByRole('region', { name: 'Recent activity' });
    expect(within(recent).getAllByRole('listitem').length).toBeGreaterThan(0);
    expect(screen.getByRole('img', { name: 'All value over the past day' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: '1Y' }));
    expect(screen.getByText('this year')).toBeInTheDocument();
  });

  it('folds the sample profile row under the header like a real one, and unfolds it', async () => {
    renderPage();
    const head = screen.getByText('Demo wallet').closest<HTMLElement>('.pfd__head')!;
    const sentinel = document.querySelector<HTMLElement>('.pfd__sentinel')!;
    const scrollTo = async (top: number) => {
      sentinel.getBoundingClientRect = () => ({ top }) as DOMRect;
      fireEvent.scroll(window);
      await new Promise((r) => requestAnimationFrame(r));
    };
    expect(head.style.getPropertyValue('--fold-p')).toBe('0');
    await scrollTo(-28);
    expect(head.style.getPropertyValue('--fold-p')).toBe('0.5');
    await scrollTo(-200);
    expect(head.style.getPropertyValue('--fold-p')).toBe('1');
    await scrollTo(40);
    expect(head.style.getPropertyValue('--fold-p')).toBe('0');
  });

  it('names the sample plainly and signs its returns', () => {
    renderPage();
    expect(screen.getByText('Demo wallet').querySelector('svg')).toBeNull();
    const perf = screen.getByRole('region', { name: 'Performance' });
    const values = perf.querySelectorAll('dd');
    expect(values).toHaveLength(3);
    for (const dd of values) {
      expect(dd.textContent).toMatch(/^[+−]\$/);
      expect(dd.className).toMatch(dd.textContent.startsWith('+') ? /--up/ : /--down/);
    }
  });

  it('never records the sample', () => {
    renderPage();
    fireEvent.click(screen.getByRole('radio', { name: 'Public' }));
    fireEvent.click(screen.getByRole('radio', { name: '1W' }));
    expect(localStorage.length).toBe(0);
  });
});
