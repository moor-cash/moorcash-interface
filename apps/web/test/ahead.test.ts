import type { PreparedTransaction } from '@moor/shielded';
import { describe, expect, it, vi } from 'vitest';

import { AHEAD_MS, aheadSlot } from '../src/private/ahead';

const tx = {} as PreparedTransaction;
/** A proof that takes until `finish`, and fails as the prover does once it is stopped. */
function proof() {
  let finish = () => {};
  const made = vi.fn(
    (signal: AbortSignal) =>
      new Promise<PreparedTransaction>((resolve, reject) => {
        finish = () => resolve(tx);
        signal.addEventListener('abort', () => reject(signal.reason as Error));
      }),
  );
  return { made, finish: () => finish(), stopped: () => made.mock.calls[0]![0].aborted };
}

describe('the proof made ahead', () => {
  it('is handed over once, finished or not, for exactly its terms', async () => {
    const slot = aheadSlot();
    const early = proof();
    slot.start('a', early.made);
    const taken = slot.take('a');
    expect(taken?.ready).toBe(false);
    early.finish();
    await expect(taken?.tx).resolves.toBe(tx);
    expect(taken?.ready).toBe(true);
    expect(slot.take('a')).toBeNull();
    slot.drop();
    expect(early.stopped()).toBe(false);
  });

  it('is stopped when the press asks for other terms, or the form changes', () => {
    const slot = aheadSlot();
    const [first, second] = [proof(), proof()];
    slot.start('a', first.made);
    slot.start('b', second.made);
    expect(first.stopped()).toBe(true);
    expect(slot.take('a')).toBeNull();
    expect(second.stopped()).toBe(true);
  });

  it('is not sent once it is old', () => {
    let now = 0;
    const slot = aheadSlot(() => now);
    slot.start('a', proof().made);
    now = AHEAD_MS;
    expect(slot.take('a')).toBeNull();
  });

  it('leaves nothing behind when it fails', async () => {
    const slot = aheadSlot();
    slot.start('a', () => Promise.reject(new Error('no')));
    await Promise.resolve();
    await Promise.resolve();
    expect(slot.take('a')).toBeNull();
  });
});
