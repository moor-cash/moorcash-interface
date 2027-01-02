import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { domAnimation, LazyMotion } from 'motion/react';
import { pad } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Market from '../src/lib/market';
import type * as Privacy from '../src/swap/privacy';

const TAKE = pad('0xdc');
const FRIEND = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const at = vi.hoisted(() => {
  const there: Record<string, Record<string, number>> = {};
  const coming: string[] = [];
  /** Who sends it and for how much, over what the page would find. */
  const sender: object = {};
  return {
    open: true,
    relay: 'self',
    sender,
    there,
    coming,
    quote: vi.fn(),
    swap: vi.fn(),
    proveAhead: vi.fn(),
    lookAgain: vi.fn(),
    readChains: vi.fn(),
    setChain: vi.fn(),
    notify: vi.fn(),
    record: vi.fn(),
  };
});
const pool = vi.hoisted(() => ({
  chain: 'robinhood',
  planWithdraw: () => ({ merges: 0, ownFee: null }),
  spends: (_: string, amount: string) => BigInt(Math.round(Number(amount) * 1e6)) * 10n ** 12n,
  relayFeeUnits: () => 0n,
  spendable: () => 2,
  readRecipient: () => Promise.resolve(null),
  feeFromAmount: true,
}));
vi.mock('../src/lib/session', () => {
  const session = {
    ...{ chain: 'robinhood', connected: true, payer: '0x1', payerShort: '0x1', evmAddress: '' },
    ...{ privateBalance: { ETH: 2 }, arriving: [] },
    get privateByChain() {
      return at.there;
    },
    get comingChains() {
      return at.coming;
    },
    settings: {
      ...{ slippage: 0.005, relayerId: 'auto' },
      get relay() {
        return at.relay;
      },
    },
    ...{ setChain: at.setChain, notify: at.notify, readChains: at.readChains },
    localPool: pool,
    openPools: [pool, { ...pool, chain: 'base' }],
    crossings: {
      ...{ underWay: [], lookAgain: at.lookAgain },
      swaps: {
        ...{ quote: at.quote, swap: at.swap, isOpen: () => at.open },
        ...{ proveAhead: at.proveAhead, dropAhead: () => undefined },
        written: () => ({ take: TAKE, decimals: 6 }),
        wordOf: (_: string, address: string) => pad(address.toLowerCase() as `0x${string}`),
      },
    },
  };
  return { useSession: () => session, useMask: () => (text: string) => text };
});
vi.mock('../src/lib/pool', () => ({ usePoolLive: () => true }));
vi.mock('../src/lib/market', async (importOriginal) => ({
  ...(await importOriginal<typeof Market>()),
  poolLive: () => true,
}));
vi.mock('../src/lib/localAction', () => ({
  localToken: (s: string) => s,
  relayerFeeFacts: () => ({}),
  useProvingFiles: () => undefined,
  useLocalAction: () => ({
    pool,
    feeAsk: null,
    relayFor: () => null,
    run: async (go: (p: unknown) => Promise<unknown>, entry: unknown) => {
      at.record(entry);
      await go(pool);
    },
  }),
}));

vi.mock('../src/swap/privacy', async (importOriginal) => {
  const real = await importOriginal<typeof Privacy>();
  return {
    ...real,
    useRelay: () => ({ ...real.useRelay(), ...at.sender }),
    useFeePricing: () => false,
  };
});

import { PRICE } from '../src/lib/market';
import { CrossingSwap } from '../src/swap/CrossingSwap';

const QUOTE = {
  agreed: { bridge: 'mayan', arrives: 2_990_000_000n, least: 2_970_000_000n, seconds: 40 },
  gets: 2_980_000_000n,
  least: 2_960_000_000n,
};
const DONE = { txHash: '0x2', relayer: null, id: TAKE, got: TAKE, amount: 2_981_500_000n };
const to = { chain: 'base', symbol: 'USDC' } as const;
const show = () =>
  render(
    <LazyMotion features={domAnimation}>
      <CrossingSwap
        to={to}
        across={{ value: to, reaches: () => true, onPick: vi.fn() }}
        onLeave={vi.fn()}
      />
    </LazyMotion>,
  );
const sell = () =>
  fireEvent.change(screen.getByRole('textbox', { name: 'Sell amount' }), {
    target: { value: '1' },
  });
