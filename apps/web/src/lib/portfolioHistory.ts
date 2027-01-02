import { isListed, PRIVATE_BALANCE, type Activity, type ChainId, type Symbol } from './market';

/**
 * Portfolio value over time. The page records what it shows: a point every minute while it is open and right after
 * any balance change, kept in this browser and thinned as it ages. With past prices loaded the chart values today's
 * holdings at each moment's price and uses these points to place balance changes (see `pricedSeries`); without them
 * it draws the points alone. Profit and loss is read from the line with money moved in or out taken away, so a
 * deposit never reads as a gain.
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

/** The shortest range that reaches back `age`. */
export const coveringRange = (age: number): Range =>
  RANGES.find((r) => RANGE_SPAN[r] >= age) ?? 'All';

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

/** Until version 1.35 Moor ran on two more networks, and the history of all six was kept under their names. */
const SIX_NETWORKS = 'robinhood+base+ethereum+arbitrum+optimism+bnb';
const FOUR_NETWORKS = 'robinhood+base+ethereum+bnb';

export function loadSnapshots(wallet: string, book: string): Snapshot[] {
  if (!wallet) return [];
  try {
    const saved = localStorage.getItem(keyOf(wallet, book));
    if (saved !== null) return parseSnapshots(saved);
    const before =
      book === FOUR_NETWORKS ? localStorage.getItem(keyOf(wallet, SIX_NETWORKS)) : null;
    return parseSnapshots(before ?? '[]').map(withoutLeftNetworks);
  } catch {
    return [];
  }
}

function parseSnapshots(saved: string): Snapshot[] {
  const list = JSON.parse(saved) as unknown;
  return Array.isArray(list) ? list.filter(isSnapshot) : [];
}

/** Without the two networks' share, or their money would read as a loss on the day they went. */
function withoutLeftNetworks({ c = {}, ...point }: Snapshot): Snapshot {
  const { arbitrum, optimism, ...kept } = c as Record<string, ScopeValues>;
  const v = { ...point.v };
  for (const scope of Object.keys(v) as Scope[]) {
    v[scope] = Math.max(0, v[scope]! - (arbitrum?.[scope] ?? 0) - (optimism?.[scope] ?? 0));
  }
  return { ...point, v, c: kept };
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
    if (book === FOUR_NETWORKS) localStorage.removeItem(keyOf(wallet, SIX_NETWORKS));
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

/**
 * One point per step of the range, from the first reading on: a step with no reading of its own carries the last
 * reading forward (the value did not change as far as the app knows). Nothing is drawn before the first reading.
 */
export function onSteps(points: Point[], step: number): Point[] {
  if (step <= 0 || points.length < 2) return points;
  const out: Point[] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    const prev = out[out.length - 1]!;
    const next = points[i]!;
    for (let t = prev.t + step; t < next.t - step / 2; t += step) out.push({ t, v: prev.v });
    out.push(next);
  }
  return out;
}

/** Past USD prices per token, oldest first, `v` being the price. */
export type PriceHistory = Partial<Record<Symbol, Point[]>>;

/** One token the chart values: how much is held now and its live price. */
export type Held = { symbol: Symbol; amount: number; price: number | null };

/** A snapshot whose total differs from the same holdings at its own prices by less than this has the same holdings. */
const SAME_HOLDINGS = 0.002;

/** Price of a path at `t`, straight between its readings and held level past either end. */
function pathAt(path: Point[], t: number) {
  const n = path.length;
  if (t <= path[0]!.t) return path[0]!.v;
  if (t >= path[n - 1]!.t) return path[n - 1]!.v;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (path[mid]!.t <= t) lo = mid;
    else hi = mid;
  }
  const a = path[lo]!;
  const b = path[hi]!;
  return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t || 1);
}

/** value = holdings now at the moment's prices × k + add; `add` stands alone when the wallet now holds nothing. */
type Fit = { t: number; k: number; add: number };

/**
 * Value over a range from price history: the holdings of now, valued at each step's price and scaled so the last
 * point is the live total. Snapshots this browser recorded correct it where the holdings were different: a snapshot
 * is compared with today's holdings at its own recorded prices, and from each moment that ratio changes (a deposit,
 * withdrawal, swap or transfer) the line is scaled to the recorded value until the next change. Before the first
 * snapshot the earliest recorded holdings are assumed. Null when a held token has no price history, so the caller
 * can fall back to the recorded points alone. `since` is the first snapshot used: money moved in or out before it
 * shows nowhere on this line, so the change over the range must not take it out either.
 */
