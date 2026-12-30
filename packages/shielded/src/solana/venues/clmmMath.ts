/** 1 in the 64.64 fixed point that prices are kept in, as square roots of token 1 per token 0. */
const ONE = 1n << 64n;
/** Fees are millionths of an amount. */
export const FEE_UNIT = 1_000_000n;
/** A dynamic fee never takes more than a tenth. */
const HIGHEST_FEE = 100_000n;

export const FIRST_TICK = -443_636;
export const LAST_TICK = 443_636;

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
const least = (a: bigint, b: bigint) => (a < b ? a : b);
/** What has to be added to `amount` so that a fee of `rate` on the sum leaves `amount`. */
const feeOnTop = (amount: bigint, rate: bigint) => ceilDiv(amount * rate, FEE_UNIT - rate);

/** 1.0001^(-2^i / 2) for each bit i of a tick, with the rounding of the program's own table. */
const TICK_FACTORS = [
  0xfffcb933bd6fb800n,
  0xfff97272373d4000n,
  0xfff2e50f5f657000n,
  0xffe5caca7e10f000n,
  0xffcb9843d60f7000n,
  0xff973b41fa98e800n,
  0xff2ea16466c9b000n,
  0xfe5dee046a9a3800n,
  0xfcbe86c7900bb000n,
  0xf987a7253ac65800n,
  0xf3392b0822bb6000n,
  0xe7159475a2caf000n,
  0xd097f3bdfd2f2000n,
  0xa9f746462d9f8000n,
  0x70d869a156f31c00n,
  0x31be135f97ed3200n,
  0x09aa508b5b85a500n,
  0x005d6af8dedc582cn,
  0x00002216e584f5fan,
];

/** The square root of the price at a tick: 1.0001^(tick / 2). */
export function sqrtPriceAt(tick: number): bigint {
  if (tick < FIRST_TICK || tick > LAST_TICK) throw new RangeError(`no price at tick ${tick}`);
  const bits = Math.abs(tick);
  const price = TICK_FACTORS.reduce(
    (product, factor, i) => ((bits >> i) & 1 ? (product * factor) >> 64n : product),
    ONE,
  );
  return tick > 0 ? (ONE * ONE - 1n) / price : price;
}

/** No swap moves the price onto the very first or last tick. */
const LOWEST_PRICE = sqrtPriceAt(FIRST_TICK) + 1n;
const HIGHEST_PRICE = sqrtPriceAt(LAST_TICK) - 1n;

const withinReach = (price: bigint) => {
  if (price < LOWEST_PRICE) return LOWEST_PRICE;
  return price > HIGHEST_PRICE ? HIGHEST_PRICE : price;
};

/** What is sold and where the pool takes its fee. */
export interface Side {
  /** Token 0 is sold, so the price falls. */
  selling0: boolean;
  /** The fee comes out of what is sold; otherwise out of what is bought. */
  feeOnInput: boolean;
}

export interface Fill {
  /** What is gone from the amount to sell, the fee in it included. */
  paid: bigint;
  /** What the buyer has got, less the fee in it. */
  received: bigint;
}

const boughtFor = (out: bigint, rate: bigint, side: Side) =>
  side.feeOnInput ? out : out - ceilDiv(out * rate, FEE_UNIT);

/**
 * Sells up to `amount` while the price moves from `price` to `target` over constant liquidity. `reached` is false when the
 * amount ends before the target: then all of it is paid.
 */
export function sellTowards(
  target: bigint,
  price: bigint,
  liquidity: bigint,
  amount: bigint,
  rate: bigint,
  side: Side,
): Fill & { reached: boolean } {
  const usable = side.feeOnInput ? (amount * (FEE_UNIT - rate)) / FEE_UNIT : amount;
  const needed = soldBetween(price, target, liquidity, side.selling0);
  const reached = usable >= needed;
  const end = reached ? target : priceAfter(price, liquidity, usable, side.selling0);
  return {
    reached,
    paid: reached ? needed + (side.feeOnInput ? feeOnTop(needed, rate) : 0n) : amount,
    received: boughtFor(boughtBetween(price, end, liquidity, side.selling0), rate, side),
  };
}

function soldBetween(from: bigint, to: bigint, liquidity: bigint, selling0: boolean): bigint {
  return selling0
    ? ceilDiv(liquidity * (from - to) * ONE, from * to)
    : ceilDiv(liquidity * (to - from), ONE);
}

function boughtBetween(from: bigint, to: bigint, liquidity: bigint, selling0: boolean): bigint {
  return selling0 ? (liquidity * (from - to)) / ONE : (liquidity * (to - from) * ONE) / (from * to);
}

function priceAfter(price: bigint, liquidity: bigint, sold: bigint, selling0: boolean): bigint {
  const scaled = liquidity * ONE;
  return selling0
    ? ceilDiv(scaled * price, scaled + sold * price)
    : price + (sold * ONE) / liquidity;
}

/** Sells up to `amount` to the `orders` that wait at a tick, all at the price of that tick. */
export function fillOrders(
  orders: bigint,
  price: bigint,
  amount: bigint,
  rate: bigint,
  side: Side,
): Fill & { left: bigint } {
  if (orders === 0n || amount === 0n) return { paid: 0n, received: 0n, left: orders };
  const square = price * price;
  const [worth, unit] = side.selling0 ? [square / ONE, ONE] : [ONE, ceilDiv(square, ONE)];
  const usable = side.feeOnInput ? amount - ceilDiv(amount * rate, FEE_UNIT) : amount;
  const wanted = (usable * worth) / unit;
  if (wanted <= orders) {
    return { paid: amount, received: boughtFor(wanted, rate, side), left: orders - wanted };
  }
  const needed = ceilDiv(orders * unit, worth);
  return {
    paid: needed + (side.feeOnInput ? feeOnTop(needed, rate) : 0n),
    received: boughtFor(orders, rate, side),
    left: 0n,
  };
}

