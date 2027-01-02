/**
 * The sample wallet the Portfolio page shows before a wallet is connected, so the layout can be seen filled in. Every
 * figure here is made up and fixed; nothing from it is recorded, stored or sent anywhere.
 */
import {
  ZERO_BALANCES,
  type Activity,
  type Balances,
  type ChainId,
  type Symbol,
} from '../lib/market';
import {
  DAY,
  HOUR,
  MINUTE,
  RANGE_STEP,
  type Point,
  type Range,
  type Scope,
} from '../lib/portfolioHistory';
import type { Returns } from '../lib/returns';

export const DEMO_NAME = 'Demo wallet';

/** Fixed prices, so the sample reads the same whether or not live prices have loaded. */
export const DEMO_PRICES: Partial<Record<Symbol, number>> = {
  ETH: 3120.45,
  USDC: 1,
  DAI: 0.9998,
  USDG: 1,
};

/** How each token's price moved over the last day. */
export const DEMO_DAY_CHANGE: Partial<Record<Symbol, number>> = {
  ETH: 0.0214,
  USDC: 0.0001,
  DAI: -0.0002,
  USDG: 0,
};

const held = (b: Balances): Balances => ({ ...ZERO_BALANCES, ...b });

export const DEMO_PUBLIC: Partial<Record<ChainId, Balances>> = {
  robinhood: held({ USDG: 850 }),
  base: held({ ETH: 1.2, USDC: 2140.5 }),
  ethereum: held({ ETH: 0.35, DAI: 1200 }),
};

export const DEMO_PRIVATE: Partial<Record<ChainId, Balances>> = {
  robinhood: held({ ETH: 0.6, USDC: 1500, USDG: 420 }),
};

/** The networks where the sample holds private funds, so its Private view has something to show. */
export const demoPoolLive = (id: ChainId) => id in DEMO_PRIVATE;

const RETURNS: Record<Scope, Omit<Returns, 'each'>> = {
  all: {
    unrealized: { usd: 812.37, pct: 0.0921 },
    realized: { usd: 146.2, pct: 0.0318 },
    total: { usd: 958.57, pct: 0.0784 },
  },
  public: {
    unrealized: { usd: 604.11, pct: 0.0957 },
    realized: { usd: 88.4, pct: 0.0262 },
    total: { usd: 692.51, pct: 0.0761 },
  },
  private: {
    unrealized: { usd: 208.26, pct: 0.0826 },
    realized: { usd: 57.8, pct: 0.0451 },
    total: { usd: 266.06, pct: 0.0843 },
  },
};

export const demoReturns = (scope: Scope): Returns => ({ ...RETURNS[scope], each: new Map() });

/** Sample entries, placed back from `now` so they always read as recent. */
export function demoActivity(now: number): Activity[] {
  const at = (ago: number) => Math.floor((now - ago) / 1000);
  return [
    {
      id: 'demo-1',
      chain: 'robinhood',
      scope: 'private',
      kind: 'Swap',
      title: '',
      amount: '+0.25 ETH',
      sold: '781.10 USDC',
      pair: ['USDC', 'ETH'],
      status: 'Completed',
      time: at(2 * HOUR + 14 * MINUTE),
    },
    {
      id: 'demo-2',
      chain: 'base',
      scope: 'public',
      kind: 'Receive',
      title: '',
      amount: '+640 USDC',
      status: 'Completed',
      time: at(DAY + 3 * HOUR),
    },
    {
      id: 'demo-3',
      chain: 'robinhood',
      scope: 'public',
      kind: 'Deposit',
      title: '',
      amount: '+1,500 USDC',
      status: 'Completed',
      time: at(2 * DAY + 6 * HOUR),
    },
    {
      id: 'demo-4',
      chain: 'ethereum',
      scope: 'public',
      kind: 'Send',
      title: '',
      amount: '−300 DAI',
      status: 'Completed',
      time: at(4 * DAY + HOUR),
    },
    {
      id: 'demo-5',
      chain: 'robinhood',
      scope: 'private',
      kind: 'Withdraw',
      title: '',
      amount: '−180 USDG',
      status: 'Completed',
      time: at(9 * DAY + 5 * HOUR),
    },
  ];
}

/** Points drawn per range, the time they span and how much the value grew over it. */
const SHAPE: Record<Range, { span: number; growth: number; swing: number }> = {
  '1H': { span: HOUR, growth: 0.004, swing: 0.003 },
  '1D': { span: DAY, growth: 0.018, swing: 0.009 },
  '1W': { span: 7 * DAY, growth: 0.042, swing: 0.02 },
  '1M': { span: 30 * DAY, growth: -0.021, swing: 0.035 },
  '1Y': { span: 365 * DAY, growth: 0.38, swing: 0.08 },
  All: { span: 540 * DAY, growth: 1.15, swing: 0.1 },
};

/** A small seeded generator (mulberry32), so every visit draws the same line. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Centred moving average; near either end the window is cut off and averages what it holds. */
function average(values: number[], radius: number): number[] {
  return values.map((_, i) => {
    const part = values.slice(Math.max(0, i - radius), i + radius + 1);
    return part.reduce((s, v) => s + v, 0) / part.length;
  });
}

/**
 * The sample value over a range, ending at `end` at `now`: a steady trend with a smoothed random wander on top that
 * starts and ends on the trend, so the last point always matches the total above the chart.
 */
export function demoSeries(range: Range, now: number, end: number): Point[] {
  const { span, growth, swing } = SHAPE[range];
  // One point per step of the range, the same spacing a real wallet's chart uses (1 min, 5 min, 30 min, 2 h, 1 d, 5 d).
  const n = Math.round(span / RANGE_STEP[range]) + 1;
  const rand = seeded(RANGES_SEED[range]);
  const walk: number[] = [];
  let x = 0;
  for (let i = 0; i < n; i++) {
    x += rand() - 0.5;
    walk.push(x);
  }
  // Two passes of a wide moving average (about a sixteenth of the range either side) turn the walk into slow swells.
  const radius = Math.max(2, Math.round(n / 16));
  const smooth = average(average(walk, radius), radius);
  // Pin both ends to zero, then scale the largest wander to 1.
  const first = smooth[0]!;
  const last = smooth[n - 1]!;
  const pinned = smooth.map((v, i) => v - (first + ((last - first) * i) / (n - 1)));
  const peak = Math.max(...pinned.map(Math.abs)) || 1;
  const start = 1 / (1 + growth);
  return pinned.map((w, i) => {
    const f = i / (n - 1);
    return {
      t: Math.round(now - span * (1 - f)),
      v: end * (start + (1 - start) * f) * (1 + (swing * w) / peak),
    };
  });
}

const RANGES_SEED: Record<Range, number> = {
  '1H': 11,
  '1D': 29,
  '1W': 47,
  '1M': 83,
  '1Y': 131,
  All: 197,
};
