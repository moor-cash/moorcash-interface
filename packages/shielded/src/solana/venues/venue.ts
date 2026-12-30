import type { SolanaAddress } from '../address';
import type { RouteAccount, SwapRoute } from '../payload';

/** An account as a node gives it. */
export interface HeldAccount {
  owner: SolanaAddress;
  data: Uint8Array;
}

/** Accounts read together, so a price worked out from them is the price of one moment. */
export interface Snapshot {
  get(address: SolanaAddress): HeldAccount | null;
}

export interface PoolQuote {
  /** What arrives in the buyer's token account: every fee of the pool and of the tokens is off. */
  out: bigint;
  /** The most compute units the pool's own instruction takes. */
  units: number;
}

/** The accounts a swap is paid from and into. Only the authority signs, and it can never be written to. */
export interface SwapAccounts {
  authority: SolanaAddress;
  source: SolanaAddress;
  target: SolanaAddress;
}

/** One pool of two tokens, as it was in a snapshot. */
export interface VenuePool {
  readonly venue: VenueName;
  readonly address: SolanaAddress;
  readonly mints: readonly [SolanaAddress, SolanaAddress];
  /**
   * What selling exactly `amountIn` of `mintIn` pays, or null when this pool cannot take it or what was read of the pool does
   * not reach that far.
   */
  quote(mintIn: SolanaAddress, amountIn: bigint): PoolQuote | null;
  /**
   * The call that sells exactly `amountIn`. It names no minimum: Moor's program measures what arrived and holds the
   * route to the minimum in the proof.
   */
  swap(mintIn: SolanaAddress, amountIn: bigint, accounts: SwapAccounts): SwapRoute;
  /** This pool's part of a call of Raydium's routing program, from the pool program on; null when it cannot be in one. */
  hop(mintIn: SolanaAddress, receiving: SolanaAddress): readonly RouteAccount[] | null;
}

export type VenueName = 'clmm' | 'cpmm' | 'amm4';

/** How the pools of one program are read. */
export interface Venue {
  readonly name: VenueName;
  readonly program: SolanaAddress;
  /**
   * The other accounts a price takes, known from the pool's own account. The set never depends on an amount, so the node
   * that is asked for them learns nothing about one. Null for an account that is no pool of this program.
   */
  needs(pool: SolanaAddress, account: HeldAccount): readonly SolanaAddress[] | null;
  /** The pool as the snapshot has it, or null when it must not be used: turned off, not open yet, a token it cannot sell. */
  open(pool: SolanaAddress, snapshot: Snapshot): VenuePool | null;
}

/** The network's clock, which every snapshot includes: pools open at a time and some fees depend on it. */
export const CLOCK: SolanaAddress =
  '0x06a7d51718c774c928566398691d5eb68b5eb8a39b4b6d5c73555b2100000000';
