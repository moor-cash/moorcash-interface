import type { Hex } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import { lastSteps } from '../src/private/lastSteps';
import type { KeptStep, LeaveSteps } from '../src/private/lastSteps';
import { FeesTooHighError } from '../src/private/refusals';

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
const left = (leave: LeaveSteps, onKept = vi.fn(), isOver = () => false) =>
  lastSteps(() => Promise.resolve({ arrival: leave }), { onKept, isOver, waits: [0] });

describe('the last steps of a swap that are left with the relayer', () => {
  it('let the page be closed once they are there for a dearer network too', async () => {
    const { asked, leave } = rounds();
    const onKept = vi.fn();
    const steps = left(leave, onKept);
    await settle();
    expect(steps.has('arrival')).toBe('soon');
    expect(steps.has('departure')).toBe(null);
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
    left(leave, onKept);
    await settle();
    asked[0]!.resolve([step]);
    await settle();
    asked[1]!.reject(new FeesTooHighError());
    await settle();
    expect(onKept).not.toHaveBeenCalled();
    expect(asked).toHaveLength(2);
  });

  it('are offered again after an answer that was missed', async () => {
    const { asked, leave } = rounds();
    const onKept = vi.fn();
    const steps = left(leave, onKept);
    await settle();
    asked[0]!.reject(new Error('it does not answer'));
    await settle();
    // Money that is there by now is not kept waiting for the relayer.
    expect(steps.has('arrival')).toBe(null);
    await expect.poll(() => asked.length).toBe(2);
    asked[1]!.resolve([step]);
    await settle();
    expect(steps.has('arrival')).toBe('kept');
    asked[2]!.resolve([step]);
    await settle();
    expect(onKept).toHaveBeenCalledOnce();
  });

  it('wait for what the chain says of the order, and ask it again', async () => {
    const find = vi.fn<Parameters<typeof lastSteps>[0]>();
    find.mockRejectedValueOnce(new Error('no node answers'));
    find.mockResolvedValue({ departure: () => Promise.resolve([step]) });
    const steps = lastSteps(find, { onKept: vi.fn(), isOver: () => false, waits: [0] });
    await expect.poll(() => steps.has('departure')).toBe('kept');
    expect(steps.has('arrival')).toBe(null);
  });

  it('are not offered any more once the swap is over', async () => {
    const { asked, leave } = rounds();
    let isOver = false;
    left(leave, vi.fn(), () => isOver);
    await settle();
    isOver = true;
    asked[0]!.reject(new Error('it does not answer'));
    await settle();
    await settle();
    expect(asked).toHaveLength(1);
  });
});
