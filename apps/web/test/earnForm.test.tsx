import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { VaultFacts } from '../src/lib/earn';
import { EARN_VAULTS } from '../src/lib/earnVaults';
import { setPrices } from '../src/lib/market';

const vault = EARN_VAULTS[0]!;
const DAY = 86_400;
const at = (price: number): VaultFacts => ({
  now: { t: 100 * DAY, price },
  totalAssets: 1_000_000,
  past: [{ t: 93 * DAY, price: price * 0.9994 }],
  lending: null,
});

const HASH = `0x${'ab'.repeat(32)}`;
const pool = {
  chain: 'robinhood',
  feeFromAmount: false,
  spendable: vi.fn(() => 1000),
  quoteSwap: vi.fn(),
  planSwap: vi.fn(() => ({ merges: 0, ownFee: null, inRoute: false, notes: 1 })),
  swap: vi.fn(),
  swaps: vi.fn(() => [] as object[]),
  receipt: () => Promise.resolve({ block: 5n, gas: 0 }),
  head: () => Promise.resolve(5n),
  hasScanned: () => true,
};
const session = {
  chain: 'robinhood',
  walletAddress: null,
  walletShort: '0x12…34',
  privateBalance: {} as Record<string, number>,
  settings: { slippage: 0.5, relay: 'self', relayerId: 'auto' },
  localPool: pool as typeof pool | null,
  syncLocal: () => Promise.resolve(0),
  refreshBalance: () => undefined,
  record: () => undefined,
  annotate: () => undefined,
  expectArrival: () => undefined,
  notify: vi.fn(),
};
vi.mock('../src/lib/session', () => ({
  useSession: () => session,
  useMask: () => (text: string) => text,
}));
vi.mock('../src/lib/pool', () => ({ usePoolLive: () => true }));

const { EarnForm } = await import('../src/earn/EarnForm');

const onBack = vi.fn();
const form = (mode: 'deposit' | 'withdraw', price = 1) => (
  <EarnForm
    vault={vault}
    facts={at(price)}
    mode={mode}
    busyRef={{ current: false }}
    onBack={onBack}
    onClose={() => undefined}
  />
);
const soldLast = () => pool.quoteSwap.mock.calls.at(-1)![2] as string;
const confirmButton = (name: string) =>
  waitFor(() => {
    const button = screen.getByRole('button', { name });
    expect(button).toBeEnabled();
    return button;
  });

beforeEach(() => {
  vi.clearAllMocks();
  setPrices({ USDG: 1, ETH: 3000 });
  session.localPool = pool;
  session.privateBalance = { steakUSDG: 0.997999 };
  pool.quoteSwap.mockResolvedValue({ out: 0.996003, amountOut: 996_003n, route: vault.name });
  pool.swap.mockResolvedValue({ txHash: HASH, relayer: null });
  pool.swaps.mockReturnValue([]);
});

