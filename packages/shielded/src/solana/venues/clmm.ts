import { toHex } from '../../bytes';
import {
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  fromBase58,
  keyBytes,
  programAddress,
} from '../address';
import type { SolanaAddress } from '../address';
import { concatBytes, u64, u8 } from '../layout';
import type { RouteAccount, SwapRoute } from '../payload';
import { FEE_UNIT, FIRST_TICK, LAST_TICK, Sale, feeSchedule, sqrtPriceAt } from './clmmMath';
import type { Side, Tick, Volatility } from './clmmMath';
import { readClock, readSwapMint, vaultBalance } from './mint';
import type { SwapMint } from './mint';
import { CLOCK } from './venue';
import type {
  HeldAccount,
  PoolQuote,
  Snapshot,
  SwapAccounts,
  Venue,
  VenuePool,
  VenueName,
} from './venue';

/** Raydium's pools of concentrated liquidity. */
export const CLMM_PROGRAM = fromBase58('CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK');
const MEMO_PROGRAM = fromBase58('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

/** The program's accounts begin with a mark of their kind and never change their length. */
const KIND = {
  pool: { mark: '0xf7ede3f5d7c3de46', bytes: 1_544 },
  config: { mark: '0xdaf42168cbcb2b6f', bytes: 117 },
  ticks: { mark: '0xc09b55cd31f9812a', bytes: 10_240 },
  extension: { mark: '0x3c9624db61808b99', bytes: 1_832 },
} as const;

const SWAP = Uint8Array.of(0xf8, 0xc6, 0x9e, 0x91, 0xe1, 0x75, 0x87, 0xc8);
const SWAP_V2 = Uint8Array.of(0x2b, 0x04, 0xed, 0x0b, 0x1a, 0xc9, 0x1e, 0x62);

const U64_MAX = (1n << 64n) - 1n;
const TICKS_PER_ARRAY = 60;
const TICK_BYTES = 168;
/** Bit of a pool's status that turns its swaps off. */
const SWAPS_OFF = 1 << 4;
/** A pool's own bitmap knows the arrays numbered from -512 to 511. */
const BITMAP_REACH = 512;
/**
 * Tick arrays read on each side of the one the price is in. The narrower the spacing, the less of the price each covers:
 * with a spacing of 1 only 0.6%, so three of them end long before a trade is too large for the pool.
 */
const arraysASide = (spacing: number) => (spacing < 10 ? 9 : spacing < 60 ? 5 : 3);

type Step = -1 | 1;

interface PoolState {
  config: SolanaAddress;
  mints: readonly [SolanaAddress, SolanaAddress];
  vaults: readonly [SolanaAddress, SolanaAddress];
  observation: SolanaAddress;
  spacing: number;
  liquidity: bigint;
  sqrtPrice: bigint;
  tick: number;
  status: number;
  /** Which token the fee is taken in: 0 the one that is sold, 1 always token 0, 2 always token 1. */
  feeOn: number;
  bitmap: Uint8Array;
  openTime: bigint;
  volatility: Volatility | null;
}

function bodyOf(account: HeldAccount | null, kind: keyof typeof KIND): Uint8Array | null {
  const { mark, bytes } = KIND[kind];
  if (account?.owner !== CLMM_PROGRAM || account.data.length !== bytes) return null;
  return toHex(account.data.subarray(0, 8)) === mark ? account.data : null;
}

const viewOf = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength);
const keyAt = (data: Uint8Array, at: number): SolanaAddress => toHex(data.subarray(at, at + 32));
const u64At = (view: DataView, at: number) => view.getBigUint64(at, true);
const u128At = (view: DataView, at: number) => u64At(view, at) | (u64At(view, at + 8) << 64n);

