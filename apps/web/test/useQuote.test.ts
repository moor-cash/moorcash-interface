import { act, renderHook } from '@testing-library/react';
import { RpcRequestError } from 'viem';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { NoAnswerError } from '../src/lib/keepAsking';
import { useQuote } from '../src/swap/useLocalQuote';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** A price form: `ask` answers, and typing changes the amount. */
const form = (ask: (onFirst: (quote: number) => void) => Promise<number>) =>
  renderHook(
    ({ amount }) => useQuote('pool', 'ETH>SOL', amount, Number(amount), ask, () => false),
    { initialProps: { amount: '1' } },
  );
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

it('says what it waits for until the first price', async () => {
  const { result } = form(() => Promise.resolve(7));
  expect(result.current.waiting).toBe('Getting a quote…');
  await later(300);
  expect(result.current).toMatchObject({ quote: 7, waiting: null });
});

it('keeps the last price in view while the next one is on its way', async () => {
  const { result, rerender } = form(() => Promise.resolve(7));
  await later(300);
  rerender({ amount: '2' });
  expect(result.current).toMatchObject({ quote: null, previous: 7, waiting: null });
});

it('can be used from the first answer on, and takes the better one that comes after it', async () => {
  const { result } = form((onFirst) => {
    onFirst(7);
    return new Promise((resolve) => setTimeout(() => resolve(8), 2_000));
  });
  await later(300);
  expect(result.current).toMatchObject({ quote: 7, loading: false, waiting: null });
  await later(2_000);
  expect(result.current).toMatchObject({ quote: 8, loading: false });
});

it('does not go back to a first answer that comes late', async () => {
  const { result } = form((onFirst) => {
    setTimeout(() => onFirst(7), 1_000);
    return Promise.resolve(8);
  });
  await later(2_000);
  expect(result.current.quote).toBe(8);
});

it('says so when nobody answers, and prices it by itself once somebody does', async () => {
  let up = true;
  const { result, rerender } = form(() =>
    up ? Promise.resolve(7) : Promise.reject(new NoAnswerError('nobody')),
  );
  await later(300);
  up = false;
  rerender({ amount: '2' });
  await later(300);
  expect(result.current).toMatchObject({ quote: null, waiting: 'Waiting for the network…' });
  up = true;
  await later(10_000);
  expect(result.current).toMatchObject({ quote: 7, waiting: null });
});

it('asks again by itself after a node failed at the question', async () => {
  const says = (code: number, message: string) =>
    new RpcRequestError({ body: {}, url: 'https://node.example', error: { code, message } });
  const answers = [says(-32000, 'execution aborted (timeout = 5s)'), says(-32000, 'no such block')];
  const { result } = form(() => {
    const failure = answers.shift();
    return failure ? Promise.reject(failure) : Promise.resolve(7);
  });
  await later(300);
  expect(result.current).toMatchObject({ quote: null, failed: null });
  await later(20_000);
  expect(result.current).toMatchObject({ quote: 7, failed: null });
});

it('takes a refusal by the chain for the answer', async () => {
  const refused = new RpcRequestError({
    ...{ body: {}, url: 'https://node.example' },
    error: { code: 3, message: 'execution reverted' },
  });
  const ask = vi.fn(() => Promise.reject(refused));
  const { result } = form(ask);
  await later(20_000);
  expect(result.current.failed).toBe('quote-failed');
  expect(ask).toHaveBeenCalledOnce();
});
