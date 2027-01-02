import { useEffect, useSyncExternalStore } from 'react';
import type { PriceHistory } from './portfolioHistory';
import { chartRequests, readCharts } from './priceHistory';

/**
 * The last day of prices for every listed token, a point each quarter hour, for the small chart beside the token
 * picker. Kept apart from the portfolio's own ranges, whose finer steps would take a request per token. The whole list
 * is always read together, so hovering a token tells the price service nothing.
 */
const STEPS = 96;
const TTL_MS = 5 * 60_000;
const RETRY_MS = 60_000;

type State = { charts: PriceHistory; settled: boolean; readAt: number };

let state: State = { charts: {}, settled: false, readAt: 0 };
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function refresh() {
  inflight ??= readCharts(chartRequests(STEPS + 1, '15m', 900)).then(({ charts, isWhole }) => {
    state = {
      charts: { ...state.charts, ...charts },
      settled: true,
      readAt: Date.now() - (isWhole ? 0 : TTL_MS - RETRY_MS),
    };
    inflight = null;
    listeners.forEach((l) => l());
  });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Read once `enabled`, and again when that turns on after the last read has gone stale. */
export function useDayCharts(enabled: boolean): State {
  useEffect(() => {
    if (enabled && Date.now() - state.readAt >= TTL_MS) refresh();
  }, [enabled]);
  return useSyncExternalStore(subscribe, () => state);
}

/** Back to having read nothing, for a test that starts afresh. */
export function clearDayCharts() {
  state = { charts: {}, settled: false, readAt: 0 };
}
