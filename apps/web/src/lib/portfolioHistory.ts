import { PRIVATE_BALANCE, type Activity, type ChainId, type Symbol } from './market';

/**
 * Portfolio value over time. There is no price history service, so the page records what it shows: a point every
 * minute while it is open and right after any balance change, kept in this browser and thinned as it ages. Profit and
 * loss is read from these points with money moved in or out taken away, so a deposit never reads as a gain.
 */

export type Scope = 'all' | 'private' | 'public';

export type ScopeValues = Partial<Record<Scope, number>>;

/** One recorded moment. A scope is left out when its figure was not known, such as private while locked. */
export type Snapshot = {
  /** Unix milliseconds. */
  t: number;
  /** Totals across every network the page reads. */
  v: ScopeValues;
  /** The same figures for each network on its own, so a network filter has a history too. */
  c?: Partial<Record<ChainId, ScopeValues>>;
  /** Prices at that moment, used to value money moved in or out near it and for each token's 1D change. */
  p: Partial<Record<Symbol, number>>;
};

export type Point = { t: number; v: number };

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/**
 * How finely a point is kept as it ages: every minute for three hours, then every 5 minutes up to two days, every half
 * hour up to two weeks, every two hours up to two months, every day up to two years and every five days beyond.
 */
const TIERS: [age: number, step: number][] = [
  [3 * HOUR, MINUTE],
  [2 * DAY, 5 * MINUTE],
  [14 * DAY, 30 * MINUTE],
  [60 * DAY, 2 * HOUR],
  [730 * DAY, DAY],
  [Infinity, 5 * DAY],
];
/** Every tier full is about 2,500 points; past that the oldest go first. */
const CAP = 3000;

export type Range = '1H' | '1D' | '1W' | '1M' | '1Y' | 'All';

export const RANGES: Range[] = ['1H', '1D', '1W', '1M', '1Y', 'All'];

export const RANGE_SPAN: Record<Range, number> = {
  '1H': HOUR,
  '1D': DAY,
  '1W': 7 * DAY,
  '1M': 30 * DAY,
  '1Y': 365 * DAY,
  All: Infinity,
};

/** One chart point per this much time, so every range draws a few hundred points at most. */
export const RANGE_STEP: Record<Range, number> = {
  '1H': MINUTE,
  '1D': 5 * MINUTE,
  '1W': 30 * MINUTE,
  '1M': 2 * HOUR,
  '1Y': DAY,
  All: 5 * DAY,
};

const keyOf = (wallet: string, book: string) => `moor:pv:${book}:${wallet.toLowerCase()}`;