function readPool(account: HeldAccount | null): PoolState | null {
  const data = bodyOf(account, 'pool');
  if (!data) return null;
  const view = viewOf(data);
  const [spacing, sqrtPrice, tick] = [
    view.getUint16(235, true),
    u128At(view, 253),
    view.getInt32(269, true),
  ];
  if (spacing === 0 || !isPriceOf(tick, sqrtPrice)) return null;
  return {
    config: keyAt(data, 9),
    mints: [keyAt(data, 73), keyAt(data, 105)],
    vaults: [keyAt(data, 137), keyAt(data, 169)],
    observation: keyAt(data, 201),
    spacing,
    liquidity: u128At(view, 237),
    sqrtPrice,
    tick,
    status: view.getUint8(389),
    feeOn: view.getUint8(390),
    bitmap: data.subarray(904, 1_032),
    openTime: u64At(view, 1_080),
    volatility: readVolatility(data.subarray(1_096, 1_176)),
  };
}

/** A falling price that stops where the next tick begins already counts for the one below. */
function isPriceOf(tick: number, sqrtPrice: bigint): boolean {
  if (tick < FIRST_TICK || tick >= LAST_TICK) return false;
  return sqrtPrice >= sqrtPriceAt(tick) && sqrtPrice <= sqrtPriceAt(tick + 1);
}

/** A pool without a dynamic fee has only zeros here. */
function readVolatility(data: Uint8Array): Volatility | null {
  if (data.every((byte) => byte === 0)) return null;
  const view = viewOf(data);
  const [u16, u32] = [
    (at: number) => BigInt(view.getUint16(at, true)),
    (at: number) => BigInt(view.getUint32(at, true)),
  ];
  return {
    filterPeriod: u16(0),
    decayPeriod: u16(2),
    kept: u16(4),
    control: u32(6),
    most: u32(10),
    from: view.getInt32(14, true),
    base: u32(18),
    accumulated: u32(22),
    updated: u64At(view, 26),
  };
}

/** The fee in the settings a pool was made with, in millionths; null when they are another pool's or leave nothing. */
function readTradeFee(account: HeldAccount | null, spacing: number): bigint | null {
  const data = bodyOf(account, 'config');
  if (!data || viewOf(data).getUint16(51, true) !== spacing) return null;
  const fee = BigInt(viewOf(data).getUint32(47, true));
  return fee < FEE_UNIT ? fee : null;
}

/** The ticks of an array that hold anything, from the lowest up; null when this is not that array. */
function readTicks(
  account: HeldAccount | null,
  pool: SolanaAddress,
  start: number,
  spacing: number,
): Tick[] | null {
  const data = bodyOf(account, 'ticks');
  if (!data || keyAt(data, 8) !== pool) return null;
  const view = viewOf(data);
  if (view.getInt32(40, true) !== start) return null;
  return Array.from({ length: TICKS_PER_ARRAY }, (_, i) => {
    const at = 44 + i * TICK_BYTES;
    return {
      index: start + i * spacing,
      bounds: u128At(view, at + 20) > 0n,
      net: BigInt.asIntN(128, u128At(view, at + 4)),
      orders: u64At(view, at + 124) + u64At(view, at + 132),
    };
  }).filter((tick) => tick.bounds || tick.orders > 0n);
}

/** Tick arrays go by number here: array `n` begins at tick `n` times the ticks one array spans. */
const spanOf = (spacing: number) => TICKS_PER_ARRAY * spacing;
const ownArray = ({ tick, spacing }: PoolState) => Math.floor(tick / spanOf(spacing));
const inBitmap = (n: number) => n >= -BITMAP_REACH && n < BITMAP_REACH;
/** Whether a pool has arrays that its own bitmap does not know, which its bitmap extension does. */
const outgrowsBitmap = (spacing: number) => spanOf(spacing) * BITMAP_REACH <= LAST_TICK;

const bitOf = (bytes: Uint8Array, bit: number) => ((bytes[bit >> 3]! >> (bit & 7)) & 1) === 1;

/** Whether array `n` exists and holds anything. */
function isHeld(n: number, bitmap: Uint8Array, extension: Uint8Array | null): boolean {
  if (inBitmap(n)) return bitOf(bitmap, n + BITMAP_REACH);
  if (!extension) return false;
  if (n > 0) return bitOf(extension.subarray(40), n - BITMAP_REACH);
  // Below the middle the blocks of 512 follow each other downwards, the bits inside each upwards.
  const block = Math.floor(n / BITMAP_REACH);
  const before = (-block - 2) * BITMAP_REACH;
  return bitOf(extension.subarray(936), before + n - block * BITMAP_REACH);
}

