import { fireEvent, render, screen, within } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Session from '../src/lib/session';

const setChain = vi.hoisted(() => vi.fn(() => Promise.resolve(true)));
vi.mock('../src/lib/session', async (original) => {
  const real = await original<typeof Session>();
  return { ...real, useSession: () => ({ ...real.useSession(), chain: 'robinhood', setChain }) };
});

import { TokenSelect, type Across } from '../src/components/TokenSelect';
import { SessionProvider } from '../src/lib/session';

const onChange = vi.fn();
const onPick = vi.fn();
const show = (over: Partial<Across>) =>
  render(
    <LazyMotion features={domAnimation}>
      <SessionProvider>
        <TokenSelect
          label="Buy token"
          value="ETH"
          onChange={onChange}
          across={{ value: null, reaches: () => true, onPick, ...over }}
        />
      </SessionProvider>
    </LazyMotion>,
  );
const pickOnBase = async () => {
  fireEvent.click(screen.getByRole('button', { name: /^Buy token:/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Select a token' });
  fireEvent.click(within(dialog).getByRole('button', { name: /^Network:/ }));
  fireEvent.click(await within(dialog).findByRole('button', { name: 'Base' }));
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Search tokens' }), {
    target: { value: 'USDC' },
  });
  const [row] = await within(dialog).findAllByRole('button', { name: /USDC/ });
  fireEvent.click(row!);
};

beforeEach(() => {
  for (const f of [onChange, onPick, setChain]) f.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('offline'))),
  );
});

describe('a token of another network on the Buy side', () => {
  it('is bought there, with the app left where it is', async () => {
    show({});
    await pickOnBase();
    await vi.waitFor(() => expect(onPick).toHaveBeenCalledWith({ chain: 'base', symbol: 'USDC' }));
    expect(setChain).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('still takes the app along where no swap goes', async () => {
    show({ reaches: () => false });
    await pickOnBase();
    await vi.waitFor(() => expect(setChain).toHaveBeenCalledWith('base'));
    expect(onPick).not.toHaveBeenCalled();
  });

  it('shows the network it is on', () => {
    show({ value: { chain: 'base', symbol: 'USDC' } });
    expect(screen.getByRole('button', { name: /^Buy token: USDC.* on Base$/ })).toBeInTheDocument();
  });
});
