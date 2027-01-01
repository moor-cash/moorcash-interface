import type { Hex } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import { lastSteps } from '../src/private/lastSteps';
import type { KeptStep } from '../src/private/lastSteps';

const COIN: Hex = '0xc0';
const step: KeptStep = { token: COIN, amount: 5n, ran: () => Promise.resolve(false) };

/** The rounds of one end, each of which the relayer takes or refuses when the test says so. */
const rounds = () => {
  const asked: { resolve: (kept: KeptStep[]) => void; reject: (error: Error) => void }[] = [];
  return {
    asked,
    leave: () =>
      new Promise<KeptStep[]>((resolve, reject) => {
        asked.push({ resolve, reject });
      }),
  };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the last steps of a swap that are left with the relayer', () => {
  it('let the page be closed once they are there for a dearer network too', async () => {
    const { asked, leave } = rounds();
    const onKept = vi.fn();
    const steps = lastSteps({ arrival: leave }, onKept);
    expect(steps.has('arrival')).toBe('soon');
    asked[0]!.resolve([step]);
    await settle();
    expect(steps.has('arrival')).toBe('kept');
    // Somebody who closes it now could find the swap standing still when the gas gets dearer.
    expect(onKept).not.toHaveBeenCalled();
    asked[1]!.resolve([step]);
    await settle();
    expect(onKept).toHaveBeenCalledOnce();
    asked[2]!.resolve([step]);
    await settle();
    expect(onKept).toHaveBeenCalledOnce();
  });

  it('say nothing when the relayer has only those for the fee of now', async () => {
    const { asked, leave } = rounds();
    const onKept = vi.fn();
    lastSteps({ arrival: leave }, onKept);
    asked[0]!.resolve([step]);
    await settle();
    asked[1]!.reject(new Error('it does not answer'));
    await settle();
    expect(onKept).not.toHaveBeenCalled();
  });
});