/** The arrays beyond `n` in one direction that pass `test`, the nearest first. */
function* arraysBeyond(
  n: number,
  step: Step,
  spacing: number,
  test: (n: number) => boolean,
): Generator<number> {
  const span = spanOf(spacing);
  const last = Math.floor((step < 0 ? FIRST_TICK : LAST_TICK) / span);
  for (let next = n + step; (last - next) * step >= 0; next += step) if (test(next)) yield next;
}

function nearest(count: number, from: Iterable<number>): number[] {
  const found: number[] = [];
  for (const n of from) if (found.push(n) === count) break;
  return found;
}

const tickArrayAddress = (pool: SolanaAddress, start: number) => {
  const seed = new Uint8Array(4);
  viewOf(seed).setInt32(0, start);
  return programAddress(CLMM_PROGRAM, ['tick_array', keyBytes(pool), seed]).address;
};
const extensionAddress = (pool: SolanaAddress) =>
  programAddress(CLMM_PROGRAM, ['pool_tick_array_bitmap_extension', keyBytes(pool)]).address;

const read = (address: SolanaAddress): RouteAccount => ({
  address,
  writable: false,
  signer: false,
});
const write = (address: SolanaAddress): RouteAccount => ({
  address,
  writable: true,
  signer: false,
});

class ClmmPool implements VenuePool {
  readonly venue: VenueName = 'clmm';
  readonly mints: readonly [SolanaAddress, SolanaAddress];
  private readonly addresses = new Map<number, SolanaAddress>();
  private readonly ticks = new Map<number, Tick[] | null>();

  constructor(
    readonly address: SolanaAddress,
    private readonly state: PoolState,
    private readonly tradeFee: bigint,
    private readonly tokens: readonly [SwapMint, SwapMint],
    private readonly clock: { epoch: bigint; time: bigint },
    private readonly extension: Uint8Array | null,
    private readonly snapshot: Snapshot,
  ) {
    this.mints = state.mints;
  }

  quote(mintIn: SolanaAddress, amountIn: bigint): PoolQuote | null {
    const trade = this.trade(mintIn, amountIn);
    return trade && { out: trade.out, units: trade.sale.units };
  }

  swap(mintIn: SolanaAddress, amountIn: bigint, accounts: SwapAccounts): SwapRoute {
    const trade = this.trade(mintIn, amountIn);
    if (!trade) throw new RangeError('the pool cannot take this amount');
    const arrays = this.withSpares(trade.sale.arrays, this.stepOf(mintIn));
    const { config, observation, vaults } = this.state;
    const shared = [
      { address: accounts.authority, writable: false, signer: true },
      read(config),
      write(this.address),
      write(accounts.source),
      write(accounts.target),
      ...this.inOrder(mintIn, vaults).map(write),
      write(observation),
      read(TOKEN_PROGRAM),
    ];
    // Nothing may be left of the amount, which is what no price limit means; what it buys has no minimum here.
    const terms = concatBytes(u64(amountIn), u64(0n), new Uint8Array(16), u8(1));
    if (this.tokens.every((token) => token.program === TOKEN_PROGRAM)) {
      // The older instruction takes its first array before the bitmap extension.
      const [own, ...others] = arrays.map((n) => write(this.arrayAddress(n)));
      return {
        program: CLMM_PROGRAM,
        accounts: [...shared, own!, ...this.extensionFor(arrays), ...others],
        data: concatBytes(SWAP, terms),
      };
    }
    return {
      program: CLMM_PROGRAM,
      accounts: [
        ...shared,
        read(TOKEN_2022_PROGRAM),
        read(MEMO_PROGRAM),
        ...this.inOrder(mintIn, this.mints).map(read),
        ...this.arrayAccounts(arrays),
      ],
      data: concatBytes(SWAP_V2, terms),
    };
  }

  hop(mintIn: SolanaAddress, receiving: SolanaAddress): readonly RouteAccount[] | null {
    if (!this.mints.includes(mintIn)) return null;
    const step = this.stepOf(mintIn);
    const arrays = this.reachable(step);
    if (arrays.length === 0) return null;
    const { config, observation, vaults } = this.state;
    return [
      read(CLMM_PROGRAM),
      write(receiving),
      ...this.inOrder(mintIn, this.mints).map(read),
      read(config),
      write(this.address),
      ...this.inOrder(mintIn, vaults).map(write),
      write(observation),
      read(MEMO_PROGRAM),
      ...this.arrayAccounts([...this.behind(arrays[0]!, step), ...arrays]),
    ];
  }

