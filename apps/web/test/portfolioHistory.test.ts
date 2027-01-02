import { beforeEach, describe, expect, it } from 'vitest';

import { PRIVATE_BALANCE, type Activity } from '../src/lib/market';
import {
  DAY,
  HOUR,
  MINUTE,
  RANGE_STEP,
  addSnapshot,
  changeOf,
  flowSign,
  loadSnapshots,
  coveringRange,
  firstMove,
  movesSeries,
  netInflow,
  parseAmount,
  priceChange,
  recordSnapshot,
  seriesOf,
  withLive,
  priceAt,
  pricedSeries,
  type Move,
  type PriceHistory,
  type Snapshot,
} from '../src/lib/portfolioHistory';

const WALLET = '0xAbC0000000000000000000000000000000000001';
const T0 = Date.UTC(2026, 11, 17, 12, 0);
const snap = (t: number, all: number, eth = 2000): Snapshot => ({
  t,
  v: { all, public: all },
  p: { ETH: eth, USDC: 1 },
});

const entry = (over: Partial<Activity>): Activity => ({
  id: 'x',
  chain: 'local',
  scope: 'public',
  kind: 'Deposit',
  title: '',
  amount: '+1 ETH',
  status: 'Completed',
  time: (T0 + 30_000) / 1000,
  ...over,
});

beforeEach(() => localStorage.clear());

describe('snapshot store', () => {
  it('keeps one point per minute, replacing the earlier one', () => {
    let list = addSnapshot([], snap(T0, 1));
    list = addSnapshot(list, snap(T0 + 20_000, 2));
    expect(list).toHaveLength(1);
    expect(list[0]!.v.all).toBe(2);
    list = addSnapshot(list, snap(T0 + 60_000, 3));
    expect(list).toHaveLength(2);
  });

  it('thins by age through every tier and keeps the oldest points coarse', () => {
    // T0 is 12:00 UTC on a day that is a multiple of five days from the epoch, so each pair below shares a bucket.
    const start = Math.floor(T0 / (5 * DAY)) * 5 * DAY;
    const list: Snapshot[] = [
      snap(start - 800 * DAY, 1),
      snap(start - 800 * DAY + DAY, 2),
      snap(start - 100 * DAY, 3),
      snap(start - 100 * DAY + HOUR, 4),
      snap(start - 30 * DAY, 5),
      snap(start - 30 * DAY + HOUR, 6),
      snap(T0 - 10 * DAY, 7),
      snap(T0 - 10 * DAY + 10 * MINUTE, 8),
      snap(T0 - DAY, 9),
      snap(T0 - DAY + 2 * MINUTE, 10),
      snap(T0 - 2 * HOUR, 11),
      snap(T0 - 2 * HOUR + MINUTE, 12),
    ];
    const next = addSnapshot(list, snap(T0, 13));
    expect(next.map((s) => s.v.all)).toEqual([2, 4, 6, 8, 10, 11, 12, 13]);
  });

  it('saves per wallet and set of networks', () => {
    recordSnapshot(WALLET, 'local', snap(T0, 10));
    expect(loadSnapshots(WALLET.toLowerCase(), 'local')).toHaveLength(1);
    expect(loadSnapshots(WALLET, 'base')).toEqual([]);
    expect(loadSnapshots('', 'local')).toEqual([]);
  });

  describe('from when Moor ran on six networks', () => {
    const SIX = 'robinhood+base+ethereum+arbitrum+optimism+bnb';
    const FOUR = 'robinhood+base+ethereum+bnb';
    const keyOf = (book: string) => `moor:pv:${book}:${WALLET.toLowerCase()}`;
    const old = {
      t: T0,
      v: { all: 175, private: 100, public: 75 },
      c: {
        base: { all: 145, private: 100, public: 45 },
        arbitrum: { all: 20, public: 20 },
        optimism: { all: 10, public: 10 },
      },
      p: { ETH: 3000 },
    };
    const kept: Snapshot = {
      t: T0,
      v: { all: 145, private: 100, public: 45 },
      c: { base: { all: 145, private: 100, public: 45 } },
      p: { ETH: 3000 },
    };

    it('is carried over without what lay on the two it left', () => {
      localStorage.setItem(keyOf(SIX), JSON.stringify([old]));
      expect(loadSnapshots(WALLET, FOUR)).toEqual([kept]);
      expect(loadSnapshots(WALLET, 'local')).toEqual([]);
    });

    it('moves for good with the next reading', () => {
      localStorage.setItem(keyOf(SIX), JSON.stringify([old]));
      const next = { t: T0 + HOUR, v: { all: 150 }, p: {} };
      recordSnapshot(WALLET, FOUR, next);
      expect(loadSnapshots(WALLET, FOUR)).toEqual([kept, next]);
      expect(localStorage.getItem(keyOf(SIX))).toBeNull();
    });
  });

  it('reads a scope inside the window only', () => {
    const list = [
      snap(T0 - 2 * DAY, 1),
      snap(T0 - 60_000, 2),
      { ...snap(T0, 3), v: { public: 3 } },
    ];
    expect(seriesOf(list, 'all', T0)).toEqual([{ t: T0 - 60_000, v: 2 }]);
    expect(seriesOf(list, 'public', T0)).toHaveLength(2);
    expect(seriesOf(list, 'all', T0, 7 * DAY)).toHaveLength(2);
    expect(seriesOf(list, 'all', T0, Infinity)).toHaveLength(2);
  });

  it('reads one network on its own', () => {
    const list: Snapshot[] = [
      { ...snap(T0 - HOUR, 10), c: { base: { all: 4 }, ethereum: { all: 6 } } },
      { ...snap(T0, 12), c: { base: { all: 5 } } },
    ];
    expect(seriesOf(list, 'all', T0, DAY, 'base').map((p) => p.v)).toEqual([4, 5]);
    expect(seriesOf(list, 'all', T0, DAY, 'ethereum').map((p) => p.v)).toEqual([6]);
  });
});

