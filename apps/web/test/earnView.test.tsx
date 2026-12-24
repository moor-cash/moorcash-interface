import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { VaultFacts } from '../src/lib/earn';
import { EARN_NEXT, EARN_VAULTS } from '../src/lib/earnVaults';
import { setPrices } from '../src/lib/market';
import type { Move } from '../src/lib/portfolioHistory';

const vault = EARN_VAULTS[0]!;
const DAY = 86_400;
const facts: VaultFacts = {
  now: { t: 100 * DAY, price: 1.02 },
  totalAssets: 598_850_000,
  past: [
    { t: 0, price: 1 },
    { t: 70 * DAY, price: 1.015 },
    { t: 93 * DAY, price: 1.0194 },
  ],
  lending: {
    at: 0,
    idle: 30,
    liquidity: 71_300_000,
    collateral: [
      { address: '0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34', symbol: 'USDe', lent: 60 },
      { address: '0x00000000000000000000000000000000000000c1', symbol: 'ABCD', lent: 10 },
    ],
  },
};
/** What the vaults have answered so far. */
let read: ReadonlyMap<string, VaultFacts>;
const session = {
  connected: false,
  unlocked: false,
  chain: 'robinhood',
  switchingTo: null,
  setChain: vi.fn(),
  privateByChain: {} as Record<string, Record<string, number>>,
  privateMoves: {},
};
vi.mock('../src/lib/session', () => ({
  useSession: () => session,
  useMask: () => (text: string) => text,
}));
vi.mock('../src/lib/pool', () => ({ usePoolLive: () => true }));
vi.mock('../src/lib/earn', async (original) => ({
  ...(await original<object>()),
  useVaultFacts: () => facts,
  useAllVaultFacts: () => read,
}));
vi.mock('../src/earn/EarnForm', () => ({
  EarnForm: ({ mode }: { mode: string }) => <input aria-label={`form: ${mode}`} autoFocus />,
}));

const { EarnEntry } = await import('../src/earn/EarnEntry');
const { EarnView } = await import('../src/earn/EarnView');
const { OpenConnect } = await import('../src/swap/connect');
// Loaded ahead, so the first press does not wait for it.
await import('../src/earn/EarnDialog');

const connect = vi.fn();
const sign = vi.fn();
const allNetworks = vi.fn();
const holding = (shares = 0, locked = false, moves: Move[] | null = []) => ({
  vault,
  shares,
  moves,
  locked,
});
type Shown = Partial<Parameters<typeof EarnView>[0]>;
const show = (shares = 0, locked = false, moves: Move[] | null = [], more: Shown = {}) =>
  render(
    <OpenConnect.Provider value={connect}>
      <EarnView
        holdings={[holding(shares, locked, moves)]}
        next={EARN_NEXT}
        network={null}
        connected={session.connected}
        mask={(s) => s}
        onConnect={connect}
        onSign={sign}
        onAllNetworks={allNetworks}
        {...more}
      />
    </OpenConnect.Provider>,
  );
const open = async () => {
  fireEvent.click(screen.getByRole('button', { name: /^(Deposit|Manage) USDG$/ }));
  return screen.findByRole('dialog', { name: 'Earn with USDG' });
};

beforeEach(() => {
  setPrices({ USDG: 1 });
  read = new Map([[vault.symbol, facts]]);
  localStorage.clear();
  connect.mockClear();
  Object.assign(session, {
    connected: false,
    unlocked: false,
    chain: 'robinhood',
    privateByChain: {},
  });
});

describe('the way into Earn on the overview', () => {
  const entry = (h: ReturnType<typeof holding>, onOpen = vi.fn()) => {
    render(<EarnEntry id="earn" holdings={[h]} next={EARN_NEXT} mask={(s) => s} onOpen={onOpen} />);
    return screen.getByRole('region', { name: 'Earn' });
  };

  it('gives each coin a line with its network and what it pays, and no deposit of its own', () => {
    const onOpen = vi.fn();
    const card = entry(holding(0, true), onOpen);
    const lines = within(card).getAllByRole('button');
    expect(lines.map((line) => line.textContent)).toEqual([
      expect.stringMatching(/^USDGRobinhood Chain[\d.]+% APY$/),
      expect.stringMatching(/^USDCBase[\d.]+% APY$/),
      expect.stringMatching(/^USDTEthereum[\d.]+% APY$/),
      'View all Earn',
    ]);
    for (const line of lines) fireEvent.click(line);
    expect(onOpen).toHaveBeenCalledTimes(4);
  });

  it('has a rate on every line before any vault has answered', () => {
    read = new Map();
    const card = entry(holding(0, true));
    expect(card).toHaveTextContent('3.13% APY');
    expect(card).toHaveTextContent('4.66% APY');
    expect(card).toHaveTextContent('2.25% APY');
    expect(card).not.toHaveTextContent('—');
  });

  it('adds what is deposited under the rate once something is', () => {
    expect(entry(holding(100))).toHaveTextContent(/% APY\$102\.00 in/);
  });

  it('goes away on a network without a vault', () => {
    render(<EarnEntry id="earn" holdings={[]} next={[]} mask={(s) => s} onOpen={vi.fn()} />);
    expect(screen.queryByRole('region', { name: 'Earn' })).toBeNull();
  });
});

