import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { alertOutside, arrivalText, watchPool, watchWallet } from '../src/lib/arrivals';
import type { ChainId } from '../src/lib/market';

let hidden = false;
beforeEach(() => {
  hidden = false;
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const pool = (chain: ChainId = 'base') => ({
  chain,
  watch: vi.fn(() => Promise.resolve(false)),
  isClosed: () => false,
  isSettling: vi.fn(() => false),
});

describe('watchPool', () => {
  it('reads on by itself and reports only what changed', async () => {
    const p = pool();
    const changed = vi.fn();
    const stop = watchPool(p, true, changed);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(p.watch).toHaveBeenCalledTimes(1);
    expect(changed).not.toHaveBeenCalled();
    p.watch.mockResolvedValueOnce(true);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(changed).toHaveBeenCalledTimes(1);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(p.watch).toHaveBeenCalledTimes(2);
  });

  it('asks less often for a network that is not on screen', async () => {
    const p = pool();
    const stop = watchPool(p, false, vi.fn());
    await vi.advanceTimersByTimeAsync(29_000);
    expect(p.watch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(p.watch).toHaveBeenCalledTimes(1);
    stop();
  });

  it('looks every second and a half while money waits to be spendable, whichever network is on screen', async () => {
    const p = pool('solana');
    const changed = vi.fn();
    const stop = watchPool(p, false, changed);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(p.watch).not.toHaveBeenCalled();
    // A payment in between, long before the next look was due.
    p.isSettling.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(p.watch).toHaveBeenCalledTimes(2);
    p.watch.mockImplementationOnce(() => {
      p.isSettling.mockReturnValue(false);
      return Promise.resolve(true);
    });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(changed).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(28_000);
    expect(p.watch).toHaveBeenCalledTimes(3);
    stop();
  });

  it('leaves a page out of sight at its slow pace, and a failing node its pauses', async () => {
    const p = pool('solana');
    p.isSettling.mockReturnValue(true);
    hidden = true;
    const stop = watchPool(p, true, vi.fn());
    await vi.advanceTimersByTimeAsync(29_000);
    expect(p.watch).not.toHaveBeenCalled();
    hidden = false;
    p.watch.mockRejectedValue(new Error('429'));
    await vi.advanceTimersByTimeAsync(31_000);
    expect(p.watch.mock.calls.length).toBeLessThan(7);
    stop();
  });

  it('backs off while a node fails, and keeps going', async () => {
    const p = pool();
    p.watch.mockRejectedValue(new Error('down'));
    const stop = watchPool(p, true, vi.fn());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(p.watch).toHaveBeenCalledTimes(3);
    stop();
  });

  it('looks at once when the user comes back to the page', async () => {
    const p = pool();
    hidden = true;
    const stop = watchPool(p, true, vi.fn());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(p.watch).not.toHaveBeenCalled();
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(p.watch).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe('watchWallet', () => {
  it('reads the balance on by itself, and at once when a wallet window gives the focus back', async () => {
    const read = vi.fn(() => Promise.resolve(1));
    const shown = vi.fn();
    const stop = watchWallet('robinhood', read, shown);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(shown.mock.calls).toEqual([[1]]);
    read.mockResolvedValue(2);
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(shown.mock.calls).toEqual([[1], [2]]);
    stop();
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps the last balance while the node is silent', async () => {
    const read = vi.fn(() => Promise.reject(new Error('down')));
    const shown = vi.fn();
    const stop = watchWallet('robinhood', read, shown);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(shown).not.toHaveBeenCalled();
    stop();
  });
});

describe('arrivalText', () => {
  const usdc = { amount: 5, token: 'USDC' };
  it('says what came in, and where when it is not the network on screen', () => {
    expect(arrivalText([usdc], 'base', 'base', false)).toBe('5 USDC received');
    expect(arrivalText([usdc], 'base', 'ethereum', false)).toBe('5 USDC received on Base');
    expect(arrivalText([usdc, usdc], 'base', 'base', false)).toBe('2 payments received');
    // Written as the balance writes it, and never as more than came in.
    const eth = { amount: 0.0299559, token: 'ETH' };
    expect(arrivalText([eth], 'base', 'base', false)).toBe('0.02995 ETH received');
  });
  it('keeps the amount out of sight when balances are hidden', () => {
    expect(arrivalText([usdc], 'base', 'base', true)).toBe('Payment received');
  });
});

describe('alertOutside', () => {
  const shown = vi.fn();
  class FakeNotification {
    static permission = 'granted';
    onclick = null;
    constructor(text: string) {
      shown(text);
    }
  }
  beforeEach(() => {
    shown.mockClear();
    FakeNotification.permission = 'granted';
    vi.stubGlobal('Notification', FakeNotification);
  });

  it('speaks up only when the user is not on the page', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    alertOutside('5 USDC received', 'a');
    expect(shown).not.toHaveBeenCalled();
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    alertOutside('5 USDC received', 'a');
    expect(shown).toHaveBeenCalledWith('5 USDC received');
  });

  it('stays quiet without permission', () => {
    FakeNotification.permission = 'denied';
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    alertOutside('5 USDC received', 'a');
    expect(shown).not.toHaveBeenCalled();
  });
});
