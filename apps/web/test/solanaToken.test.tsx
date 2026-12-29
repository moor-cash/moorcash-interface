import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TokenSelect } from '../src/components/TokenSelect';
import { BridgeRefusal, SOL, SOLANA_USDC, type BridgeToken } from '../src/lib/bridge';

const setChain = vi.hoisted(() => vi.fn(() => Promise.resolve(true)));
vi.mock('../src/lib/session', () => ({
  useSession: () => ({
    chain: 'robinhood',
    setChain,
    settings: { hideBalances: false, rpc: '' },
    connected: true,
    publicByChain: {},
    privateByChain: { robinhood: { ETH: 2 } },
    allLoading: false,
    loadAllChains: vi.fn(),
  }),
}));

const BONK: BridgeToken = {
  mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  symbol: 'Bonk',
  name: 'Bonk',
  decimals: 5,
};
const onPick = vi.fn();
const onChange = vi.fn();
const lookUp = vi.fn((mint: string) =>
  mint === BONK.mint
    ? Promise.resolve(BONK)
    : Promise.reject(new BridgeRefusal('That is not a token on Solana')),
);

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('offline'))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function open(value: BridgeToken | null = null, buys = true) {
  render(
    <TokenSelect
      value="USDG"
      onChange={onChange}
      label="Buy token"
      held="private"
      empty={!value}
      {...(buys && { onSolana: { value, lookUp, onPick } })}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /^Buy token/ }));
  return screen.getByRole('dialog', { name: 'Select a token' });
}
const search = (dialog: HTMLElement, value: string) =>
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Search tokens' }), {
    target: { value },
  });
const rowsAfter = (dialog: HTMLElement, heading: string) => {
  const all = [...within(dialog).getByRole('list', { name: 'Buy token' }).children];
  const from = all.findIndex((li) => li.textContent === heading);
  const rest = all.slice(from + 1);
  const to = rest.findIndex((li) => li.className.includes('heading'));
  return (to < 0 ? rest : rest.slice(0, to)).map((li) => li.textContent);
};

describe('tokens on Solana in the token picker', () => {
  it('stand under a heading of their own and are picked without changing the network', async () => {
    const dialog = open();
    expect(rowsAfter(dialog, 'On Solana')).toEqual([
      expect.stringContaining('SOL'),
      expect.stringContaining('EPjFWd...Dt1v'),
    ]);

    fireEvent.click(within(dialog).getByRole('button', { name: /^Solana\s*SOL/ }));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(SOL));
    expect(onChange).not.toHaveBeenCalled();
    expect(setChain).not.toHaveBeenCalled();
  });

  it('are what the network menu narrows the list to', () => {
    const dialog = open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Network: All networks' }));
    fireEvent.click(
      within(within(dialog).getByRole('group', { name: 'Network' })).getByText('Solana'),
    );
    expect(rowsAfter(dialog, 'On Solana')).toHaveLength(2);
    expect(within(dialog).queryByText('Your private balance')).toBeNull();
  });

  it('are found by symbol and by address', async () => {
    const dialog = open();
    search(dialog, 'sol');
    expect(await within(dialog).findByText('Search results')).toBeInTheDocument();
    expect(rowsAfter(dialog, 'Search results')[0]).toMatch(/^Solana\s*SOL/);

    search(dialog, BONK.mint);
    fireEvent.click(await within(dialog).findByRole('button', { name: /^Bonk/ }));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(BONK));
  });

  it('take a listed one by its address without asking anybody', async () => {
    const dialog = open();
    search(dialog, SOLANA_USDC.mint);
    fireEvent.click(await within(dialog).findByRole('button', { name: /USDC/ }));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(SOLANA_USDC));
    expect(lookUp).not.toHaveBeenCalled();
  });

  it('say what is wrong with an address that is no token', async () => {
    const dialog = open();
    search(dialog, '7xDFzvdtEFAxepHToWKJjTaXwk2kZYFh4sjUsVkaQisS');
    expect(await within(dialog).findByText('That is not a token on Solana.')).toBeInTheDocument();
  });

  it('show on the button once picked, and stay in the list when Moor does not list them', () => {
    const dialog = open(BONK);
    expect(screen.getByRole('button', { name: 'Buy token: Bonk on Solana' })).toBeInTheDocument();
    const bonk = within(dialog).getByRole('button', { name: /^Bonk/ });
    expect(bonk).toHaveAttribute('aria-current', 'true');
    expect(within(dialog).getAllByRole('button', { current: true })).toEqual([bonk]);
  });

  it('are left out where nothing can be bought there', () => {
    const dialog = open(null, false);
    expect(within(dialog).queryByText('On Solana')).toBeNull();
    search(dialog, 'sol');
    expect(within(dialog).queryByRole('button', { name: /^Solana\s*SOL/ })).toBeNull();
  });
});
