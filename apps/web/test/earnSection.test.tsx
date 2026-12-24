import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { VaultFacts } from '../src/lib/earn';
import { EARN_VAULTS } from '../src/lib/earnVaults';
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
}));
vi.mock('../src/earn/EarnForm', () => ({
  EarnForm: ({ mode }: { mode: string }) => <input aria-label={`form: ${mode}`} autoFocus />,
}));

const { EarnSection } = await import('../src/earn/EarnSection');
const { OpenConnect } = await import('../src/swap/connect');
// Loaded ahead, so the first press does not wait for it.
await import('../src/earn/EarnDialog');

const connect = vi.fn();
const show = (shares = 0, locked = false, moves: Move[] | null = []) =>
  render(
    <OpenConnect.Provider value={connect}>
      <EarnSection
        id="earn"
        vault={vault}
        shares={shares}
        moves={moves}
        locked={locked}
        mask={(s) => s}
      />
    </OpenConnect.Provider>,
  );
const open = async () => {
  fireEvent.click(within(screen.getByRole('region', { name: /^Earn/ })).getByRole('button'));
  return screen.findByRole('dialog', { name: 'Earn with USDG' });
};

beforeEach(() => {
  setPrices({ USDG: 1 });
  localStorage.clear();
  connect.mockClear();
  Object.assign(session, {
    connected: false,
    unlocked: false,
    chain: 'robinhood',
    privateByChain: {},
  });
});

describe('Earn in Portfolio', () => {
  it('offers a deposit where nothing is in, and says nothing about a locked balance', () => {
    show(0, true);
    const card = screen.getByRole('region', { name: 'Earn' });
    expect(card).toHaveTextContent('Deposit');
    expect(card).not.toHaveTextContent('Lifetime earnings');
  });

  it('shows what a deposit is worth', () => {
    show(100);
    const card = screen.getByRole('region', { name: 'Earn · $102.00' });
    expect(card).toHaveTextContent('102 USDG');
    expect(card).toHaveTextContent('Lifetime earnings');
  });

  it('keeps what was earned after everything is out, and says nothing it has not read', () => {
    const { unmount } = show(0, false, [
      { symbol: vault.symbol, t: 0, amount: 100, swap: true },
      { symbol: vault.symbol, t: 100 * DAY * 1000, amount: -100, swap: true },
    ]);
    expect(screen.getByText(/^Lifetime earnings/)).toHaveTextContent('Lifetime earnings $2.00');
    unmount();
    show(0, false, null);
    expect(screen.getByText(/^Lifetime earnings/)).toHaveTextContent('Lifetime earnings —');
  });
});

describe('the Earn dialog', () => {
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
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Details' }));
    expect(dialog).toHaveTextContent('Current APY');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Withdraw' }));
    await screen.findByLabelText('form: withdraw');
  });
});
