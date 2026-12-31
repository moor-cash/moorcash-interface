import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TokenSelect } from '../src/components/TokenSelect';
import { tokenAddressText } from '../src/lib/addressText';
import type { FoundToken } from '../src/lib/tokenLookup';
import { addCustomToken, customTokens, removeCustomToken } from '../src/lib/tokens';

/** A coin of Solana pasted into the token picker, where the private balance itself can hold it. */

const setChain = vi.hoisted(() => vi.fn(() => Promise.resolve(true)));
const session = vi.hoisted(() => ({ chain: 'solana' }));
vi.mock('../src/lib/solanaChain', async () => {
  const { CHAIN } = await import('./fakeSolanaChain');
  return { SOLANA_MAINNET: 101, SOLANA_CHAIN: CHAIN };
});
vi.mock('../src/lib/session', () => ({
  useSession: () => ({
    chain: session.chain,
    setChain,
    settings: { hideBalances: false, rpc: '' },
    connected: true,
    publicByChain: {},
    privateByChain: {},
    allLoading: false,
    loadAllChains: vi.fn(),
  }),
}));
const lookUpCoin = vi.hoisted(() => vi.fn<(address: string) => Promise<FoundToken | null>>());
vi.mock('../src/lib/solanaCoins', () => ({ lookUpCoin }));

/** The app keeps what it read of an address for the visit, so each test has a coin of its own. */
let mint: `0x${string}`;
let written: string;
let made = 0;
const program = `0x${'06'.repeat(32)}` as const;
const coin = (): FoundToken => ({
  ...{ address: mint, symbol: 'POPCAT', name: 'Popcat', decimals: 9 },
  ...{ program, isThin: false },
});
const onChange = vi.fn();

beforeEach(() => {
  session.chain = 'solana';
  mint = `0x${(0x5d + ++made).toString(16).repeat(32)}`;
  written = tokenAddressText(mint);
  lookUpCoin.mockResolvedValue(coin());
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('offline'))),
  );
});
afterEach(() => {
  removeCustomToken('solana', mint);
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function paste(address: string, open = false) {
  if (!open) {
    render(<TokenSelect value="SOL" onChange={onChange} label="Buy token" held="private" />);
    fireEvent.click(screen.getByRole('button', { name: /^Buy token/ }));
  }
  const dialog = screen.getByRole('dialog', { name: 'Select a token' });
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Search tokens' }), {
    target: { value: address },
  });
  return dialog;
}

describe('a coin of Solana pasted into the picker', () => {
  it('is shown by its name and address, and is added once the person has checked it', async () => {
    const dialog = paste(` ${written} `);
    const row = await within(dialog).findByRole('button', { name: /Popcat/ });
    expect(row.textContent).toContain(written.slice(0, 6));
    expect(customTokens('solana')).toEqual([]);
    fireEvent.click(row);
    const check = await screen.findByRole('dialog', { name: 'Check this token' });
    expect(check.textContent).toContain(written);
    expect(check.textContent).not.toContain('0x');
    fireEvent.click(within(check).getByRole('button', { name: 'Continue' }));
    const label = `POPCAT·${written.slice(0, 4)}`;
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(label));
    expect(customTokens('solana')).toEqual([
      { label, symbol: 'POPCAT', name: 'Popcat', address: mint, decimals: 9, program },
    ]);
  });

  it('cannot be picked when its pools are too small, and the picker says why', async () => {
    lookUpCoin.mockResolvedValue({ ...coin(), isThin: true });
    const dialog = paste(written);
    expect(
      await within(dialog).findByText(/POPCAT doesn’t have enough liquidity to swap here/),
    ).toBeDefined();
    expect(within(dialog).queryByRole('button', { name: /Popcat/ })).toBeNull();
    // Another try asks again.
    lookUpCoin.mockResolvedValue(coin());
    paste('', true);
    await waitFor(() => expect(within(dialog).queryByText(/enough liquidity/)).toBeNull());
    paste(written, true);
    expect(await within(dialog).findByRole('button', { name: /Popcat/ })).toBeDefined();
  });

  it('is found from another network too, and picking it goes to Solana', async () => {
    session.chain = 'robinhood';
    const dialog = paste(written);
    fireEvent.click(await within(dialog).findByRole('button', { name: /Popcat/ }));
    const check = await screen.findByRole('dialog', { name: 'Check this token' });
    fireEvent.click(within(check).getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(setChain).toHaveBeenCalledWith('solana'));
  });

  it('is said not to be there when it is no token, and unread when nobody answers', async () => {
    lookUpCoin.mockResolvedValue(null);
    const dialog = paste(written);
    expect(await within(dialog).findByText(/No token at this address on Solana/)).toBeDefined();
    lookUpCoin.mockRejectedValue(new Error('down'));
    const other = tokenAddressText(`0x${'7e'.repeat(32)}`);
    paste(other, true);
    expect(await within(dialog).findByText(/Solana didn’t answer/)).toBeDefined();
  });

  it('picks SOL itself for the address of wrapped SOL, and adds nothing', async () => {
    const wrapped = '0x069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f00000000001';
    lookUpCoin.mockResolvedValue({ address: wrapped, symbol: 'SOL', name: 'Solana', decimals: 9 });
    expect(tokenAddressText(wrapped)).toBe('So11111111111111111111111111111111111111112');
    const dialog = paste(tokenAddressText(wrapped));
    fireEvent.click(await within(dialog).findByRole('button', { name: /Solana/ }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('SOL'));
    expect(customTokens('solana')).toEqual([]);
  });

  it('says its address on the button the way Solana writes it', () => {
    const { label } = addCustomToken('solana', {
      ...{ label: `POPCAT·${written.slice(0, 4)}`, symbol: 'POPCAT', name: 'Popcat' },
      ...{ address: mint, decimals: 9, program },
    });
    render(<TokenSelect value={label} onChange={onChange} label="Buy token" held="private" />);
    expect(screen.getByRole('button', { name: /^Buy token/ }).title).toBe(written);
  });
});
