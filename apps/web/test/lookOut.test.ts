import type { IncomingPayment } from '@moor/shielded';
import { describe, expect, it, vi } from 'vitest';

import { lookOut } from '../src/private/lookOut';

const payment = (position: number) => ({ position }) as IncomingPayment;

/** A scan whose next answers the test sets. */
function scan() {
  const state = { changes: 1, sync: () => {}, ahead: (): IncomingPayment[] => [] };
  const scanner = {
    get changes() {
      return state.changes;
    },
    sync: () => Promise.resolve().then(() => state.sync() as never),
    incoming: () => Promise.resolve().then(() => state.ahead()),
  };
  const onChange = vi.fn(() => Promise.resolve());
  return { state, onChange, out: lookOut(scanner, { readsAhead: true, onChange }) };
}
const down = () => {
  throw new Error('no answer');
};

describe('a look at the chain', () => {
  it('says whether something changed since the last one', async () => {
    const { state, onChange, out } = scan();
    expect(await out.look()).toBe(false);
    state.sync = () => void state.changes++;
    expect(await out.look()).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
    state.sync = () => {};
    expect(await out.look()).toBe(false);
  });

  it('says so when a payment comes in ahead of the scan, and when it is gone again', async () => {
    const { state, out } = scan();
    state.ahead = () => [payment(4)];
    expect(await out.look()).toBe(true);
    expect(out.incoming()).toEqual([payment(4)]);
    expect(await out.look()).toBe(false);
    state.ahead = () => [];
    expect(await out.look()).toBe(true);
  });

  it('shows what the scan found when the reading ahead of it fails', async () => {
    const { state, out } = scan();
    state.ahead = () => [payment(4)];
    await out.look();
    state.sync = () => void state.changes++;
    state.ahead = down;
    expect(await out.look()).toBe(true);
    expect(out.incoming()).toEqual([payment(4)]);
  });

  it('makes up for a scan that found something and then failed', async () => {
    const { state, out } = scan();
    state.sync = () => {
      state.changes++;
      down();
    };
    await expect(out.look()).rejects.toThrow('no answer');
    state.sync = () => {};
    expect(await out.look()).toBe(true);
  });
});