describe('a withdrawal from Earn', () => {
  it('never rounds a small deposit up, and shows the fee in what arrives', async () => {
    render(form('withdraw'));
    expect(screen.getByText('0.9979 USDG deposited')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Max' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    await confirmButton('Confirm withdrawal');
    expect(screen.getByText('0.997999 USDG')).toBeInTheDocument();
    expect(screen.getByText('0.996003 USDG')).toBeInTheDocument();
  });

  it('still takes every share with Max after the share price moved on', async () => {
    const { rerender } = render(form('withdraw'));
    fireEvent.click(screen.getByRole('button', { name: 'Max' }));
    rerender(form('withdraw', 1.001));
    await waitFor(() => expect(pool.quoteSwap).toHaveBeenCalled());
    expect(Number(soldLast())).toBe(0.997999);
  });

  it('takes only what is typed once the amount is edited after Max', async () => {
    render(form('withdraw'));
    fireEvent.click(screen.getByRole('button', { name: 'Max' }));
    fireEvent.change(screen.getByLabelText('Amount in USDG'), { target: { value: '0.5' } });
    await waitFor(() => expect(pool.quoteSwap).toHaveBeenCalled());
    expect(Number(soldLast())).toBe(0.5);
  });

  it('names its own amount, not that of another swap the scan found meanwhile', async () => {
    pool.swaps.mockReturnValue([{ id: 'other', hash: `0x${'cd'.repeat(32)}`, amountOut: 4.97 }]);
    render(form('withdraw'));
    fireEvent.click(screen.getByRole('button', { name: 'Max' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    fireEvent.click(await confirmButton('Confirm withdrawal'));
    await waitFor(
      () => expect(session.notify).toHaveBeenCalledWith('Withdrew about 0.996 USDG from Earn.'),
      { timeout: 5000 },
    );
  });
});

describe('what an Earn form shows once it is through', () => {
  const finish = async (mode: 'deposit' | 'withdraw', title: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Max' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    fireEvent.click(
      await confirmButton(mode === 'deposit' ? 'Confirm deposit' : 'Confirm withdrawal'),
    );
    return screen.findByRole('heading', { name: title }, { timeout: 5000 });
  };
  const row = (label: string) => screen.getByText(label).closest('div')!.lastElementChild;

  it('sums a deposit up: what went in, what is there now, and its transaction', async () => {
    session.privateBalance = { USDG: 100, steakUSDG: 50 };
    pool.quoteSwap.mockResolvedValue({ out: 99.8, amountOut: 10n, route: vault.name });
    pool.swap.mockResolvedValue({
      txHash: HASH,
      relayer: '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc',
    });
    render(form('deposit'));
    expect(await finish('deposit', 'Deposit complete')).toBeInTheDocument();
    expect(screen.getByText(/^100 USDG now earns interest$/)).toBeInTheDocument();
    expect(row('Your deposit')).toHaveTextContent('$149.80');
    expect(row('Sent by')).toHaveTextContent('Relayer 0x9965…A4dc');
    expect(screen.getByRole('link', { name: /^Transaction 0xabab…abab/ })).toHaveAttribute(
      'href',
      expect.stringContaining(HASH),
    );
    expect(session.notify).toHaveBeenCalledWith('Deposited 100 USDG to Earn.');
    expect(onBack).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'View deposit' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('sums a withdrawal up with what arrived, and says when nothing is left', async () => {
    pool.swaps.mockReturnValue([{ id: 'mine', hash: HASH, amountOut: 0.995 }]);
    render(form('withdraw'));
    expect(await finish('withdraw', 'Withdrawal complete')).toBeInTheDocument();
    expect(screen.getByText(/^0.995 USDG is in your private balance$/)).toBeInTheDocument();
    expect(row('Still deposited')).toHaveTextContent('$0.00');
    expect(row('Sent by')).toHaveTextContent('Your wallet');
    expect(screen.getByRole('button', { name: 'View vault' })).toBeInTheDocument();
  });
});

describe('an Earn form', () => {
  it('asks again when the vault could not be read and its button is pressed', async () => {
    pool.quoteSwap.mockRejectedValueOnce(new Error('rate limited'));
    render(form('withdraw'));
    fireEvent.click(screen.getByRole('button', { name: 'Max' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    fireEvent.click(await confirmButton('Couldn’t read the vault. Try again'));
    await confirmButton('Confirm withdrawal');
    expect(pool.swap).not.toHaveBeenCalled();
  });

  it('gets the price by itself once a lost connection is back', async () => {
    const lost = Object.assign(new Error('gone'), { name: 'HttpRequestError' });
    pool.quoteSwap.mockRejectedValueOnce(lost);
    render(form('withdraw'));
    fireEvent.click(screen.getByRole('button', { name: 'Max' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    await screen.findByRole('button', { name: 'Waiting for the network…' });
    // The browser says the connection is back, and nobody presses anything.
    window.dispatchEvent(new Event('online'));
    await confirmButton('Confirm withdrawal');
  });

  it('goes back to the vault when the private balance locks', () => {
    const { rerender } = render(form('withdraw'));
    expect(onBack).not.toHaveBeenCalled();
    session.localPool = null;
    rerender(form('withdraw'));
    expect(onBack).toHaveBeenCalled();
  });

  it('says in a toast that it failed when its dialog is already closed', async () => {
    let fail = (_: Error) => undefined as void;
    pool.swap.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    const { unmount } = render(form('withdraw'));
    fireEvent.click(screen.getByRole('button', { name: 'Max' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    fireEvent.click(await confirmButton('Confirm withdrawal'));
    await waitFor(() => expect(pool.swap).toHaveBeenCalled());
    unmount();
    fail(new Error('No relayer took it.'));
    await waitFor(() =>
      expect(session.notify).toHaveBeenCalledWith('No relayer took it.', 'error'),
    );
  });
});
