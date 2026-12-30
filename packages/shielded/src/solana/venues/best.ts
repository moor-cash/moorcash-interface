import type { SolanaAddress } from '../address';
import type { SwapRoute } from '../payload';
import { amm4 } from './amm4';
import { clmm } from './clmm';
import { cpmm } from './cpmm';
import { readClock, readSwapMint } from './mint';
import { otherMint, quoteThrough, swapThrough } from './router';
import { CLOCK } from './venue';
import type {
  HeldAccount,
  PoolQuote,
  Snapshot,
  SwapAccounts,
  Venue,
  VenueName,
  VenuePool,
} from './venue';

const VENUES: Record<VenueName, Venue> = { amm4, clmm, cpmm };
/** No transaction has more compute units. */
const TRANSACTION_UNITS = 1_400_000;

/** A pool by its address and the program it is one of. */
export interface ListedPool {
  venue: VenueName;
  address: SolanaAddress;
}

/** A pool with what its own program does not mind but the pool program does. */
export interface TradedPool extends VenuePool {
  /**
   * Those of its tokens that keep back a part of every transfer. It stays in the account that is paid, which then cannot be
   * closed, so no swap may begin or end with such a token.
   */
  readonly withheld?: readonly SolanaAddress[];
}

/** Several accounts in one question, answered in the order they were asked for. */
export type ReadAccounts = (
  addresses: readonly SolanaAddress[],
) => Promise<readonly (HeldAccount | null)[]>;

/**
 * The pools that can be traded with now, in the order they are listed. The first read only says which accounts a price takes;
 * the second one has them all, the pools' own again too, so every price is of the same moment.
 */
export async function readPools(
  listed: readonly ListedPool[],
  read: ReadAccounts,
): Promise<TradedPool[]> {
  const pools = [
    ...new Map(listed.map((pool) => [`${pool.venue} ${pool.address}`, pool])).values(),
  ];
  if (pools.length === 0) return [];
  const own = await readOnce(
    pools.map((pool) => pool.address),
    read,
  );
  const needed = pools.flatMap(({ venue, address }) => {
    const account = own.get(address);
    const others = account && VENUES[venue].needs(address, account);
    return others ? [address, ...others] : [];
  });
  if (needed.length === 0) return [];
  const snapshot = await readOnce([CLOCK, ...needed], read);
  return pools.flatMap(({ venue, address }) => {
    const pool = VENUES[venue].open(address, snapshot);
    return pool ? [Object.assign(pool, { withheld: withheldIn(pool, snapshot) })] : [];
  });
}

async function readOnce(
  addresses: readonly SolanaAddress[],
  read: ReadAccounts,
): Promise<Snapshot> {
  const asked = [...new Set(addresses)];
  const accounts = await read(asked);
  const held = new Map(asked.map((address, i) => [address, accounts[i]]));
  return { get: (address) => held.get(address) ?? null };
}

function withheldIn(pool: VenuePool, snapshot: Snapshot): SolanaAddress[] {
  const epoch = readClock(snapshot)?.epoch ?? 0n;
  return pool.mints.filter((mint) => {
    const token = readSwapMint(mint, snapshot.get(mint));
    return token !== null && token.transferFee(1n, epoch) > 0n;
  });
}

/** Selling exactly this much of one token for another, both as pools have them: wrapped SOL stands for the coin. */
export interface Trade {
  mintIn: SolanaAddress;
  mintOut: SolanaAddress;
  amountIn: bigint;
}

export interface RouteSearch extends Trade {
  /** Tokens that may lie between two pools. Without any, only pools of the two tokens themselves are considered. */
  through?: readonly SolanaAddress[];
  /** The compute units there are for the route. */
  budget?: number;
}

export interface BestRoute extends PoolQuote {
  /** One pool, or two in the order of the trade. */
  readonly pools: readonly VenuePool[];
  /** The token between two pools, of which the authority needs an account of its own before the call. */
  readonly middle: SolanaAddress | null;
  /** The call, given that account when there is a token in the middle. */
  build(accounts: SwapAccounts, middleAccount?: SolanaAddress): SwapRoute;
}

interface Candidate {
  first: VenuePool;
  then: { middle: SolanaAddress; second: VenuePool } | null;
}