describe('chart resolution', () => {
  it('keeps the last reading of each step for the range', () => {
    const list = [0, 1, 2, 3, 4, 5, 6].map((i) => snap(T0 + i * MINUTE, i));
    const points = seriesOf(list, 'all', T0 + 6 * MINUTE, DAY, undefined, RANGE_STEP['1D']);
    expect(points.map((p) => p.v)).toEqual([4, 6]);
    expect(seriesOf(list, 'all', T0 + 6 * MINUTE, HOUR, undefined, RANGE_STEP['1H'])).toHaveLength(
      7,
    );
  });

  it('ends on the live value, replacing a reading in the same step', () => {
    const points = [
      { t: T0, v: 1 },
      { t: T0 + MINUTE, v: 2 },
    ];
    expect(withLive(points, { t: T0 + MINUTE + 5_000, v: 3 }, MINUTE).map((p) => p.v)).toEqual([
      1, 3,
    ]);
    expect(withLive(points, { t: T0 + 2 * MINUTE, v: 3 }, MINUTE).map((p) => p.v)).toEqual([
      1, 2, 3,
    ]);
    expect(withLive([], { t: T0, v: 3 }, MINUTE)).toEqual([{ t: T0, v: 3 }]);
    expect(withLive(points, null, MINUTE)).toBe(points);
  });

  it('reads a recorded price only near the moment asked for', () => {
    const list = [snap(T0, 1, 2000)];
    expect(priceAt(list, 'ETH', T0 + HOUR)).toBe(2000);
    expect(priceAt(list, 'ETH', T0 + 3 * HOUR)).toBeNull();
  });
});

describe('token price over a day', () => {
  it('compares with the price recorded closest to a day ago', () => {
    const list = [snap(T0 - DAY + 30 * 60_000, 0, 2000)];
    expect(priceChange(list, 'ETH', T0, 2200)).toBeCloseTo(0.1);
  });

  it('shows nothing without a recorded price near that moment', () => {
    expect(priceChange([snap(T0 - 3 * HOUR, 0, 2000)], 'ETH', T0, 2200)).toBeNull();
    expect(priceChange([], 'ETH', T0, 2200)).toBeNull();
    expect(priceChange([snap(T0 - DAY, 0, 2000)], 'ETH', T0, null)).toBeNull();
  });
});

