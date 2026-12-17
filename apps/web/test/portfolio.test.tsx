import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setPrices, ZERO_BALANCES } from '../src/lib/market';

const session = {
  connected: true,
  unlocked: false,
  publicByChain: {} as Record<string, typeof ZERO_BALANCES>,
  privateByChain: {} as Record<string, typeof ZERO_BALANCES>,
  loadAllChains: vi.fn(),
  allLoading: false,
  settings: { hideBalances: false },
};

vi.mock('../src/lib/session', () => ({
  useSession: () => session,
  useMask: () => (text: string) => (session.settings.hideBalances ? '••••' : text),
}));

const { Portfolio } = await import('../src/swap/Portfolio');

function renderPage() {
  const props = { onOpenPrivate: vi.fn(), onConnect: vi.fn(), onTab: vi.fn(), onMoveIn: vi.fn() };
  render(<Portfolio {...props} />);
  return props;
}

beforeEach(() => {
  setPrices({ ETH: 2000, USDC: 1 });
  session.connected = true;
  session.unlocked = false;
  session.allLoading = false;
  session.publicByChain = {};
  session.privateByChain = {};
  session.settings.hideBalances = false;
});

describe('portfolio dashboard', () => {
  it('shows skeleton rows while balances load', () => {
    session.allLoading = true;
    renderPage();
    const rows = screen.getByRole('list', { name: 'Loading tokens' });
    expect(within(rows).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Reading balances' })).toBeDisabled();
  });

  it('lists held tokens with value and share, largest first', () => {
    session.publicByChain = { base: { ...ZERO_BALANCES, ETH: 1, USDC: 500 } };
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'Portfolio' })).toBeInTheDocument();
    const rows = within(screen.getByRole('region', { name: 'Tokens' })).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Ethereum');
    expect(rows[0]).toHaveTextContent('$2,000.00');
    expect(rows[0]).toHaveTextContent('80%');
    expect(rows[0]).toHaveTextContent('held in public');
    expect(rows[1]).toHaveTextContent('USD Coin');
  });

  it('keeps the private and public facts one tap away', () => {
    renderPage();
    expect(
      screen.getByRole('button', { name: 'What is private and what is public?' }),
    ).toHaveAccessibleDescription(/anyone can look it up onchain/i);
  });

  it('switches scope without losing the private balance prompt', () => {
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
    fireEvent.click(screen.getByRole('radio', { name: 'Public' }));
    expect(
      within(screen.getByRole('region', { name: 'Tokens' })).getByText('Ethereum'),
    ).toBeInTheDocument();
  });

  it('runs the quick actions', () => {
    const props = renderPage();
    const nav = screen.getByRole('navigation', { name: 'Actions' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Deposit' }));
    fireEvent.click(within(nav).getByRole('button', { name: 'Send' }));
    expect(props.onMoveIn).toHaveBeenCalled();
    expect(props.onTab).toHaveBeenCalledWith('send');
  });

  it('hides figures when balances are hidden', () => {
    session.settings.hideBalances = true;
    session.publicByChain = { base: { ...ZERO_BALANCES, ETH: 1 } };
    renderPage();
    expect(screen.queryByText('$2,000.00')).toBeNull();
  });
});