const press = async () => {
  const button = await screen.findByRole('button', { name: 'Swap' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => expect(at.swap).toHaveBeenCalled());
};
const toWallet = () => fireEvent.click(screen.getByRole('switch', { name: /Send to a wallet/ }));

beforeEach(() => {
  [at.record, at.notify, at.quote, at.swap, at.setChain, at.readChains].forEach((f) =>
    f.mockReset(),
  );
  [at.lookAgain, at.proveAhead].forEach((f) => f.mockReset());
  at.open = true;
  at.relay = 'self';
  at.sender = {};
  [at.there, at.coming] = [{}, []];
  at.quote.mockResolvedValue(QUOTE);
  at.swap.mockResolvedValue({ ...DONE, state: 'arrived' });
  Object.assign(PRICE, { ETH: 3_000, USDC: 1 });
});

describe('a swap to another network', () => {
  it('has its withdrawal proved while the price is still being asked for', async () => {
    at.quote.mockReturnValue(new Promise(() => undefined));
    show();
    sell();
    await waitFor(() => expect(at.proveAhead).toHaveBeenCalled());
    const leaving = { from: 'robinhood', to: 'base', token: 'ETH', amount: 10n ** 18n, take: TAKE };
    expect(at.proveAhead.mock.calls).toEqual([[leaving]]);
  });

  it('has nothing proved for an address that is still to be typed', async () => {
    show();
    toWallet();
    sell();
    expect(await screen.findByText(/Fee \$/)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(at.proveAhead).not.toHaveBeenCalled();
  });

  it('shows what ends up in the private balance there, and what all of it costs', async () => {
    show();
    sell();
    expect(await screen.findByText(/Fee \$20/)).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Buy amount' })).toHaveTextContent('2,980');
    fireEvent.click(document.querySelector('.tsum__toggle')!);
    expect(screen.getByText('Mayan')).toBeInTheDocument();
  });

  it('says that the way was paid for when nobody knows what a coin is worth', async () => {
    PRICE.USDC = undefined;
    show();
    sell();
    expect(await screen.findByText(/^Moor fee \$/)).toBeInTheDocument();
    fireEvent.click(document.querySelector('.tsum__toggle')!);
    expect(document.querySelector('.sdetails')).toHaveTextContent(
      /Relayers and bridge.*Already taken off/,
    );
  });

  it('never costs less than Moor’s own fees, also when the prices of two coins do not quite agree', async () => {
    PRICE.ETH = 2_970;
    show();
    sell();
    expect(await screen.findByText('Fee $8.93')).toBeInTheDocument();
  });

  it('counts the relayer that carries it out of here, also when the prices do not quite agree', async () => {
    PRICE.ETH = 2_970;
    at.sender = { relay: 'network', fee: 0.01, feeFrom: 0.01 };
    show();
    sell();
    // Moor's two fees and 0.01 ETH for the relayer.
    const fee = await screen.findByText(/^Fee \$/);
    expect(Number(fee.textContent.slice(5))).toBeCloseTo(8.89 + 29.7, 1);
  });

  it('keeps to the amount its price was for until there is a new one', async () => {
    show();
    sell();
    expect(await screen.findByText('Fee $20.00')).toBeInTheDocument();
    at.quote.mockReturnValue(new Promise(() => undefined));
    fireEvent.change(screen.getByRole('textbox', { name: 'Sell amount' }), {
      target: { value: '0.5' },
    });
    await waitFor(() => expect(at.quote).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Fee $20.00')).toBeInTheDocument();
  });

  it('shows what the private balance there holds already', () => {
    at.there = { base: { USDC: 12.5 } };
    show();
    expect(screen.getByText('12.5 USDC')).toBeInTheDocument();
    // What is paid out to a wallet does not add to it.
    toWallet();
    expect(screen.queryByText('12.5 USDC')).toBeNull();
  });

  it('waits for the balance there, and claims none that was not read', () => {
    at.coming = ['base'];
    const { unmount } = show();
    expect(screen.getByRole('img', { name: 'Loading' })).toBeInTheDocument();
    unmount();
    at.coming = [];
    show();
    expect(screen.queryByRole('img', { name: 'Loading' })).toBeNull();
    expect(screen.queryByText('0 USDC')).toBeNull();
  });

  it('can be made at the first price, before every bridge has answered', async () => {
    at.quote.mockImplementation((_: unknown, __: unknown, onFirst: (q: typeof QUOTE) => void) => {
      onFirst(QUOTE);
      return new Promise(() => undefined);
    });
    show();
    sell();
    await press();
    expect(at.swap.mock.calls[0]![0]).toMatchObject({ agreed: QUOTE.agreed });
  });

  it('goes into the private balance there unless told otherwise', async () => {
    show();
    sell();
    await press();
    expect(at.swap.mock.calls[0]![0]).toEqual({
      ...{ from: 'robinhood', to: 'base', token: 'ETH', amount: 10n ** 18n, take: TAKE },
      ...{ takeDecimals: 6, slippage: 0.005, agreed: QUOTE.agreed },
    });
    await waitFor(() =>
      expect(at.notify).toHaveBeenCalledWith(
        'Swapped 1 ETH for 2,981.5 USDC, now in your private balance on Base.',
      ),
    );
    expect(at.readChains).toHaveBeenCalledWith('base');
  });

  it('pays a wallet there when asked to', async () => {
    show();
    sell();
    toWallet();
    expect(await screen.findByRole('button', { name: 'Add a wallet' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'To wallet' }), {
      target: { value: FRIEND },
    });
    await press();
    expect(at.swap.mock.calls[0]![0]).toMatchObject({
      receiver: pad(FRIEND.toLowerCase() as `0x${string}`),
    });
    // Nothing on this network tells how much reached a wallet on the other, so the history is told here.
    expect(at.record.mock.calls[0]![0]).toMatchObject({
      received: { amount: 2981.5, symbol: 'USDC', usd: 2981.5 },
    });
  });

  it('does not keep anyone waiting for a bridge that is slow', async () => {
    at.swap.mockResolvedValue({ ...DONE, state: 'crossing' });
    show();
    sell();
    await press();
    await waitFor(() => expect(at.notify).toHaveBeenCalled());
    expect(at.notify.mock.calls[0]![0]).toContain('on its way to your private balance on Base');
    // It is not there yet, so its amount is an estimate.
    expect(at.notify.mock.calls[0]![0]).toContain('for about 2,981.5 USDC');
    expect(at.lookAgain).toHaveBeenCalled();
  });

  it('asks before the page is closed only until the relayer has the rest', async () => {
    const isAsked = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    let end!: (done: object) => void;
    at.swap.mockReturnValue(new Promise((resolve) => (end = resolve)));
    show();
    sell();
    expect(isAsked()).toBe(false);
    await press();
    expect(isAsked()).toBe(true);
    const onKept = at.swap.mock.calls[0]![3] as () => void;
    onKept();
    expect(isAsked()).toBe(false);
    end({ ...DONE, state: 'arrived' });
    await waitFor(() => expect(at.notify).toHaveBeenCalled());
  });

  it('does not ask any more once the swap has failed', async () => {
    at.swap.mockRejectedValue(new Error('no'));
    show();
    sell();
    await press();
    await waitFor(() =>
      expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true),
    );
  });

  it('shows the new price at once when the old one is gone', async () => {
    at.swap.mockRejectedValue(new Error('The price moved. Check the new one and try again.'));
    show();
    sell();
    await screen.findByText('Fee $20.00');
    at.quote.mockResolvedValue({ ...QUOTE, gets: 2_950_000_000n });
    await press();
    expect(await screen.findByText('Fee $50.00')).toBeInTheDocument();
    expect(screen.getByText(/^The price moved/)).toBeInTheDocument();
  });

  it('says so when the money came back', async () => {
    at.swap.mockResolvedValue({ ...DONE, state: 'back' });
    show();
    sell();
    await press();
    expect(await screen.findByText(/didn’t go through/)).toBeInTheDocument();
    expect(at.notify).not.toHaveBeenCalled();
  });

  it('waits for the balance on the other network to open', async () => {
    at.open = false;
    show();
    sell();
    const button = await screen.findByRole('button', { name: 'Opening your balance on Base…' });
    expect(button).toBeDisabled();
    expect(at.quote).not.toHaveBeenCalled();
  });

  it('says it when no bridge goes there', async () => {
    at.quote.mockResolvedValue(null);
    show();
    sell();
    expect(
      await screen.findByRole('button', { name: 'No bridge takes this swap now' }),
    ).toBeDisabled();
  });

  it('says who will be seen as the sender when no relayer can take it', async () => {
    at.relay = 'network';
    show();
    sell();
    expect(await screen.findByText(/No relayer: anyone can see 0x1 sent it/)).toBeInTheDocument();
  });

  it('warns when the fees eat a good part of a small amount', async () => {
    at.quote.mockResolvedValue({ ...QUOTE, gets: 2_400_000_000n });
    show();
    sell();
    expect(await screen.findByText(/about 20% less/)).toBeInTheDocument();
  });

  it('turns around to the other network', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Switch tokens' }));
    expect(at.setChain).toHaveBeenCalledWith('base');
  });
});