describe('money moved in or out', () => {
  it('parses recorded amounts', () => {
    expect(parseAmount('+1,234.5 USDC')).toEqual({ amount: 1234.5, symbol: 'USDC' });
    expect(parseAmount('−0.25 ETH')).toEqual({ amount: 0.25, symbol: 'ETH' });
    expect(parseAmount('soon')).toBeNull();
  });

  it('treats a deposit as a move between public and private', () => {
    const d = entry({ kind: 'Deposit', to: PRIVATE_BALANCE });
    expect([
      flowSign(d, 'all', [WALLET]),
      flowSign(d, 'private', [WALLET]),
      flowSign(d, 'public', [WALLET]),
    ]).toEqual([0, 1, -1]);
  });

  it('treats a withdraw to this wallet as the reverse, and to anyone else as money out', () => {
    const own = entry({ kind: 'Withdraw', from: PRIVATE_BALANCE, to: WALLET.toLowerCase() });
    expect([
      flowSign(own, 'all', [WALLET]),
      flowSign(own, 'private', [WALLET]),
      flowSign(own, 'public', [WALLET]),
    ]).toEqual([0, -1, 1]);
    const besides = entry({ kind: 'Withdraw', from: PRIVATE_BALANCE, to: 'SoLWaLLet' });
    expect(flowSign(besides, 'all', [WALLET, 'SoLWaLLet'])).toBe(0);
    const out = entry({ kind: 'Withdraw', from: PRIVATE_BALANCE, to: '0x9' });
    expect([
      flowSign(out, 'all', [WALLET]),
      flowSign(out, 'private', [WALLET]),
      flowSign(out, 'public', [WALLET]),
    ]).toEqual([-1, -1, 0]);
  });

  it('counts sends as out and receives as in', () => {
    const send = entry({ kind: 'Send', from: PRIVATE_BALANCE, to: 'moor1abc' });
    const receive = entry({ kind: 'Receive', to: PRIVATE_BALANCE });
    expect(flowSign(send, 'private', [WALLET])).toBe(-1);
    expect(flowSign(send, 'public', [WALLET])).toBe(0);
    expect(flowSign(receive, 'all', [WALLET])).toBe(1);
    expect(flowSign(entry({ kind: 'Swap' }), 'all', [WALLET])).toBe(0);
  });

  it('counts a swap to another network as out of this one and into that one', () => {
    const signs = (a: Activity) =>
      (['all', 'private', 'public'] as const).map((scope) => flowSign(a, scope, [WALLET]));
    const inside = { kind: 'Swap', from: PRIVATE_BALANCE, to: PRIVATE_BALANCE } as const;
    const left = entry({ ...inside, amount: '−1 ETH', across: 'base' });
    expect(signs(left)).toEqual([-1, -1, 0]);
    expect(signs({ ...left, to: WALLET })).toEqual([0, -1, 1]);
    expect(signs({ ...left, to: '0xother' })).toEqual([-1, -1, 0]);
    expect(signs(entry({ ...inside, amount: '+1 ETH', across: 'base' }))).toEqual([1, 1, 0]);
    // The one that failed was never counted as out.
    const back = entry({ ...inside, amount: '+1 ETH', across: 'base', isReturn: true });
    expect(signs(back)).toEqual([0, 0, 0]);
  });

  it('values flows at the nearest recorded price and skips what falls outside', () => {
    const list = [snap(T0, 0, 2000), snap(T0 + 3_600_000, 0, 2500)];
    const untimed = entry({ kind: 'Receive', to: PRIVATE_BALANCE });
    delete untimed.time;
    const flows = [
      entry({ kind: 'Receive', to: PRIVATE_BALANCE }),
      entry({ kind: 'Receive', to: PRIVATE_BALANCE, status: 'Failed' }),
      untimed,
      entry({ kind: 'Receive', to: PRIVATE_BALANCE, time: (T0 - 1000) / 1000 }),
    ];
    expect(netInflow(flows, list, 'private', T0, T0 + DAY, [WALLET], () => null)).toBe(2000);
  });
});

describe('swaps with a token the totals leave out', () => {
  const list = [snap(T0, 1000)];
  const swap = (amount: string, sold: string) =>
    entry({ kind: 'Swap', from: PRIVATE_BALANCE, amount, sold });
  const moved = (a: Activity, scope: 'all' | 'private' | 'public' = 'all') =>
    netInflow([a], list, scope, T0, T0 + DAY, [WALLET], () => null);

  it('counts buying one as money out, so it does not read as a loss', () => {
    const buy = swap('+210.3 PONS·39dB', '0.02 ETH');
    expect(moved(buy)).toBe(-40);
    expect(moved(buy, 'private')).toBe(-40);
    expect(moved(buy, 'public')).toBe(0);
  });

  it('counts selling one as money in', () => {
    expect(moved(swap('+0.01 ETH', '100 PONS·39dB'))).toBe(20);
  });

  it('leaves a swap between listed tokens alone', () => {
    expect(moved(swap('+2000 USDC', '1 ETH'))).toBe(0);
  });
});