describe('the Earn view', () => {
  it('lists every vault with its rate and size before any has answered', () => {
    read = new Map();
    setPrices({});
    show(0, true);
    const cells = screen
      .getAllByRole('row')
      .map((row) => within(row).queryAllByRole('cell'))
      .filter((row) => row.length > 0)
      .map((row) => row.slice(1, 4).map((cell) => cell.textContent));
    expect(cells).toEqual([
      ['Steakhouse USDG', '3.13%', '$599.14M'],
      ['Steakhouse Prime USDC', '4.66%', '$298.00M'],
      ['Steakhouse Prime USDT', '2.25%', '$53.73M'],
    ]);
  });

  it('asks a visitor to connect, and says nothing about a balance it cannot see', () => {
    show(0, true);
    fireEvent.click(screen.getByRole('button', { name: 'Connect wallet' }));
    expect(connect).toHaveBeenCalledOnce();
    expect(screen.queryByText(/^Lifetime earnings/)).toBeNull();
  });

  it('asks a connected wallet to open its private balance', () => {
    session.connected = true;
    show(0, true);
    fireEvent.click(screen.getByRole('button', { name: 'Open private balance' }));
    expect(sign).toHaveBeenCalledOnce();
  });

  it('lists the vault with its figures, and the coins to come with a rate but no button', () => {
    show();
    const [vaults, soon] = screen.getAllByRole('rowgroup').slice(1);
    expect(vaults).toHaveTextContent('Steakhouse USDG');
    expect(vaults).toHaveTextContent('$598.85M');
    expect(soon).toHaveTextContent('Coming soon');
    expect(soon).toHaveTextContent(/USDCBaseSteakhouse Prime USDC[\d.]+%/);
    expect(soon).toHaveTextContent(/USDTEthereumSteakhouse Prime USDT[\d.]+%/);
    expect(within(soon!).queryByRole('button')).toBeNull();
  });

  it('leads with what is in and what it earned', () => {
    show(100);
    expect(screen.getByText('$102.00', { selector: '.pfd__total' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Manage USDG' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Earn interest/ })).toBeNull();
  });

  it('keeps what was earned after everything is out, and says nothing it has not read', () => {
    const { unmount } = show(0, false, [
      { symbol: vault.symbol, t: 0, amount: 100, swap: true },
      { symbol: vault.symbol, t: 100 * DAY * 1000, amount: -100, swap: true },
    ]);
    expect(screen.getByText(/^Lifetime earnings/)).toHaveTextContent('Lifetime earnings $2.00');
    unmount();
    show(0, false, null);
    expect(screen.queryByText(/^Lifetime earnings/)).toBeNull();
  });

  it('points back to every network from one with no vault', () => {
    show(0, false, [], { holdings: [], next: [], network: 'Arbitrum One' });
    expect(screen.getByText(/no vault on Arbitrum One yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'See all networks' }));
    expect(allNetworks).toHaveBeenCalledOnce();
  });
});

describe('the Earn dialog', () => {
  it('opens from anywhere on the vault’s line, once per press', async () => {
    show(100);
    fireEvent.click(screen.getByText('Steakhouse USDG'));
    expect(await screen.findByRole('dialog', { name: 'Earn with USDG' })).toBeInTheDocument();
  });

  it('describes the vault from its figures and sends a visitor to connect first', async () => {
    show(0, true);
    const dialog = await open();
    expect(dialog).toHaveTextContent('Total deposits$598.85M');
    expect(dialog).toHaveTextContent('Liquidity$71.30M');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Connect wallet' }));
    expect(connect).toHaveBeenCalledOnce();
  });

  it('asks for the vault’s network before the private balance', async () => {
    Object.assign(session, { connected: true, chain: 'ethereum' });
    show(0, true);
    fireEvent.click(
      within(await open()).getByRole('button', { name: 'Switch to Robinhood Chain' }),
    );
    expect(session.setChain).toHaveBeenCalledWith('robinhood');
  });

  it('explains itself once, then goes straight to the amount', async () => {
    Object.assign(session, { connected: true, unlocked: true });
    show();
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Deposit' }));
    await screen.findByRole('heading', { name: 'How it works' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await screen.findByLabelText('form: deposit');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(within(await open()).getByRole('button', { name: 'Deposit' }));
    await screen.findByLabelText('form: deposit');
    expect(screen.queryByRole('heading', { name: 'How it works' })).toBeNull();
  });

  it('opens on the balance once something is in, with the way out beside the way in', async () => {
    Object.assign(session, {
      connected: true,
      unlocked: true,
      privateByChain: { robinhood: { [vault.symbol]: 100 } },
    });
    show(100);
    const dialog = await open();
    expect(within(dialog).getByRole('tab', { name: 'Balance' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(dialog).toHaveTextContent('Deposited$102.00');
    expect(dialog).toHaveTextContent('Projected earnings+$3.18 /year');
    expect(dialog).toHaveTextContent('VaultSteakhouse USDG');
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Details' }));
    expect(dialog).toHaveTextContent('Current APY');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Withdraw' }));
    await screen.findByLabelText('form: withdraw');
  });
});
