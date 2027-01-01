import { useEffect, useSyncExternalStore } from 'react';
import {
  DAY,
  HOUR,
  MINUTE,
  RANGE_SPAN,
  RANGE_STEP,
  type Point,
  type PriceHistory,
  type Range,
} from './portfolioHistory';
import { PRICE_IDS } from './prices';

/**
 * Past USD prices from the same public coins service as the live ones (no key, no cookies, no referrer). Every
 * request asks for the whole set of tracked coins, never only what a wallet holds, so it says nothing about the
 * wallet that made it.
 */
const CHART_URL = 'https://coins.llama.fi/chart/';

/** How far back each range reads. "All" has no start of its own, so it reads two years. */
export const PRICE_SPAN: Record<Range, number> = { ...RANGE_SPAN, All: 730 * DAY };

/** The service's name for each range's step (see RANGE_STEP). */
const PERIOD: Record<Range, string> = {
  '1H': '1m',
  '1D': '5m',
  '1W': '30m',
  '1M': '2h',
  '1Y': '1d',
  All: '5d',
};

/** The service answers at most this many prices per request, counted over every coin in it. */
const MAX_PRICES = 500;

/** How long a range's prices are reused before they are read again. */
const TTL: Record<Range, number> = {
  '1H': MINUTE,
  '1D': MINUTE,
  '1W': 5 * MINUTE,
  '1M': 15 * MINUTE,
  '1Y': HOUR,
  All: HOUR,
};
/** After a failed read, wait this long before trying again; the chart uses recorded points meanwhile. */
const RETRY_MS = MINUTE;

/** A range's last read: `data` is null when it failed. */
type Entry = { at: number; data: PriceHistory | null };

const entries = new Map<Range, Entry>();
const inflight = new Map<Range, Promise<void>>();
const listeners = new Set<() => void>();

const storeKey = (range: Range) => `moor:prices:${range}`;

function publish(range: Range, entry: Entry) {
  entries.set(range, entry);
  if (entry.data) {
    try {
      sessionStorage.setItem(storeKey(range), JSON.stringify(entry));
    } catch {
      // Storage full or blocked: the prices are only read again sooner.
    }
  }
  listeners.forEach((l) => l());
}

function isHistory(x: unknown): x is PriceHistory {
  if (!x || typeof x !== 'object') return false;
  return Object.values(x).every(
    (path) =>
      Array.isArray(path) &&
      path.every((p: Point) => typeof p?.t === 'number' && typeof p?.v === 'number'),
  );
}

/** The range's prices from memory, or from this tab's storage while they are still fresh. */
function readEntry(range: Range): Entry | undefined {
  const known = entries.get(range);
  if (known) return known;
  try {
    const saved = JSON.parse(sessionStorage.getItem(storeKey(range)) ?? 'null') as Entry | null;
    if (saved && typeof saved.at === 'number' && isHistory(saved.data)) {
      if (Date.now() - saved.at < TTL[range]) {
        entries.set(range, saved);
        return saved;
      }
    }
  } catch {
    // Unreadable storage counts as nothing saved.
  }
  return undefined;
}

/** Milliseconds until the range should be read again; zero or less means now. */
function untilStale(range: Range) {
  const e = readEntry(range);
  if (!e) return 0;
  return e.at + (e.data ? TTL[range] : RETRY_MS) - Date.now();
}

type ChartBody = { coins?: Record<string, { prices?: { timestamp: number; price: number }[] }> };

/** The requests for every tracked coin at `count` prices each, split so none passes the service's cap. */
export function chartRequests(count: number, period: string, width: number): string[] {
  const ids = [...new Set(Object.values(PRICE_IDS))];
  const perRequest = Math.max(1, Math.floor(MAX_PRICES / count));
  const urls: string[] = [];
  for (let i = 0; i < ids.length; i += perRequest) {
    const coins = ids.slice(i, i + perRequest).join(',');
    urls.push(`${CHART_URL}${coins}?span=${count}&period=${period}&searchWidth=${width}`);
  }
  return urls;
}

export function chartUrls(range: Range): string[] {
  const count = Math.round(PRICE_SPAN[range] / RANGE_STEP[range]) + 1;
  // Half a step either side, so each slot finds a price even where the service's readings are sparse.
  const width = Math.max(600, Math.round(RANGE_STEP[range] / 2000));
  return chartRequests(count, PERIOD[range], width);
}

/** Each symbol's prices out of the answers, oldest first; a coin with fewer than two prices is left out. */
export function parseCharts(bodies: ChartBody[]): PriceHistory {
  const out: PriceHistory = {};
  for (const [symbol, id] of Object.entries(PRICE_IDS)) {
    for (const body of bodies) {
      const raw = body.coins?.[id]?.prices;
      if (!Array.isArray(raw)) continue;
      const path = raw
        .filter((p) => Number.isFinite(p?.timestamp) && Number.isFinite(p?.price) && p.price > 0)
        .map((p) => ({ t: p.timestamp * 1000, v: p.price }))
        .sort((a, b) => a.t - b.t);
      if (path.length >= 2) out[symbol] = path;
    }
  }
  return out;
}

/** Reads the requests side by side; one that fails leaves its coins out, and `isWhole` is false then. */
export async function readCharts(
  urls: string[],
): Promise<{ charts: PriceHistory; isWhole: boolean }> {
  const answers = await Promise.allSettled(
    urls.map(async (url) => {
      const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) throw new Error(`Price chart ${res.status}`);
      return (await res.json()) as ChartBody;
    }),
  );
  const bodies = answers.flatMap((a) => (a.status === 'fulfilled' ? [a.value] : []));
  const charts = parseCharts(bodies);
  return { charts, isWhole: bodies.length === urls.length && Object.keys(charts).length > 0 };
}

/** Reads the range's prices once, however many charts ask. */
export function loadPriceHistory(range: Range): Promise<void> {
  let run = inflight.get(range);
  if (!run) {
    run = (async () => {
      const { charts, isWhole } = await readCharts(chartUrls(range));
      const data = Object.keys(charts).length ? charts : null;
      // With coins missing it goes stale as soon as a failed read does.
      const age = data && !isWhole ? Math.max(0, TTL[range] - RETRY_MS) : 0;
      publish(range, { at: Date.now() - age, data });
    })().finally(() => inflight.delete(range));
    inflight.set(range, run);
  }
  return run;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/**
 * Past prices for the range, read when first asked for and again whenever they go stale while the tab is visible.
 * Null until they arrive, after a failure, or while `enabled` is off.
 */
export function usePriceHistory(range: Range, enabled: boolean): PriceHistory | null {
  const entry = useSyncExternalStore(subscribe, () => readEntry(range));
  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    let alive = true;
    const check = async () => {
      if (document.visibilityState === 'visible' && untilStale(range) <= 0) {
        await loadPriceHistory(range);
      }
      if (alive) timer = window.setTimeout(check, Math.max(5000, untilStale(range)));
    };
    void check();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [range, enabled]);
  return enabled ? (entry?.data ?? null) : null;
}

/** Forgets every range's prices; for tests. */
export function clearPriceHistory() {
  entries.clear();
  inflight.clear();
}