export function pricedSeries({
  held,
  prices,
  live,
  list,
  scope,
  chain,
  now,
  span,
  step,
}: {
  held: Held[];
  prices: PriceHistory;
  live: number;
  list: Snapshot[];
  scope: Scope;
  chain?: ChainId | undefined;
  now: number;
  span: number;
  step: number;
}): { points: Point[]; since: number } | null {
  const tokens: { symbol: Symbol; amount: number; path: Point[]; scale: number }[] = [];
  for (const h of held) {
    if (h.amount <= 0) continue;
    const path = prices[h.symbol];
    const last = path?.[path.length - 1];
    if (!path || path.length < 2 || !last || last.v <= 0 || h.price === null) return null;
    tokens.push({ symbol: h.symbol, amount: h.amount, path, scale: h.price / last.v });
  }
  if (!tokens.length || step <= 0 || !Number.isFinite(span)) return null;

  const model = (t: number) =>
    tokens.reduce((sum, x) => sum + x.amount * x.scale * pathAt(x.path, t), 0);
  const atOwnPrices = (s: Snapshot) => {
    let sum = 0;
    for (const x of tokens) {
      const p = s.p[x.symbol];
      if (p === undefined) return null;
      sum += x.amount * p;
    }
    return sum;
  };

  let first: Fit | null = null;
  const fits: Fit[] = [];
  for (const s of list) {
    if (s.t > now) break;
    const v = chain ? s.c?.[chain]?.[scope] : s.v[scope];
    const m = atOwnPrices(s);
    if (v === undefined || m === null) continue;
    const k = m > 0 ? v / m : 0;
    const fit: Fit = {
      t: s.t,
      k: Math.abs(k - 1) <= SAME_HOLDINGS ? 1 : k,
      add: m > 0 ? 0 : v,
    };
    const cur = fits[fits.length - 1] ?? first;
    if (!cur) {
      first = fit;
      continue;
    }
    const expected = m * cur.k + cur.add;
    if (Math.abs(expected - v) > SAME_HOLDINGS * Math.max(Math.abs(v), Math.abs(expected)) + 0.01)
      fits.push(fit);
  }

  const n = Math.max(1, Math.round(span / step));
  const points: Point[] = [];
  let fit = first ?? { t: -Infinity, k: 1, add: 0 };
  let next = 0;
  for (let i = 0; i < n; i++) {
    const t = now - span + i * step;
    while (next < fits.length && fits[next]!.t <= t) fit = fits[next++]!;
    points.push({ t, v: Math.max(0, model(t) * fit.k + fit.add) });
  }
  points.push({ t: now, v: live });
  return { points, since: first?.t ?? Infinity };
}

/** What one of this account's transactions did to its private balance of a token: added when positive. */
export type Move = {
  /** Unix milliseconds. */
  t: number;
  symbol: Symbol;
  amount: number;
  /** A swap trades one token for another inside the balance, so nothing came in or left. */
  swap: boolean;
};

export const firstMove = (moves: Move[]) =>
  moves.length ? Math.min(...moves.map((m) => m.t)) : null;

/**
 * Value over a range from the moves that made the balance: what was held at each moment, at that moment's price. It
 * still shows what was there once everything has been withdrawn, on any device. Each move adds a point just before
 * and one at its moment, so a balance held for less than a step is not skipped. Only listed tokens count, as in the
 * totals. Null when a token that was held has no price history.
 */
export function movesSeries({
  moves,
  prices,
  priceNow,
  live,
  now,
  span,
  step,
}: {
  moves: Move[];
  prices: PriceHistory;
  priceNow: (s: Symbol) => number | null;
  live: number;
  now: number;
  span: number;
  step: number;
}): {
  points: Point[];
  inflow: (from: number, to: number) => number;
  /** What was put in alone, before anything that went out. */
  paidIn: (from: number, to: number) => number;
} | null {
  const counted = moves.filter((m) => isListed(m.symbol) && m.t <= now).sort((a, b) => a.t - b.t);
  if (!counted.length || step <= 0 || !Number.isFinite(span)) return null;

  const priceOf = new Map<Symbol, (t: number) => number>();
  for (const { symbol } of counted) {
    if (priceOf.has(symbol)) continue;
    const path = prices[symbol];
    const last = path?.[path.length - 1];
    if (!path || path.length < 2 || !last || last.v <= 0) return null;
    const scale = (priceNow(symbol) ?? last.v) / last.v;
    priceOf.set(symbol, (t) => pathAt(path, t) * scale);
  }

  const start = now - span;
  const times = new Set([now]);
  for (let t = start; t < now; t += step) times.add(t);
  for (const m of counted) {
    if (m.t <= start || m.t >= now) continue;
    times.add(m.t - 1);
    times.add(m.t);
  }

  const held = new Map<Symbol, number>();
  let next = 0;
  const points = [...times]
    .sort((a, b) => a - b)
    .map((t) => {
      for (; next < counted.length && counted[next]!.t <= t; next++) {
        const { symbol, amount } = counted[next]!;
        held.set(symbol, (held.get(symbol) ?? 0) + amount);
      }
      let v = 0;
      for (const [symbol, amount] of held) v += amount * priceOf.get(symbol)!(t);
      return { t, v: t === now ? live : Math.max(0, v) };
    });

  // Trading an unlisted token takes the other side out of the counted value, or brings it in.
  const unlisted = new Set(moves.filter((m) => !isListed(m.symbol)).map((m) => m.t));
  const flows = counted.filter((m) => !m.swap || unlisted.has(m.t));
  const sumOf = (list: Move[]) => (from: number, to: number) =>
    list
      .filter((m) => m.t > from && m.t <= to)
      .reduce((sum, m) => sum + m.amount * priceOf.get(m.symbol)!(m.t), 0);
  return { points, inflow: sumOf(flows), paidIn: sumOf(flows.filter((m) => m.amount > 0)) };
}

