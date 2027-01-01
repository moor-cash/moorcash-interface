import type { NotedCrossing, PreparedTransaction } from '@moor/shielded';
import { getAddress, pad, zeroAddress, zeroHash } from 'viem';
import type { Hex } from 'viem';
import { beforeEach, describe, expect, it } from 'vitest';

import { aheadSlot } from '../src/private/ahead';
import { crossingAhead, type CrossingAheadOptions } from '../src/private/crossingAhead';

const CONTRACT = getAddress(pad('0xacc0', { size: 20 }));
const TAKE: Hex = pad('0xdc');
const leaving = { token: zeroAddress, amount: 5n, toChain: 56, take: TAKE };

let proved: { crossing: NotedCrossing; signal?: AbortSignal }[];
let isFree: boolean;
const engine = () => {
  const slot = aheadSlot();
  const prove: CrossingAheadOptions['prove'] = ({ crossing }, signal) => {
    proved.push({ crossing, ...(signal && { signal }) });
    return Promise.resolve({ id: proved.length } as unknown as PreparedTransaction);
  };
  const early = {
    ...slot,
    take: async (key: string) => {
      const tx = await slot.take(key)?.tx.catch(() => null);
      return tx && isFree ? tx : null;
    },
  };
  return crossingAhead({ contract: CONTRACT, early, prove });
};
const withdraw = (at: ReturnType<typeof engine>, terms = leaving) => {
  const crossing = at.crossingFor(terms);
  const { token, amount } = terms;
  return at.withdraw({ token, amount, crossing }).then((tx) => ({ crossing, tx }));
};

beforeEach(() => {
  [proved, isFree] = [[], true];
});

describe('the withdrawal of a swap to another chain', () => {
  it('is the one proved while its form was open', async () => {
    const at = engine();
    at.start(leaving);
    const { crossing, tx } = await withdraw(at);
    expect(crossing).toMatchObject({ contract: CONTRACT, toChain: 56, receiver: zeroHash });
    expect(tx).toEqual({ id: 1 });
    expect(proved).toHaveLength(1);
    expect(proved[0]!.crossing).toBe(crossing);
  });

  it.each([
    ['amount', { amount: 6n }],
    ['coin', { take: pad('0xee') }],
    ['network', { toChain: 1 }],
    ['address', { receiver: pad('0xbeef') }],
  ])('is proved anew for another %s', async (_, other) => {
    const at = engine();
    at.start(leaving);
    const { crossing, tx } = await withdraw(at, { ...leaving, ...other });
    expect(tx).toEqual({ id: 2 });
    expect(proved[1]!.crossing).toBe(crossing);
    expect(crossing.salt).not.toBe(proved[0]!.crossing.salt);
    expect(proved[0]!.signal!.aborted).toBe(true);
  });

  it('never goes through the same account as an earlier one', async () => {
    const at = engine();
    at.start(leaving);
    const [first, second] = [await withdraw(at), await withdraw(at)];
    expect(second.crossing.salt).not.toBe(first.crossing.salt);
    expect(second.tx).toEqual({ id: 2 });
  });

  it('is proved anew when its notes went elsewhere meanwhile', async () => {
    const at = engine();
    at.start(leaving);
    isFree = false;
    expect((await withdraw(at)).tx).toEqual({ id: 2 });
  });
});
