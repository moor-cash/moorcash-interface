import { describe, expect, it } from 'vitest';

import { PRIVATE_BALANCE, type Activity, type Symbol } from '../src/lib/market';
import { returnsOf, type Held } from '../src/lib/returns';

const WALLET = '0xabc0000000000000000000000000000000000001';
const T = Date.UTC(2026, 11, 1) / 1000;

const entry = (over: Partial<Activity>): Activity => ({
  id: 'x',
  chain: 'local',
  scope: 'public',
  kind: 'Deposit',
  title: '',
  amount: '+1 ETH',
  status: 'Completed',
  time: T,
  from: WALLET,
  to: PRIVATE_BALANCE,
  ...over,
});

const prices: Partial<Record<Symbol, number>> = { ETH: 2000, USDC: 1, DAI: 1 };
const priceAt = (s: Symbol) => prices[s] ?? null;
const held = (symbol: Symbol, amount: number, value: number | null): Held => ({
  symbol,
  amount,
  value,
});

describe('returns', () => {
  it('is zero for an empty wallet with no history', () => {
    const r = returnsOf({ activity: [], scope: 'all', wallets: [WALLET], held: [], priceAt });
    expect(r.unrealized).toEqual({ usd: 0, pct: null });
    expect(r.realized).toEqual({ usd: 0, pct: null });
    expect(r.total).toEqual({ usd: 0, pct: null });
  });

  it('measures a deposit against its price on the day', () => {
    const r = returnsOf({
      activity: [entry({})],
      scope: 'private',
      wallets: [WALLET],
      held: [held('ETH', 1, 2500)],
      priceAt,
    });
    expect(r.unrealized?.usd).toBe(500);
    expect(r.unrealized?.pct).toBeCloseTo(0.25);
    expect(r.total?.usd).toBe(500);
  });

  it('leaves the figure unknown when a held token has no recorded cost', () => {
    const r = returnsOf({
      activity: [],
      scope: 'public',
      wallets: [WALLET],
      held: [held('ETH', 1, 2000)],
      priceAt,
    });
    expect(r.unrealized).toBeNull();
    expect(r.total).toBeNull();
    expect(r.realized).toEqual({ usd: 0, pct: null });
  });

  it('leaves the figure unknown when the price then was not recorded', () => {
    const r = returnsOf({
      activity: [entry({})],
      scope: 'private',
      wallets: [WALLET],
      held: [held('ETH', 1, 2000)],
      priceAt: () => null,
    });
    expect(r.unrealized).toBeNull();
  });

  it('realizes a swap against the average cost of what was sold', () => {
    const swap = entry({
      id: 's',
      kind: 'Swap',
      amount: '+3,000 USDC',
      sold: '1 ETH',
      pair: ['ETH', 'USDC'],
      from: PRIVATE_BALANCE,
      time: T + 60,
    });
    // Deposited at $2,000, sold for 3,000 USDC: $1,000 realized on a $2,000 cost.
    const r = returnsOf({
      activity: [swap, entry({ amount: '+1 ETH' })],
      scope: 'private',
      wallets: [WALLET],
      held: [held('USDC', 3000, 3000)],
      priceAt,
    });
    expect(r.realized?.usd).toBe(1000);
    expect(r.realized?.pct).toBeCloseTo(0.5);
    expect(r.unrealized?.usd).toBe(0);
    expect(r.total?.usd).toBe(1000);
    expect(r.total?.pct).toBeCloseTo(1000 / 5000);
  });

  it('takes sends out at average cost without realizing anything', () => {
    const r = returnsOf({
      activity: [
        entry({ amount: '+2 ETH' }),
        entry({
          id: 'o',
          kind: 'Send',
          amount: '−1 ETH',
          from: PRIVATE_BALANCE,
          to: '0xother',
          time: T + 60,
        }),
      ],
      scope: 'private',
      wallets: [WALLET],
      held: [held('ETH', 1, 2200)],
      priceAt,
    });
    expect(r.unrealized?.usd).toBe(200);
    expect(r.realized?.usd).toBe(0);
  });

  it('counts public tokens never deposited as unknown across the whole wallet', () => {
    const r = returnsOf({
      activity: [entry({})],
      scope: 'all',
      wallets: [WALLET],
      held: [held('ETH', 3, 6000)],
      priceAt,
    });
    expect(r.unrealized).toBeNull();
  });

  describe('of a swap between two networks', () => {
    const deposit = entry({ amount: '+1 ETH' });
    const left = entry({
      ...{ id: 'out', kind: 'Swap', amount: '−1 ETH', chain: 'robinhood', across: 'base' },
      ...{ from: PRIVATE_BALANCE, to: PRIVATE_BALANCE, time: T + 60 },
    });
    const came = entry({
      ...{ id: 'in', kind: 'Swap', amount: '+1,990 USDC', chain: 'base', across: 'robinhood' },
      ...{ from: PRIVATE_BALANCE, to: PRIVATE_BALANCE, time: T + 90 },
    });
    const of = (activity: Activity[], ...have: Held[]) =>
      returnsOf({ activity, scope: 'private', wallets: [WALLET], held: have, priceAt });

    it('realizes what came in over what the sold token cost', () => {
      const r = of([deposit, left, came], held('USDC', 1990, 1990));
      expect(r.realized?.usd).toBeCloseTo(-10);
      expect(r.unrealized?.usd).toBeCloseTo(0);
    });

    it('realizes nothing while it is on its way, or where only one of the networks is looked at', () => {
      expect(of([deposit, left]).realized?.usd).toBe(0);
      expect(of([came], held('USDC', 1990, 2000)).unrealized?.usd).toBeCloseTo(10);
    });

    it('leaves the cost as it was when the money came back', () => {
      const failed = { ...left, status: 'Failed' as const };
      const back = { ...came, amount: '+0.999 ETH', chain: 'robinhood' as const, isReturn: true };
      const r = of([deposit, failed, back], held('ETH', 0.999, 2497.5));
      expect(r.unrealized?.usd).toBeCloseTo(499.5);
      expect(r.realized?.usd).toBe(0);
    });

    it('takes the sold token away when it was paid to somebody else', () => {
      const r = of([deposit, { ...left, to: '0xother' }]);
      expect(r.realized?.usd).toBe(0);
      expect(r.unrealized?.usd).toBe(0);
    });
  });

  it('knows what each token cost and what it has earned since', () => {
    const r = returnsOf({
      activity: [entry({ amount: '+2 ETH' })],
      scope: 'private',
      wallets: [WALLET],
      held: [held('ETH', 2, 5000), held('DAI', 3, 3)],
      priceAt,
    });
    expect(r.each.get('ETH')).toMatchObject({ cost: 2000, earned: { usd: 1000, pct: 0.25 } });
    expect(r.each.has('DAI')).toBe(false);
  });
});

