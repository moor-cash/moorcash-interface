import { PRIVATE_BALANCE, type Activity, type Symbol } from './market';
import { flowSign, parseAmount, type Scope } from './portfolioHistory';

/** A dollar figure and its share of what it was measured against; null when nothing was put in. */
export type Return = { usd: number; pct: number | null };

export type Returns = {
  /** What the tokens held now are worth over what they cost. Null when any of them has no known cost. */
  unrealized: Return | null;
  /** What swaps got for a token over what it cost. Null when any swap could not be priced. */
  realized: Return | null;
  total: Return | null;
};

export type Held = { symbol: Symbol; amount: number; value: number | null };

type Lot = { qty: number; cost: number; known: boolean };

/** Held amounts within half a percent of the recorded ones still match: fees and rounding take a little. */
const SLACK = 0.005;

/** A deposit is where Moor first sees a token, so across the whole wallet it sets the cost; elsewhere it is a move. */
const signOf = (a: Activity, scope: Scope, wallets: readonly string[]) =>
  a.kind === 'Deposit' && scope === 'all' ? 1 : flowSign(a, scope, wallets);

const ratio = (usd: number, base: number): Return => ({ usd, pct: base > 0 ? usd / base : null });

/**
 * Returns read from the recorded activity alone. A token's cost is its price when it was deposited, received or
 * bought in a swap, at the price this browser recorded near that moment. Sending or withdrawing takes tokens away
 * at their average cost; only a swap realizes a gain or loss. Anything that cannot be priced leaves its figure
 * unknown rather than guessed.
 */
export function returnsOf({
  activity,
  scope,
  wallets,
  held,
  priceAt,
}: {
  activity: Activity[];
  scope: Scope;
  wallets: readonly string[];
  held: Held[];
  priceAt: (symbol: Symbol, t: number) => number | null;
}): Returns {
  const lots = new Map<Symbol, Lot>();
  const lot = (s: Symbol) => {
    let l = lots.get(s);
    if (!l) lots.set(s, (l = { qty: 0, cost: 0, known: true }));
    return l;
  };
  const take = (s: Symbol, qty: number) => {
    const l = lot(s);
    if (qty > l.qty * (1 + SLACK)) l.known = false;
    const share = l.qty > 0 ? Math.min(1, qty / l.qty) : 1;
    const cost = l.cost * share;
    l.qty = Math.max(0, l.qty - qty);
    l.cost -= cost;
    return { cost, known: l.known };
  };
  const add = (s: Symbol, qty: number, price: number | null) => {
    const l = lot(s);
    l.qty += qty;
    if (price === null) l.known = false;
    else l.cost += qty * price;
  };

  let realized = 0;
  let soldCost = 0;
  let realizedKnown = true;

  const dated = activity
    .filter((a) => a.status === 'Completed')
    .sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  for (const a of dated) {
    const t = a.time === undefined ? null : a.time * 1000;
    const got = parseAmount(a.amount);
    if (!got) continue;
    const price = (s: Symbol) => (t === null ? null : priceAt(s, t));

    if (a.kind === 'Swap') {
      // Swaps happen inside the private balance; the public wallet never sees them.
      if (scope === 'public' || a.from !== PRIVATE_BALANCE) continue;
      const sold = a.sold ? parseAmount(a.sold) : null;
      const outPrice = price(got.symbol);
      if (!sold) {
        realizedKnown = false;
        add(got.symbol, got.amount, null);
        continue;
      }
      const basis = take(sold.symbol, sold.amount);
      if (!basis.known || outPrice === null) realizedKnown = false;
      else {
        realized += got.amount * outPrice - basis.cost;
        soldCost += basis.cost;
      }
      add(got.symbol, got.amount, outPrice);
      continue;
    }

    const sign = signOf(a, scope, wallets);
    if (sign > 0) add(got.symbol, got.amount, price(got.symbol));
    else if (sign < 0) take(got.symbol, got.amount);
  }

  let worth = 0;
  let cost = 0;
  let unrealizedKnown = true;
  for (const h of held) {
    if (h.amount <= 0) continue;
    const l = lots.get(h.symbol);
    if (!l || !l.known || h.value === null || h.amount > l.qty * (1 + SLACK)) {
      unrealizedKnown = false;
      continue;
    }
    worth += h.value;
    cost += l.cost * Math.min(1, h.amount / l.qty);
  }

  const unrealized = unrealizedKnown ? ratio(worth - cost, cost) : null;
  const done = realizedKnown ? ratio(realized, soldCost) : null;
  return {
    unrealized,
    realized: done,
    total: unrealized && done ? ratio(unrealized.usd + done.usd, cost + soldCost) : null,
  };
}
