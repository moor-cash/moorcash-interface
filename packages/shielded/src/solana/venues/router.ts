import {
  ASSOCIATED_TOKEN_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  fromBase58,
} from '../address';
import type { SolanaAddress } from '../address';
import { Reader, concatBytes, u64, u8 } from '../layout';
import type { RouteAccount, SwapRoute } from '../payload';
import { TOKEN_ACCOUNT_BYTES } from '../tokens';
import type { HeldAccount, PoolQuote, SwapAccounts, VenuePool } from './venue';

/** Raydium's routing program: one pool after the other in one call, each selling what the one before it paid. */
export const ROUTER_PROGRAM = fromBase58('routeUGWgWzqBWFcrCfv8tritsqukccJPu3q5GPP3xS');
/** Exactly this much in. Price limits could follow the two amounts, but one that is reached leaves tokens behind. */
const SWAP = 0;
/**
 * What the program takes itself, next to the pools it calls: 31,000 to 44,000, and 1,500 more for each try it needs to find
 * where the authority's accounts of the two tokens it buys would usually be. This leaves room for more than twenty tries.
 */
const UNITS = 75_000;

/** One pool's half of the trade. */
interface Leg {
  pool: VenuePool;
  mintIn: SolanaAddress;
  amountIn: bigint;
  quote: PoolQuote;
}

/**
 * What selling `amountIn` of `mintIn` in the first pool and all it pays in the second one brings, or null when that cannot be
 * done in one call.
 */
export function quoteThrough(
  first: VenuePool,
  second: VenuePool,
  mintIn: SolanaAddress,
  amountIn: bigint,
): PoolQuote | null {
  const legs = legsOf(first, second, mintIn, amountIn);
  if (!legs) return null;
  const [sold, bought] = legs;
  return { out: bought.quote.out, units: UNITS + sold.quote.units + bought.quote.units };
}

/**
 * The call for that trade, or null when there is no quote for it. `middle` is the authority's own account of the token between
 * the pools: it has to be there before the call, and what is in it already is neither used nor in the way.
 */
export function swapThrough(
  first: VenuePool,
  second: VenuePool,
  mintIn: SolanaAddress,
  amountIn: bigint,
  { authority, source, target }: SwapAccounts,
  middle: SolanaAddress,
): SwapRoute | null {
  const legs = legsOf(first, second, mintIn, amountIn);
  if (!legs) return null;
  return {
    program: ROUTER_PROGRAM,
    accounts: [
      read(TOKEN_PROGRAM),
      read(TOKEN_2022_PROGRAM),
      read(ASSOCIATED_TOKEN_PROGRAM),
      read(SYSTEM_PROGRAM),
      { address: authority, writable: false, signer: true },
      write(source),
      write(target),
      ...partOf(legs[0], { authority, source, target: middle }),
      ...partOf(legs[1], { authority, source: middle, target }),
    ],
    data: concatBytes(u8(SWAP), u64(amountIn), u64(0n)),
  };
}

/** Both halves, the second selling what arrived in the middle: a fee of the token there is off, and comes off again. */
function legsOf(
  first: VenuePool,
  second: VenuePool,
  mintIn: SolanaAddress,
  amountIn: bigint,
): readonly [Leg, Leg] | null {
  const between = otherMint(first, mintIn);
  if (!between || otherMint(second, between) === mintIn) return null;
  const sold = legOf(first, mintIn, amountIn);
  const bought = sold && legOf(second, between, sold.quote.out);
  return bought && [sold, bought];
}

function legOf(pool: VenuePool, mintIn: SolanaAddress, amountIn: bigint): Leg | null {
  const quote = pool.quote(mintIn, amountIn);
  // Whether a pool can be in the call has nothing to do with the account it pays into.
  return quote && pool.hop(mintIn, pool.address) && { pool, mintIn, amountIn, quote };
}

export const otherMint = ({ mints: [a, b] }: VenuePool, mint: SolanaAddress) =>
  mint === a ? b : mint === b ? a : null;

/**
 * The pool's accounts in the call. Its part names every tick array that any amount may come to; those that a swap of this amount
 * would leave out are left out here too, for each takes 33 bytes and one of the 64 addresses a transaction may have.
 */
function partOf({ pool, mintIn, amountIn }: Leg, accounts: SwapAccounts): RouteAccount[] {
  const needed = new Set(pool.swap(mintIn, amountIn, accounts).accounts.map((a) => a.address));
  return pool.hop(mintIn, accounts.target)!.filter((a) => !a.writable || needed.has(a.address));
}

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

const READY = 1;
const KIND_TOKEN_ACCOUNT = 2;
/**
 * What Token-2022 itself puts on a new account: fees kept back, an owner for good, a mark for a transfer hook and one for a
 * token that can be paused. Anything else was asked for later, by a route that signed for the owner.
 */
const FROM_THE_START = new Set([2, 7, 15, 27]);

/**
 * Whether an account is fit to be the one in the middle. It outlives the swap that made it, and every later route signs as its
 * owner, so one of them may have given it away, let somebody else spend from it or close it, or made it refuse transfers.
 */
export function canPassThrough(
  account: HeldAccount | null,
  middleMint: SolanaAddress,
  authority: SolanaAddress,
): boolean {
  if (!account || !isTokenAccount(account)) return false;
  const from = new Reader(account.data);
  const [mint, owner] = [from.address(), from.address()];
  const delegates = from.skip(8).u32();
  const state = from.skip(32).u8();
  const closers = from.skip(20).u32();
  return (
    mint === middleMint &&
    owner === authority &&
    state === READY &&
    delegates === 0 &&
    closers === 0 &&
    isAsMade(account.data)
  );
}

function isTokenAccount({ owner, data }: HeldAccount): boolean {
  if (data.length === TOKEN_ACCOUNT_BYTES) {
    return owner === TOKEN_PROGRAM || owner === TOKEN_2022_PROGRAM;
  }
  return owner === TOKEN_2022_PROGRAM && data[TOKEN_ACCOUNT_BYTES] === KIND_TOKEN_ACCOUNT;
}

/** Whether a token account has no extensions but those of a new one. */
function isAsMade(data: Uint8Array): boolean {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let at = TOKEN_ACCOUNT_BYTES + 1;
  while (at + 4 <= data.length) {
    const type = view.getUint16(at, true);
    if (type === 0) return true;
    if (!FROM_THE_START.has(type)) return false;
    at += 4 + view.getUint16(at + 2, true);
  }
  return true;
}
