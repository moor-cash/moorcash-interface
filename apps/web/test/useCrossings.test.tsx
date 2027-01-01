import { act, renderHook } from '@testing-library/react';
import { zeroHash, pad } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { endedText, useCrossings } from '../src/lib/useCrossings';
import { Chain, USDC, account } from './fakeCrossings';

const SALT = pad('0x1001');
const AGO = 3_600;
let [base, bnb] = [new Chain('base', 8453), new Chain('bnb', 56)];

/** One that an earlier visit sent from Base to BNB Chain. */
const leftBefore = () => {
  base.noted = [
    {
      crossing: {
        ...{ contract: '0x00000000000000000000000000000000000000Ac', toChain: 56, salt: SALT },
        ...{ takeToken: USDC, receiver: zeroHash },
      },
      ...{ token: USDC, amount: 100n, time: Math.floor(Date.now() / 1_000) - AGO },
    },
  ];
  base.used.add(account(SALT, 'departure'));
};
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(async () => {
  // Loaded before the clock stops, as a page would have it after a moment.
  await import('../src/private/crossings');
  vi.useFakeTimers();
  [base, bnb] = [new Chain('base', 8453), new Chain('bnb', 56)];
});
afterEach(() => vi.useRealTimers());

describe('swaps between the open networks', () => {
  it('finishes one that an earlier visit left on its way', async () => {
    leftBefore();
    bnb.give(account(SALT, 'arrival'), USDC, 97n);
    const ended = vi.fn();
    const engines = [base.engine(), bnb.engine()];
    const { result } = renderHook(() => useCrossings(engines, ended));
    await settle();
    await settle();
    expect(ended).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ from: 'base', to: 'bnb', end: 'arrived', amount: 96n }),
    ]);
    expect(result.current?.underWay).toEqual([]);
  });

  it('shows one under way, and puts it in when it comes', async () => {
    leftBefore();
    const ended = vi.fn();
    const engines = [base.engine(), bnb.engine()];
    const { result } = renderHook(() => useCrossings(engines, ended));
    await settle();
    await settle();
    expect(result.current?.underWay).toMatchObject([{ to: 'bnb', state: 'crossing' }]);
    bnb.give(account(SALT, 'arrival'), USDC, 97n);
    await settle(6_000);
    expect(ended).toHaveBeenCalledOnce();
    expect(result.current?.underWay).toEqual([]);
  });

  it('says nothing of one that ended long ago, and has the history read again', async () => {
    leftBefore();
    base.age(3 * 24 * 3_600);
    bnb.enter(account(SALT, 'arrival'), USDC, 97n);
    const ended = vi.fn();
    const engines = [base.engine(), bnb.engine()];
    renderHook(() => useCrossings(engines, ended));
    await settle();
    await settle();
    expect(ended).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ end: 'arrived', isOld: true }),
    ]);
  });

  it('has nothing to say while no balance is open', async () => {
    const { result } = renderHook(() => useCrossings([], vi.fn()));
    await settle();
    expect(result.current).toBeNull();
  });
});

describe('the notice when one ends', () => {
  const ended = { id: USDC, from: 'base', to: 'bnb', token: USDC, take: USDC } as const;
  const named = () => ({ token: 'USDC', decimals: 6 });
  it('says what came in, and where', () => {
    const one = { ...ended, end: 'arrived', got: USDC, amount: 97_250_000n } as const;
    expect(endedText(one, named, false)).toBe('97.25 USDC received on BNB Chain');
    expect(endedText(one, named, true)).toBe('Your swap received on BNB Chain');
  });
  it('says that the money is back', () => {
    const one = { ...ended, end: 'back', got: USDC, amount: 99_000_000n } as const;
    expect(endedText(one, named, false)).toBe(
      'The swap to BNB Chain didn’t go through. 99 USDC is back in your private balance on Base.',
    );
  });
});
