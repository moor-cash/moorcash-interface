import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const readCharts = vi.hoisted(() => vi.fn<() => Promise<{ charts: object; isWhole: boolean }>>());
vi.mock('../src/lib/priceHistory', () => ({ chartRequests: () => [], readCharts }));

import { useDayCharts } from '../src/lib/dayCharts';

const eth = { ETH: [[1, 2000]] };
const both = { ...eth, SOL: [[1, 150]] };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

it('asks again in a minute, not in five, for the coins a failed request left out', async () => {
  readCharts.mockResolvedValueOnce({ charts: eth, isWhole: false });
  readCharts.mockResolvedValue({ charts: both, isWhole: true });
  const { result, rerender } = renderHook((open: boolean) => useDayCharts(open), {
    initialProps: true,
  });
  /** The pointer leaves the list of tokens and comes back `ms` later. */
  const comeBack = async (ms: number) => {
    rerender(false);
    await act(() => vi.advanceTimersByTimeAsync(ms));
    rerender(true);
    await act(() => vi.advanceTimersByTimeAsync(0));
  };
  await comeBack(30_000);
  expect(result.current.charts).toEqual(eth);
  await comeBack(31_000);
  expect(result.current.charts).toEqual(both);
  await comeBack(61_000);
  expect(readCharts).toHaveBeenCalledTimes(2);
});