/** "+1,234.5 ETH" or "−0.25 USDC" as recorded on an activity entry. */
export function parseAmount(text: string): { amount: number; symbol: Symbol } | null {
  const m = /^[+\-−]?\s*([\d,]*\.?\d+)\s+(\S+)$/.exec(text.trim());
  if (!m) return null;
  const amount = Number(m[1]!.replace(/,/g, ''));
  return Number.isFinite(amount) ? { amount, symbol: m[2] as Symbol } : null;
}

/**
 * How an entry moves value into (+1) or out of (−1) a scope. A deposit moves public to private, a withdraw the
 * reverse; both leave the whole unchanged. Withdrawing or sending to anyone else is money out. A swap to another
 * network leaves this one and comes into that one, each at its own price.
 */
export function flowSign(a: Activity, scope: Scope, wallets: readonly string[]): number {
  const own = wallets.some((wallet) => a.to?.toLowerCase() === wallet.toLowerCase());
  const into = { all: 0, private: 1, public: -1 }[scope];
  switch (a.kind) {
    case 'Deposit':
      return into;
    case 'Withdraw':
    case 'Send':
      if (a.from !== PRIVATE_BALANCE) return scope === 'private' ? 0 : -1;
      // Paid out to someone else, it leaves the private balance and the whole, and never touched the wallet.
      return own ? 0 - into : scope === 'public' ? 0 : -1;
    case 'Swap':
      if (!a.across || a.isReturn) return 0;
      if (a.amount.startsWith('+')) return scope === 'public' ? 0 : 1;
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

/**
 * What a swap moves into (or out of) the counted value: the totals leave unlisted tokens out, so buying one takes the
 * sold side out of them and selling one brings the bought side in. Null for a swap between two listed tokens.
 */
function swapFlow(a: Activity, scope: Scope) {
  if (a.kind !== 'Swap' || scope === 'public' || a.from !== PRIVATE_BALANCE || !a.sold) return null;
  const got = parseAmount(a.amount);
  const sold = parseAmount(a.sold);
  if (!got || !sold || isListed(got.symbol) === isListed(sold.symbol)) return null;
  return isListed(got.symbol) ? { sign: 1, ...got } : { sign: -1, ...sold };
}

/** Dollars moved into the scope (negative when out) by completed entries after `from` and up to `to`. */
export function netInflow(
  activity: Activity[],
  list: Snapshot[],
  scope: Scope,
  from: number,
  to: number,
  wallets: readonly string[],
  live: (s: Symbol) => number | null,
): number {
  let sum = 0;
  for (const a of activity) {
    // An entry with no recorded time cannot be placed in the window, so it is left out.
    if (a.status !== 'Completed' || a.time === undefined) continue;
    const t = a.time * 1000;
    if (t <= from || t > to) continue;
    const parsed = parseAmount(a.amount);
    const flow = swapFlow(a, scope) ?? (parsed && { sign: flowSign(a, scope, wallets), ...parsed });
    if (!flow?.sign) continue;
    const price = nearestPrice(list, flow.symbol, t).price ?? live(flow.symbol);
    if (price === null) continue;
    sum += flow.sign * flow.amount * price;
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
 * in when it started from nothing: `paidIn` when it is known, since money that came and went again nets to almost
 * nothing. Null when there are fewer than two points.
 */
export function changeOf(
  points: Point[],
  inflow: (from: number, to: number) => number,
  paidIn?: (from: number, to: number) => number,
): Change | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || points.length < 2) return null;
  const change = last.v - first.v;
  const moved = inflow(first.t, last.t);
  const gain = change - moved;
  const base = first.v > 0 ? first.v : Math.max(0, paidIn?.(first.t, last.t) ?? moved);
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