describe('entries of the same second', () => {
  it('count in the order they happened, which the newest-first list has backwards', () => {
    const r = returnsOf({
      activity: [
        entry({ kind: 'Send', amount: '−20 USDC', from: PRIVATE_BALANCE, to: 'moor1other' }),
        entry({ kind: 'Swap', from: PRIVATE_BALANCE, amount: '+31 USDC', sold: '0.02 ETH' }),
        entry({ amount: '+1 ETH', time: T - 60 }),
      ],
      scope: 'private',
      wallets: [WALLET],
      held: [held('USDC', 11, 11)],
      priceAt,
    });
    expect(r.each.get('USDC')).toMatchObject({ cost: 1 });
    expect(r.unrealized?.usd).toBe(0);
  });
});

describe('a swap when nothing was recorded near it', () => {
  const unpriced = () => null;
  const swap = (sold: string, amount: string, over: Partial<Activity> = {}) =>
    entry({ kind: 'Swap', from: PRIVATE_BALANCE, sold, amount, ...over });
  const read = (activity: Activity[], list: Held[], at: (s: Symbol, t: number) => number | null) =>
    returnsOf({ activity, scope: 'private', wallets: [WALLET], held: list, priceAt: at });

  it('is priced by the dollars paid in it', () => {
    const buy = [entry({ amount: '+3000 USDC', time: T - 60 }), swap('-3000 USDC', '+1.5 ETH')];
    const r = read(buy, [held('ETH', 1.5, 3600)], unpriced);
    expect(r.each.get('ETH')).toMatchObject({ cost: 2000, earned: { usd: 600 } });
    expect(r.realized?.usd).toBe(0);
  });

  it('is priced by the dollars got for it', () => {
    const at = (s: Symbol, t: number) => (t < T * 1000 ? priceAt(s) : null);
    const r = read(
      [entry({ time: T - 60 }), swap('-1 ETH', '+2500 USDC')],
      [held('USDC', 2500, 2500)],
      at,
    );
    expect(r.realized?.usd).toBe(500);
    expect(r.each.get('USDC')).toMatchObject({ cost: 1 });
  });

  it('is priced by the dollars that left for it on another network', () => {
    const across = { kind: 'Swap', from: PRIVATE_BALANCE, to: PRIVATE_BALANCE } as const;
    const r = read(
      [
        entry({ amount: '+600 USDC', time: T - 60 }),
        entry({ ...across, chain: 'base', across: 'solana', amount: '−600 USDC' }),
        entry({ ...across, chain: 'solana', across: 'base', amount: '+10 SOL', time: T + 30 }),
      ],
      [held('SOL', 10, 650)],
      unpriced,
    );
    expect(r.each.get('SOL')).toMatchObject({ cost: 60, earned: { usd: 50 } });
    expect(r.realized?.usd).toBe(0);
  });

  it('stays unknown between two tokens without a dollar among them', () => {
    const r = read(
      [entry({ time: T - 60 }), swap('-1 ETH', '+30 BNB')],
      [held('BNB', 30, 2100)],
      unpriced,
    );
    expect(r.each.get('BNB')).toBeUndefined();
    expect(r.unrealized).toBeNull();
    expect(r.realized).toBeNull();
  });

  it('keeps to the recorded price where there is one', () => {
    const r = read(
      [entry({ amount: '+3000 USDC', time: T - 60 }), swap('-3000 USDC', '+1.5 ETH')],
      [held('ETH', 1.5, 3000)],
      priceAt,
    );
    expect(r.each.get('ETH')).toMatchObject({ cost: 2000 });
  });
});