export function loadSnapshots(wallet: string, book: string): Snapshot[] {
  if (!wallet) return [];
  try {
    const list = JSON.parse(localStorage.getItem(keyOf(wallet, book)) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter(isSnapshot) : [];
  } catch {
    return [];
  }
}

function isSnapshot(x: unknown): x is Snapshot {
  if (!x || typeof x !== 'object') return false;
  const s = x as Snapshot;
  return typeof s.t === 'number' && !!s.v && typeof s.v === 'object' && !!s.p;
}

const bucketOf = (age: number) => TIERS.find(([upTo]) => age <= upTo)![1];

/** Adds `next` to the list. Each point keeps the last reading of its bucket, sized by age, and the list never passes CAP. */
export function addSnapshot(list: Snapshot[], next: Snapshot): Snapshot[] {
  const kept: Snapshot[] = [];
  let lastBucket = '';
  for (const s of [...list, next]) {
    const age = next.t - s.t;
    if (age < 0) continue;
    const size = bucketOf(age);
    const bucket = `${size}:${Math.floor(s.t / size)}`;
    if (bucket === lastBucket) kept[kept.length - 1] = s;
    else kept.push(s);
    lastBucket = bucket;
  }
  return kept.slice(-CAP);
}

/** What the page reads: the points and the moment the window ends at. */
export type History = { list: Snapshot[]; now: number };

// One copy per wallet and book shared by every reader, so each render sees the same object until a point is added.
const histories = new Map<string, History>();
const listeners = new Set<() => void>();

export function subscribeHistory(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function readHistory(wallet: string, book: string): History {
  const key = keyOf(wallet, book);
  let h = histories.get(key);
  if (!h) {
    h = { list: loadSnapshots(wallet, book), now: Date.now() };
    histories.set(key, h);
  }
  return h;
}

/** Adds a point taken now (or at `t`), saves it, and tells readers. */
export function recordSnapshot(
  wallet: string,
  book: string,
  point: Omit<Snapshot, 't'> & { t?: number },
): Snapshot[] {
  const next = { ...point, t: point.t ?? Date.now() };
  const list = addSnapshot(loadSnapshots(wallet, book), next);
  if (!wallet) return list;
  try {
    localStorage.setItem(keyOf(wallet, book), JSON.stringify(list));
  } catch {
    // Storage full or blocked: the chart only loses history, the page still works.
  }
  histories.set(keyOf(wallet, book), { list, now: next.t });
  listeners.forEach((l) => l());
  return list;
}

/**
 * The figures for one scope within the `span` ending at `now`, for every network together or for one, with the last
 * reading of each `step` long bucket. A point that did not know the figure is skipped rather than read as zero.
 */
export function seriesOf(
  list: Snapshot[],
  scope: Scope,
  now: number,
  span = DAY,
  chain?: ChainId,
  step = 0,
): Point[] {
  const out: Point[] = [];
  let lastBucket = NaN;
  for (const s of list) {
    if (s.t < now - span || s.t > now) continue;
    const v = chain ? s.c?.[chain]?.[scope] : s.v[scope];
    if (v === undefined) continue;
    const bucket = step > 0 ? Math.floor(s.t / step) : s.t;
    if (bucket === lastBucket) out[out.length - 1] = { t: s.t, v };
    else out.push({ t: s.t, v });
    lastBucket = bucket;
  }
  return out;
}

/** The series with the value shown right now as its last point, taking the place of a reading in the same bucket. */
export function withLive(points: Point[], live: Point | null, step: number): Point[] {
  if (!live) return points;
  const last = points[points.length - 1];
  if (!last || live.t < last.t) return last ? points : [live];
  const same =
    step > 0 ? Math.floor(last.t / step) === Math.floor(live.t / step) : last.t === live.t;
  return same ? [...points.slice(0, -1), live] : [...points, live];
}

/** "+1,234.5 ETH" or "−0.25 USDC" as recorded on an activity entry. */
export function parseAmount(text: string): { amount: number; symbol: Symbol } | null {
  const m = /^[+\-−]?\s*([\d,]*\.?\d+)\s+([A-Z]+)$/.exec(text.trim());
  if (!m) return null;
  const amount = Number(m[1]!.replace(/,/g, ''));
  return Number.isFinite(amount) ? { amount, symbol: m[2] as Symbol } : null;
}

/**
 * How an entry moves value into (+1) or out of (−1) a scope. A deposit moves public to private, a withdraw the
 * reverse; both leave the whole unchanged. Withdrawing or sending to anyone else is money out.
 */
export function flowSign(a: Activity, scope: Scope, wallet: string): number {
  const own = !!wallet && a.to?.toLowerCase() === wallet.toLowerCase();
  const into = { all: 0, private: 1, public: -1 }[scope];
  switch (a.kind) {
    case 'Deposit':
      return into;
    case 'Withdraw':
    case 'Send':
      if (a.from !== PRIVATE_BALANCE) return scope === 'private' ? 0 : -1;
      // Paid out to someone else, it leaves the private balance and the whole, and never touched the wallet.
      return own ? 0 - into : scope === 'public' ? 0 : -1;
    case 'Receive':
      return a.to === PRIVATE_BALANCE ? (scope === 'public' ? 0 : 1) : scope === 'private' ? 0 : 1;
    default:
      return 0;
  }
}

/** Price of `symbol` at the snapshot nearest to `t`, with how far away that snapshot is. */
function nearestPrice(list: Snapshot[], symbol: Symbol, t: number) {
  let price: number | null = null;
  let gap = Infinity;
  for (const s of list) {
    const p = s.p[symbol];
    if (p === undefined) continue;
    const d = Math.abs(s.t - t);
    if (d < gap) {
      gap = d;
      price = p;
    }
  }
  return { price, gap };
}

/** The recorded price of `symbol` around `t`, or null when no reading lies within `gap` of it. */
export function priceAt(
  list: Snapshot[],
  symbol: Symbol,
  t: number,
  gap = 2 * HOUR,
): number | null {
  const near = nearestPrice(list, symbol, t);
  return near.gap <= gap ? near.price : null;
}

/** Dollars moved into the scope (negative when out) by completed entries after `from` and up to `to`. */
export function netInflow(
  activity: Activity[],
  list: Snapshot[],
  scope: Scope,
  from: number,
  to: number,
  wallet: string,
  live: (s: Symbol) => number | null,
): number {
  let sum = 0;
  for (const a of activity) {
    // An entry with no recorded time cannot be placed in the window, so it is left out.
    if (a.status !== 'Completed' || a.time === undefined) continue;
    const t = a.time * 1000;
    if (t <= from || t > to) continue;
    const sign = flowSign(a, scope, wallet);
    if (!sign) continue;
    const parsed = parseAmount(a.amount);
    if (!parsed) continue;
    const price = nearestPrice(list, parsed.symbol, t).price ?? live(parsed.symbol);
    if (price === null) continue;
    sum += sign * parsed.amount * price;
  }
  return sum;
}

export type Change = {
  /** Value at the end less value at the start. */
  change: number;
  /** Net money moved in (negative when out) in between. */
  moved: number;
  /** What the holdings themselves earned or lost: change less moved. */
  usd: number;
  pct: number | null;
  from: number;
  to: number;
};

/**
 * Change in value over the points, less what was moved in or out. Percent is of the starting value, or of what came
 * in when it started from nothing. Null when there are fewer than two points.
 */
export function changeOf(
  points: Point[],
  inflow: (from: number, to: number) => number,
): Change | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || points.length < 2) return null;
  const change = last.v - first.v;
  const moved = inflow(first.t, last.t);
  const gain = change - moved;
  const base = first.v > 0 ? first.v : Math.max(0, moved);
  return {
    change,
    moved,
    usd: gain,
    pct: base > 0 ? gain / base : null,
    from: first.t,
    to: last.t,
  };
}

/**
 * How a token's price moved over the last day, from the price this browser recorded closest to a day ago. Null when
 * no recorded price lies within two hours of that moment, so a guess never shows as a figure.
 */
export function priceChange(
  list: Snapshot[],
  symbol: Symbol,
  now: number,
  current: number | null,
): number | null {
  if (current === null) return null;
  const { price, gap } = nearestPrice(list, symbol, now - DAY);
  if (price === null || price <= 0 || gap > 2 * HOUR) return null;
  return current / price - 1;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = (n: number) => String(n).padStart(2, '0');

/** "Dec 17, 2026, 14:05 UTC" for a moment on the chart. */
export function utcTime(t: number) {
  const d = new Date(t);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}, ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
}