/** The pool or the pair of pools that pays most, and of equal ones the one that takes the fewest units. */
export function bestRoute(pools: readonly TradedPool[], search: RouteSearch): BestRoute | null {
  const { mintIn, mintOut, amountIn, budget = TRANSACTION_UNITS } = search;
  const cannotBeClosed = ({ withheld = [] }: TradedPool) =>
    withheld.includes(mintIn) || withheld.includes(mintOut);
  if (pools.some(cannotBeClosed)) return null;

  let best: { candidate: Candidate; quote: PoolQuote } | null = null;
  for (const candidate of candidates(pools, search)) {
    const { first, then } = candidate;
    const quote = then
      ? quoteThrough(first, then.second, mintIn, amountIn)
      : first.quote(mintIn, amountIn);
    if (!quote || quote.units > budget) continue;
    if (!best || isBetter(quote, best.quote)) best = { candidate, quote };
  }
  return best && routeOf(best.candidate, best.quote, search);
}

function* candidates(
  pools: readonly VenuePool[],
  { mintIn, mintOut, through = [] }: RouteSearch,
): Generator<Candidate> {
  for (const first of poolsOf(pools, mintIn, mintOut)) yield { first, then: null };
  for (const middle of new Set(through)) {
    const seconds = poolsOf(pools, middle, mintOut);
    for (const first of poolsOf(pools, mintIn, middle)) {
      for (const second of seconds) yield { first, then: { middle, second } };
    }
  }
}

const poolsOf = (pools: readonly VenuePool[], a: SolanaAddress, b: SolanaAddress) =>
  pools.filter((pool) => otherMint(pool, a) === b);

const isBetter = (one: PoolQuote, other: PoolQuote) =>
  one.out > other.out || (one.out === other.out && one.units < other.units);

function routeOf(
  { first, then }: Candidate,
  { out, units }: PoolQuote,
  { mintIn, amountIn }: Trade,
): BestRoute {
  if (!then) {
    return {
      ...{ out, units, pools: [first], middle: null },
      build: (accounts) => checked(first.swap(mintIn, amountIn, accounts), accounts),
    };
  }
  const { middle, second } = then;
  return {
    ...{ out, units, pools: [first, second], middle },
    build(accounts, middleAccount) {
      if (!middleAccount) throw new TypeError('the token between the two pools needs an account');
      const call = swapThrough(first, second, mintIn, amountIn, accounts, middleAccount)!;
      return checked(call, accounts, middleAccount);
    },
  };
}

/**
 * Pools name accounts of their own, and a node that lies could make those the swap's. Moor's program would refuse the call; it
 * is better never made.
 */
function checked(call: SwapRoute, ours: SwapAccounts, middleAccount?: SolanaAddress): SwapRoute {
  const times = (address: SolanaAddress) =>
    call.accounts.filter((account) => account.address === address).length;
  // The routing program takes the account it pays into once itself and once more for the second pool.
  const expected = [
    [ours.authority, 1],
    [ours.source, 1],
    [ours.target, middleAccount ? 2 : 1],
    ...(middleAccount ? [[middleAccount, 1] as const] : []),
  ] as const;
  if (expected.some(([address, count]) => times(address) !== count))
    throw new RangeError('a pool names an account of the swap as its own');
  return call;
}

/** The shares of an amount that a small trade may be, from the best on. */
const SMALL = [1_000n, 100n, 10n] as const;
/** Amounts from here on are off by a hundredth of a percent at most after rounding to whole units. */
const EXACT_ENOUGH = 10_000n;

/**
 * What the whole amount would bring at the price of a small trade over the same pools, fees included, so what is missing from it
 * in `route.out` is how far the trade itself moves the price. A thousandth of the amount is priced and the result multiplied
 * back up, in whole units all the way; a larger share when a thousandth is too few units to tell a price from.
 */
export function atRest(
  { pools, out }: Pick<BestRoute, 'pools' | 'out'>,
  { mintIn, amountIn }: Pick<Trade, 'mintIn' | 'amountIn'>,
): bigint {
  const samples = SMALL.map((share) => amountsAlong(pools, mintIn, amountIn / share));
  const sample =
    samples.find((amounts) => amounts.every((amount) => amount >= EXACT_ENOUGH)) ?? samples.at(-1)!;
  const [sold, brought] = [sample[0]!, sample.at(-1)!];
  const whole = sold > 0n ? (brought * amountIn) / sold : 0n;
  return whole > out ? whole : out;
}

/** An amount and what each pool makes of it. */
function amountsAlong(
  pools: readonly VenuePool[],
  mintIn: SolanaAddress,
  amountIn: bigint,
): bigint[] {
  const amounts = [amountIn];
  let mint: SolanaAddress | null = mintIn;
  for (const pool of pools) {
    amounts.push((mint && pool.quote(mint, amounts.at(-1)!)?.out) ?? 0n);
    mint = mint && otherMint(pool, mint);
  }
  return amounts;
}
