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
});
