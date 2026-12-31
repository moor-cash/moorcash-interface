import { describe, expect, it } from 'vitest';

import type { LocalQuote, LocalSwapPlan } from '../src/private/localPool';
import { swapFeePaid, swapFeeParts, type Relay } from '../src/swap/privacy';

/** Which coin the relayers of a swap are paid in, and how much, as the form says it. */

const relay = {
  ...{ relay: 'network', native: 'SOL', fee: 0.002, feeFrom: 0.002 },
  ...{ auto: false, order: null, fallback: null },
} as unknown as Relay;
const quote = { amountOut: 1n, out: 1, swapFee: 0, route: null, paysRelayer: true };
const plan = {
  ...{ inRoute: true, ownFee: { fromPaid: 0, onTop: 0 }, notes: 1, merges: 0, mixesLabels: false },
  ...{ inProof: 1, followUps: 0, followUpSends: 0, change: 0, accountFee: 0 },
};
const parts = (q: Partial<LocalQuote>, p: Partial<LocalSwapPlan> | null, r = relay) =>
  swapFeeParts({
    ...{ relay: r, relayFee: 0.002, from: 'USDC' },
    quote: { ...quote, ...q },
    plan: p && { ...plan, ...p },
  });

describe('the relayers of a swap', () => {
  it('are paid in the coin sold where they take their fee out of it', () => {
    expect(parts({ relayerTakes: 0.21 }, {})).toEqual({
      swap: { amount: 0.21, token: 'USDC' },
      merges: null,
      later: null,
      inNative: 0,
    });
  });

  it('are said to be so before there is a plan, as when the balance is too small', () => {
    expect(parts({ relayerTakes: 0.21 }, null).swap).toEqual({ amount: 0.21, token: 'USDC' });
  });

  it('take less when the one drawn asks less than the form reckoned with', () => {
    const cheaper = { ...relay, fee: 0.001 };
    expect(parts({ relayerTakes: 0.2 }, {}, cheaper).swap.amount).toBeCloseTo(0.1, 12);
  });

  it('are paid by a note of the native coin for private sends after such a swap', () => {
    const { swap, later } = parts({ relayerTakes: 0.21 }, { followUps: 4, followUpSends: 2 });
    expect(swap).toEqual({ amount: 0.21, token: 'USDC' });
    expect(later).toEqual({ amount: 0.004, token: 'SOL' });
  });

  it('are paid in the coin sold for combining notes before it', () => {
    const { merges } = parts(
      { relayerTakes: 0.21 },
      { merges: 2, ownFee: { fromPaid: 0, onTop: 0.42 } },
    );
    expect(merges).toEqual({ amount: 0.42, token: 'USDC' });
  });

  it('are one figure in the history, of the coin that paid for the swap', () => {
    const paid = (from: string) =>
      swapFeePaid({
        ...{ relay, relayFee: 0.002, from },
        quote: { ...quote, relayerTakes: 0.21 },
        plan: { ...plan, merges: 1, followUpSends: 1, ownFee: { fromPaid: 0, onTop: 0.21 } },
      });
    expect(paid('USDC')).toEqual({ amount: 0.42, token: 'USDC' });
    expect(paid('SOL').token).toBe('SOL');
    expect(paid('SOL').amount).toBeCloseTo(0.422, 12);
  });

  it('are paid in the native coin everywhere else, and by the route where that does it', () => {
    const route = parts({}, { followUpSends: 1, merges: 2, ownFee: { fromPaid: 0, onTop: 4 } });
    expect(route.swap).toEqual({ amount: 0.004, token: 'SOL' });
    expect(route.merges).toEqual({ amount: 4, token: 'USDC' });
    expect(route.inNative).toBe(0);
    const note = parts({}, { inRoute: false, ownFee: null, merges: 1, accountFee: 0.003 });
    expect(note.swap.amount).toBeCloseTo(0.007, 12);
    expect(note.inNative).toBeCloseTo(0.007, 12);
  });
});
