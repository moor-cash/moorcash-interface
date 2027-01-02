import { PRIVATE_BALANCE, isDollar, type Activity, type Symbol } from './market';
import { flowSign, parseAmount, type Scope } from './portfolioHistory';

/** A dollar figure and its share of what it was measured against; null when nothing was put in. */
export type Return = { usd: number; pct: number | null };

export type Returns = {
  /** What the tokens held now are worth over what they cost. Null when any of them has no known cost. */
  unrealized: Return | null;
  /** What swaps got for a token over what it cost. Null when any swap could not be priced. */
  realized: Return | null;
  total: Return | null;
  /** What one of each held token cost, and what the whole of it has earned since; only those with a known cost. */
  each: Map<Symbol, { cost: number; earned: Return }>;
};

export type Held = { symbol: Symbol; amount: number; value: number | null };

type Amount = { symbol: Symbol; amount: number };
type Lot = { qty: number; cost: number; known: boolean };

/** Held amounts within half a percent of the recorded ones still match: fees and rounding take a little. */
const SLACK = 0.005;

/** A deposit is where Moor first sees a token, so across the whole wallet it sets the cost; elsewhere it is a move. */
const signOf = (a: Activity, scope: Scope, wallets: readonly string[]) =>
  a.kind === 'Deposit' && scope === 'all' ? 1 : flowSign(a, scope, wallets);

const ratio = (usd: number, base: number): Return => ({ usd, pct: base > 0 ? usd / base : null });

/**
 * Returns read from the recorded activity alone. A token's cost is its price when it was deposited, received or
 * bought in a swap, at the price this browser recorded near that moment. Where it recorded none, a dollar coin counts as
 * a dollar, and what a swap brought counts as what was paid for it. Sending or withdrawing takes tokens away
 * at their average cost; only a swap realizes a gain or loss, one to another network once it has arrived there.
 * Anything that cannot be priced leaves its figure unknown rather than guessed.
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

  const sell = (basis: { cost: number; known: boolean }, got: Amount, price: number | null) => {
    if (!basis.known || price === null) realizedKnown = false;
    else {
      realized += got.amount * price - basis.cost;
      soldCost += basis.cost;
    }
    add(got.symbol, got.amount, price);
  };
  /** What left for another network and has yet to be matched with what came in there, by the way it took. */
  const away = new Map<string, { cost: number; known: boolean; worth: number | null }[]>();
  const onWay = (from: string, to: string) => {
    const way = `${from}>${to}`;
    if (!away.has(way)) away.set(way, []);
    return away.get(way)!;
  };

  // The list comes newest first, and entries of the same second keep the order they have before sorting.
  const dated = activity
    .filter((a) => a.status === 'Completed')
    .reverse()
    .sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  for (const a of dated) {
    const t = a.time === undefined ? null : a.time * 1000;
    const got = parseAmount(a.amount);
    if (!got) continue;
    const price = (s: Symbol) => (t === null ? null : priceAt(s, t)) ?? (isDollar(s) ? 1 : null);
    const worthOf = ({ symbol, amount }: Amount) => {
      const each = price(symbol);
      return each === null ? null : each * amount;
    };
    /** The price of what came in, or else what was paid for each of it. */
    const priceOr = (paid: number | null) =>
      price(got.symbol) ?? (paid === null || got.amount === 0 ? null : paid / got.amount);

    if (a.kind === 'Swap') {
      // Swaps happen inside the private balance; the public wallet never sees them.
      if (scope === 'public' || a.from !== PRIVATE_BALANCE) continue;
      if (a.across) {
        if (a.isReturn) continue;
        if (a.amount.startsWith('+')) {
          const basis = onWay(a.across, a.chain).shift();
          if (basis) sell(basis, got, priceOr(basis.worth));
          else add(got.symbol, got.amount, price(got.symbol));
          continue;
        }
        const basis = take(got.symbol, got.amount);
        const isOwn = wallets.some((wallet) => wallet.toLowerCase() === a.to?.toLowerCase());
        if (a.to === PRIVATE_BALANCE)
          onWay(a.chain, a.across).push({ ...basis, worth: worthOf(got) });
        else if (isOwn && scope === 'all') {
          if (a.received) sell(basis, a.received, price(a.received.symbol));
          else realizedKnown = false;
        }
        continue;
      }
      const sold = a.sold ? parseAmount(a.sold) : null;
      if (!sold) {
        realizedKnown = false;
        add(got.symbol, got.amount, null);
        continue;
      }
      sell(take(sold.symbol, sold.amount), got, priceOr(worthOf(sold)));
      continue;
    }

    const sign = signOf(a, scope, wallets);
    if (sign > 0) add(got.symbol, got.amount, price(got.symbol));
    else if (sign < 0) take(got.symbol, got.amount);
  }

  let worth = 0;
  let cost = 0;
  let unrealizedKnown = true;
  const each: Returns['each'] = new Map();
  for (const h of held) {
    if (h.amount <= 0) continue;
    const l = lots.get(h.symbol);
    if (!l || !l.known || h.value === null || h.amount > l.qty * (1 + SLACK)) {
      unrealizedKnown = false;
      continue;
    }
    const paid = l.cost * Math.min(1, h.amount / l.qty);
    worth += h.value;
    cost += paid;
    each.set(h.symbol, { cost: l.cost / l.qty, earned: ratio(h.value - paid, paid) });
  }

  const unrealized = unrealizedKnown ? ratio(worth - cost, cost) : null;
  const done = realizedKnown ? ratio(realized, soldCost) : null;
  return {
    unrealized,
    realized: done,
    each,
    total: unrealized && done ? ratio(unrealized.usd + done.usd, cost + soldCost) : null,
  };
}