describe('change over the window', () => {
  const pts = (...v: number[]) => v.map((x, i) => ({ t: T0 + i * 60_000, v: x }));

  it('needs two points', () => {
    expect(changeOf(pts(100), () => 0)).toBeNull();
  });

  it('takes money moved in out of the gain', () => {
    const c = changeOf(pts(1000, 1600), () => 500)!;
    expect(c.change).toBe(600);
    expect(c.moved).toBe(500);
    expect(c.usd).toBe(100);
    expect(c.pct).toBeCloseTo(0.1);
  });

  it('measures a loss, and a start from nothing against what came in', () => {
    expect(changeOf(pts(1000, 900), () => 0)!.usd).toBe(-100);
    const fresh = changeOf(pts(0, 1050), () => 1000)!;
    expect(fresh.usd).toBe(50);
    expect(fresh.pct).toBeCloseTo(0.05);
    expect(changeOf(pts(0, 0), () => 0)!.pct).toBeNull();
  });
});

describe('value from past prices', () => {
  // ETH climbs from 1,000 to 2,000 over the day; the live price is 2,000.
  const prices: PriceHistory = {
    ETH: [
      { t: T0 - DAY, v: 1000 },
      { t: T0, v: 2000 },
    ],
    USDC: [
      { t: T0 - DAY, v: 1 },
      { t: T0, v: 1 },
    ],
  };
  const base = {
    prices,
    scope: 'all' as const,
    now: T0,
    span: DAY,
    step: RANGE_STEP['1D'],
  };

  it('values the holdings of now at each step, ending on the live total', () => {
    const out = pricedSeries({
      ...base,
      held: [{ symbol: 'ETH', amount: 1, price: 2000 }],
      live: 2000,
      list: [],
    })!;
    expect(out.points).toHaveLength(DAY / RANGE_STEP['1D'] + 1);
    expect(out.points[0]).toEqual({ t: T0 - DAY, v: 1000 });
    expect(out.points[144]!.v).toBeCloseTo(1500);
    expect(out.points.at(-1)).toEqual({ t: T0, v: 2000 });
    expect(out.since).toBe(Infinity);
  });

  it('scales the past to the live price when the last reading lags it', () => {
    const out = pricedSeries({
      ...base,
      held: [{ symbol: 'ETH', amount: 1, price: 2100 }],
      live: 2100,
      list: [],
    })!;
    expect(out.points[0]!.v).toBeCloseTo(1050);
  });

  it('follows recorded balance changes and assumes the earliest holdings before them', () => {
    // Holding 500 USDC until six hours ago, then 1 ETH was bought on top (at its recorded price of 1,750).
    const list: Snapshot[] = [
      { t: T0 - 20 * HOUR, v: { all: 500 }, p: { ETH: 1166.67, USDC: 1 } },
      { t: T0 - 6 * HOUR, v: { all: 2250 }, p: { ETH: 1750, USDC: 1 } },
      { t: T0 - 6 * HOUR + MINUTE, v: { all: 2250 }, p: { ETH: 1750.5, USDC: 1 } },
    ];
    const out = pricedSeries({
      ...base,
      held: [
        { symbol: 'ETH', amount: 1, price: 2000 },
        { symbol: 'USDC', amount: 500, price: 1 },
      ],
      live: 2500,
      list,
    })!;
    // Before the change the line is the recorded share of today's holdings: about 500 / 1,666.67 of them.
    const before = out.points.find((p) => p.t >= T0 - 12 * HOUR)!;
    expect(before.v).toBeCloseTo((500 / 1666.67) * 2000, 0);
    // From the change on, the holdings are today's.
    const after = out.points.find((p) => p.t >= T0 - 3 * HOUR)!;
    expect(after.v).toBeCloseTo(1875 + 500, 0);
    expect(out.since).toBe(T0 - 20 * HOUR);
  });

  it('ignores small gaps between a snapshot and its own prices', () => {
    const list: Snapshot[] = [{ t: T0 - 2 * HOUR, v: { all: 1917.1 }, p: { ETH: 1916.67 } }];
    const out = pricedSeries({
      ...base,
      held: [{ symbol: 'ETH', amount: 1, price: 2000 }],
      live: 2000,
      list,
    })!;
    expect(out.points[0]!.v).toBe(1000);
  });

  it('reads one network and scope from the snapshots', () => {
    const list: Snapshot[] = [
      { t: T0 - 2 * HOUR, v: { all: 9999 }, c: { base: { public: 0 } }, p: { ETH: 1900 } },
    ];
    const out = pricedSeries({
      ...base,
      scope: 'public',
      chain: 'base',
      held: [{ symbol: 'ETH', amount: 1, price: 2000 }],
      live: 2000,
      list,
    })!;
    // Nothing was held there two hours ago, so the line is empty until the end.
    expect(out.points[0]!.v).toBe(0);
    expect(out.points.at(-1)!.v).toBe(2000);
  });

  it('gives up when a held token has no past prices, or nothing is held', () => {
    const held = [{ symbol: 'DAI' as const, amount: 10, price: 1 }];
    expect(pricedSeries({ ...base, held, live: 10, list: [] })).toBeNull();
    expect(pricedSeries({ ...base, held: [], live: 0, list: [] })).toBeNull();
  });
});