/** A pool's own record of how much its price has moved lately, from which its fee follows. */
export interface Volatility {
  /** Seconds a pool must rest before the record starts anew, and after which nothing of it counts. */
  filterPeriod: bigint;
  decayPeriod: bigint;
  /** Ten thousandths of the record that are kept between the two. */
  kept: bigint;
  control: bigint;
  most: bigint;
  /** The group of ticks the movement is counted from. */
  from: number;
  base: bigint;
  accumulated: bigint;
  updated: bigint;
}

/** The fee while the price is in a group of ticks, a group being one tick spacing wide. */
export interface Fee {
  rate: bigint;
  /** Whether the groups that follow have the same fee. */
  steady: boolean;
}
export type FeeSchedule = (group: number) => Fee;

const GROUP_WEIGHT = 10_000n;
const DYNAMIC_FEE_UNIT = 100_000n * GROUP_WEIGHT * GROUP_WEIGHT;

/** A pool's fee during a swap that starts in `group` at `time`. */
export function feeSchedule(
  tradeFee: bigint,
  volatility: Volatility | null,
  spacing: number,
  group: number,
  time: bigint,
): FeeSchedule {
  if (!volatility) return () => ({ rate: tradeFee, steady: true });
  const { control, most } = volatility;
  const { from, base } = startOf(volatility, group, time);
  return (now) => {
    const moved = least(most, base + BigInt(Math.abs(from - now)) * GROUP_WEIGHT);
    const distance = moved * BigInt(spacing);
    const dynamic = ceilDiv(control * distance * distance, DYNAMIC_FEE_UNIT);
    return { rate: least(HIGHEST_FEE, tradeFee + dynamic), steady: moved === most };
  };
}

/** Trades that follow each other closely count as one movement; after a rest it is counted from where the price is. */
function startOf(v: Volatility, group: number, time: bigint): Pick<Volatility, 'from' | 'base'> {
  const idle = time > v.updated ? time - v.updated : 0n;
  if (idle < v.filterPeriod) return v;
  return { from: group, base: idle < v.decayPeriod ? (v.accumulated * v.kept) / 10_000n : 0n };
}

/** One place where a pool's liquidity changes or orders wait. */
export interface Tick {
  index: number;
  /** Whether positions begin or end here; without any, only orders wait. */
  bounds: boolean;
  /** What the liquidity gains when the price rises past it. */
  net: bigint;
  /** What is for sale here at the tick's own price. */
  orders: bigint;
}

/** Compute units: the call itself, each tick crossed, each other move of the price and each tick array. */
const UNITS = { call: 75_000, crossing: 9_500, move: 8_800, array: 2_500 } as const;
/** A call that may take more than this leaves too little of a transaction's 1.4 million for the rest of it. */
const MOST_UNITS = 900_000;

/** An amount being sold: the price moves from tick to tick for as long as the amount lasts. */
export class Sale {
  received = 0n;
  /** The numbers of the tick arrays it has come to, in order. */
  readonly arrays: number[] = [];
  private crossed = 0;
  private moves = 0;
  private rate = 0n;

  constructor(
    private remaining: bigint,
    private price: bigint,
    private liquidity: bigint,
    /** The group of ticks the price is in. */
    private group: number,
    private readonly spacing: number,
    private readonly side: Side,
    private readonly fee: FeeSchedule,
  ) {}

  /** Whether everything is sold. */
  get ended(): boolean {
    return this.remaining === 0n;
  }

  /** The most compute units the program takes for all of this. */
  get units(): number {
    return (
      UNITS.call +
      UNITS.crossing * this.crossed +
      UNITS.move * Math.max(0, this.moves - this.crossed) +
      UNITS.array * this.arrays.length
    );
  }

  get overBudget(): boolean {
    return this.units > MOST_UNITS;
  }

  /** Moves the price to a tick, or as far as the amount goes; whether it got there. */
  moveTo(tick: number): boolean {
    while (!this.overBudget) {
      const { rate, steady } = this.fee(this.group);
      const edge = steady || this.liquidity === 0n ? tick : this.edgeBefore(tick);
      const price = sqrtPriceAt(edge);
      if (!this.sellTo(withinReach(price), rate)) return false;
      this.group = edge / this.spacing - (this.side.selling0 ? 1 : 0);
      if (edge === tick) return this.price === price;
      if (this.ended) return false;
    }
    return false;
  }

  /** Passes the tick the price is at: its orders are filled first, and only then does the liquidity change. */
  cross({ bounds, net, orders }: Tick): void {
    const fill = fillOrders(orders, this.price, this.remaining, this.rate, this.side);
    this.take(fill);
    if (!bounds || fill.left > 0n) return;
    this.liquidity += this.side.selling0 ? -net : net;
    this.crossed++;
  }

  /** The end of the group the price is in, where the fee changes, unless the tick comes first. */
  private edgeBefore(tick: number): number {
    return this.side.selling0
      ? Math.max(tick, this.group * this.spacing)
      : Math.min(tick, (this.group + 1) * this.spacing);
  }

  private sellTo(target: bigint, rate: bigint): boolean {
    this.rate = rate;
    if (this.price === target) return true;
    const move = sellTowards(target, this.price, this.liquidity, this.remaining, rate, this.side);
    this.take(move);
    this.moves++;
    if (move.reached) this.price = target;
    return move.reached;
  }

  private take({ paid, received }: Fill): void {
    this.remaining -= paid;
    this.received += received;
  }
}