  /** The sale of `amountIn` and what arrives from it, or null when the arrays that were read do not cover it. */
  private trade(mintIn: SolanaAddress, amountIn: bigint): { sale: Sale; out: bigint } | null {
    if (!this.mints.includes(mintIn) || amountIn <= 0n || amountIn > U64_MAX) return null;
    const { epoch } = this.clock;
    const [tokenIn, tokenOut] = this.inOrder(mintIn, this.tokens);
    const net = amountIn - tokenIn.transferFee(amountIn, epoch);
    if (net === 0n) return null;
    const sale = this.saleOf(net, mintIn === this.mints[0]);
    if (!this.run(sale, this.stepOf(mintIn)) || sale.received > U64_MAX) return null;
    const out = sale.received - tokenOut.transferFee(sale.received, epoch);
    return out > 0n ? { sale, out } : null;
  }

  private saleOf(amount: bigint, selling0: boolean): Sale {
    const { spacing, tick, sqrtPrice, liquidity, feeOn, volatility } = this.state;
    const side: Side = { selling0, feeOnInput: feeOn === 0 || selling0 === (feeOn === 1) };
    const group = Math.floor(tick / spacing);
    const fee = feeSchedule(this.tradeFee, volatility, spacing, group, this.clock.time);
    return new Sale(amount, sqrtPrice, liquidity, group, spacing, side, fee);
  }

  /** Whether the sale comes to its end inside what is known of the pool, and in the compute units it may take. */
  private run(sale: Sale, step: Step): boolean {
    const { tick: now } = this.state;
    for (const n of this.arraysFrom(step)) {
      sale.arrays.push(n);
      const ticks = this.ticksOf(n);
      if (!ticks) return this.endsBefore(n, sale, step);
      const ahead =
        step < 0
          ? ticks.filter((tick) => tick.index <= now).reverse()
          : ticks.filter((tick) => tick.index > now);
      for (const tick of ahead) {
        if (sale.moveTo(tick.index)) sale.cross(tick);
        if (sale.ended || sale.overBudget) return !sale.overBudget;
      }
    }
    return false;
  }

  /** An array that was not read is no obstacle to a sale that ends before the first tick it can hold. */
  private endsBefore(n: number, sale: Sale, step: Step): boolean {
    if (n === ownArray(this.state)) return false;
    const { spacing } = this.state;
    const end = step < 0 ? (n + 1) * spanOf(spacing) - spacing : n * spanOf(spacing);
    sale.moveTo(Math.max(end, FIRST_TICK));
    return sale.ended && !sale.overBudget;
  }

  /** The arrays a sale comes to: the one the price is in, if it holds anything, and those that follow. */
  private *arraysFrom(step: Step): Generator<number> {
    const own = ownArray(this.state);
    if (this.isHeld(own)) yield own;
    yield* this.beyond(own, step);
  }

  /** The arrays of every sale that has a quote: those that were read and the next one, up to which a sale may go. */
  private reachable(step: Step): number[] {
    const arrays: number[] = [];
    for (const n of this.arraysFrom(step)) {
      arrays.push(n);
      if (!this.ticksOf(n)) break;
    }
    return arrays;
  }

  /**
   * The price may move until the swap lands. Against the buyer it cannot get far before the minimum stops the swap, but in
   * the buyer's favour it can, and the arrays behind are then the first that are needed.
   */
  private withSpares(arrays: readonly number[], step: Step): number[] {
    return [
      ...this.behind(arrays[0]!, step),
      ...arrays,
      ...nearest(1, this.beyond(arrays.at(-1)!, step)),
    ];
  }

  /** An array of the narrowest spacing is only 0.6% of the price wide, so two of them are kept. */
  private behind(n: number, step: Step): number[] {
    const back: Step = step < 0 ? 1 : -1;
    return nearest(this.state.spacing < 10 ? 2 : 1, this.beyond(n, back)).reverse();
  }

