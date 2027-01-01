import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { receiptOf } from '../src/lib/landed';

const receipt = { status: 'success' };
const ask = vi.fn<() => Promise<unknown>>();
const of = () => receiptOf({ getTransactionReceipt: ask } as never, '0xd1');

beforeEach(() => {
  vi.useFakeTimers();
  ask.mockReset().mockRejectedValue(new Error('not found'));
});
afterEach(() => vi.useRealTimers());

// Whether a withdrawal reached its wallet is read from this: one missed question said it had.
it('looks again when the node is a block behind', async () => {
  ask.mockRejectedValueOnce(new Error('not found')).mockResolvedValueOnce(receipt);
  const answer = of();
  await vi.advanceTimersByTimeAsync(600);
  expect(await answer).toBe(receipt);
});

it('keeps nobody waiting for a node that stays silent', async () => {
  const answer = of();
  await vi.advanceTimersByTimeAsync(13_000);
  expect(await answer).toBeNull();
});