describe('the private balance from its own moves', () => {
  const prices: PriceHistory = {
    ETH: [
      { t: T0 - DAY, v: 1000 },
      { t: T0, v: 2000 },
    ],
    NVDA: [
      { t: T0 - DAY, v: 140 },
      { t: T0, v: 140 },
    ],
  };
  const move = (ago: number, symbol: Move['symbol'], amount: number, swap = false): Move => ({
    t: T0 - ago,
    symbol,
    amount,
    swap,
  });
  const series = (moves: Move[], live = 0, span = DAY) =>
    movesSeries({
      moves,
      prices,
      priceNow: (s) => (s === 'ETH' ? 2000 : 140),
      live,
      now: T0,
      span,
      step: RANGE_STEP['1D'],
    });
  const at = (points: { t: number; v: number }[], ago: number) =>
    points.findLast((p) => p.t <= T0 - ago)!.v;

  it('still shows what was held after all of it was withdrawn', () => {
    const { points, inflow, paidIn } = series([
      move(12 * HOUR, 'ETH', 1),
      move(6 * HOUR, 'ETH', -1),
    ])!;
    expect(at(points, 13 * HOUR)).toBe(0);
    expect(at(points, 12 * HOUR)).toBeCloseTo(1500);
    expect(at(points, 6 * HOUR + 1)).toBeCloseTo(1750, 0);
    expect(at(points, 6 * HOUR)).toBe(0);
    expect(points.at(-1)).toEqual({ t: T0, v: 0 });
    // $1,500 came in and $1,750 went out: the $250 between them is what the ether gained inside.
    const change = changeOf(points, inflow, paidIn)!;
    expect(change.usd).toBeCloseTo(250);
    expect(change.pct).toBeCloseTo(250 / 1500);
  });

  it('keeps a balance held for less than a step', () => {
    const { points } = series([move(100_000, 'ETH', 1), move(50_000, 'ETH', -1)])!;
    expect(Math.max(...points.map((p) => p.v))).toBeGreaterThan(1990);
  });

  it('takes a swap as neither money in nor out, unless one side is not counted', () => {
    const swap = [
      move(12 * HOUR, 'ETH', 1),
      move(6 * HOUR, 'ETH', -1, true),
      move(6 * HOUR, 'NVDA', 12.5, true),
    ];
    const { points, inflow } = series(swap, 1750)!;
    expect(at(points, 5 * HOUR)).toBeCloseTo(1750);
    expect(inflow(T0 - 7 * HOUR, T0)).toBe(0);
    const away = [swap[0]!, swap[1]!, { ...swap[2]!, symbol: 'NOT-LISTED' as Move['symbol'] }];
    expect(series(away)!.inflow(T0 - 7 * HOUR, T0)).toBeCloseTo(-1750);
  });

  it('gives up without a price history for something held, or with nothing ever held', () => {
    expect(series([move(HOUR, 'DAI', 5)])).toBeNull();
    expect(series([])).toBeNull();
    expect(firstMove([])).toBeNull();
  });

  it('picks the shortest range that reaches back far enough', () => {
    expect(coveringRange(2 * HOUR)).toBe('1D');
    expect(coveringRange(2 * DAY)).toBe('1W');
    expect(coveringRange(900 * DAY)).toBe('All');
  });
});