  private beyond(n: number, step: Step): Generator<number> {
    return arraysBeyond(n, step, this.state.spacing, (m) => this.isHeld(m));
  }

  private isHeld(n: number): boolean {
    return isHeld(n, this.state.bitmap, this.extension);
  }

  private ticksOf(n: number): Tick[] | null {
    let ticks = this.ticks.get(n);
    if (ticks === undefined) {
      const { spacing } = this.state;
      const account = this.snapshot.get(this.arrayAddress(n));
      ticks = readTicks(account, this.address, n * spanOf(spacing), spacing);
      this.ticks.set(n, ticks);
    }
    return ticks;
  }

  private arrayAddress(n: number): SolanaAddress {
    let address = this.addresses.get(n);
    if (!address) {
      address = tickArrayAddress(this.address, n * spanOf(this.state.spacing));
      this.addresses.set(n, address);
    }
    return address;
  }

  private arrayAccounts(arrays: readonly number[]): RouteAccount[] {
    return [...this.extensionFor(arrays), ...arrays.map((n) => write(this.arrayAddress(n)))];
  }

  /** The program looks for arrays in the bitmap extension only past the pool's own bitmap. */
  private extensionFor(arrays: readonly number[]): RouteAccount[] {
    return arrays.every(inBitmap) ? [] : [write(extensionAddress(this.address))];
  }

  private stepOf(mintIn: SolanaAddress): Step {
    return mintIn === this.mints[0] ? -1 : 1;
  }

  /** What belongs to the token that is sold, then what belongs to the one that is bought. */
  private inOrder<T>(mintIn: SolanaAddress, pair: readonly [T, T]): readonly [T, T] {
    return mintIn === this.mints[0] ? pair : [pair[1], pair[0]];
  }
}

export const clmm: Venue = {
  name: 'clmm',
  program: CLMM_PROGRAM,

  needs(address, account) {
    const pool = readPool(account);
    if (!pool) return null;
    const { spacing } = pool;
    const own = ownArray(pool);
    const most = arraysASide(spacing);
    // Past the pool's own bitmap its account does not say which arrays exist, so the nearest are asked for in any case.
    const mayBeHeld = (n: number) =>
      inBitmap(n) ? isHeld(n, pool.bitmap, null) : Math.abs(n - own) <= most;
    const arrays = [
      ...(mayBeHeld(own) ? [own] : []),
      ...nearest(most, arraysBeyond(own, -1, spacing, mayBeHeld)),
      ...nearest(most, arraysBeyond(own, 1, spacing, mayBeHeld)),
    ];
    return [
      pool.config,
      ...pool.vaults,
      ...pool.mints,
      CLOCK,
      ...(outgrowsBitmap(spacing) ? [extensionAddress(address)] : []),
      ...arrays.map((n) => tickArrayAddress(address, n * spanOf(spacing))),
    ];
  },

  open(address, snapshot) {
    const pool = readPool(snapshot.get(address));
    const clock = readClock(snapshot);
    if (!pool || !clock || clock.time <= pool.openTime) return null;
    if ((pool.status & SWAPS_OFF) !== 0 || pool.feeOn > 2) return null;
    const tradeFee = readTradeFee(snapshot.get(pool.config), pool.spacing);
    const [token0, token1] = pool.mints.map((mint, i) =>
      usableToken(snapshot, mint, pool.vaults[i]!),
    );
    if (tradeFee === null || !token0 || !token1) return null;
    const extension = outgrowsBitmap(pool.spacing)
      ? bodyOf(snapshot.get(extensionAddress(address)), 'extension')
      : null;
    if (!inBitmap(ownArray(pool)) && !extension) return null;
    return new ClmmPool(address, pool, tradeFee, [token0, token1], clock, extension, snapshot);
  },
};

/** A pool's token when it can be moved and the pool's own account of it is not frozen. */
function usableToken(
  snapshot: Snapshot,
  mint: SolanaAddress,
  vault: SolanaAddress,
): SwapMint | null {
  const token = readSwapMint(mint, snapshot.get(mint));
  return token?.usable && vaultBalance(snapshot.get(vault), token) !== null ? token : null;
}
