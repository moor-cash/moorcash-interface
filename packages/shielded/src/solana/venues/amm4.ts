import { TOKEN_PROGRAM, fromBase58 } from '../address';
import type { SolanaAddress } from '../address';
import { Reader, concatBytes, u64, u8 } from '../layout';
import type { RouteAccount } from '../payload';
import { readClock, vaultBalance } from './mint';
import type { HeldAccount, PoolQuote, Snapshot, Venue, VenuePool } from './venue';

export const AMM4_PROGRAM = fromBase58('675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8');
/** Signs for every vault: the program's own address under `amm authority`. */
const AUTHORITY = fromBase58('5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1');
/** The bump of that address. A pool that names another one is signed for by somebody else. */
const AUTHORITY_BUMP = 254n;

/** The program puts no mark on its accounts; their length tells a pool from the rest. */
const POOL_BYTES = 752;
/** `SwapBaseInV2`: exactly this much in, without the accounts of an order book that is gone. */
const SWAP = 16;
/** The states in which a pool trades. One that waits does from its opening time on. */
const STATUS = { initialized: 1n, swapOnly: 6n, waiting: 7n } as const;
const U64_MAX = (1n << 64n) - 1n;
/** The most seen is 15,700. */
const UNITS = 17_000;

type Pair<T> = readonly [T, T];

interface PoolState {
  status: bigint;
  authorityBump: bigint;
  /** The share of what is sold that stays in the pool. */
  fee: { numerator: bigint; denominator: bigint };
  /** The program's own part of the fees, which still lies in the vaults. */
  owed: Pair<bigint>;
  openTime: bigint;
  vaults: Pair<SolanaAddress>;
  mints: Pair<SolanaAddress>;
}

function readPool(account: HeldAccount | null): PoolState | null {
  if (account?.owner !== AMM4_PROGRAM || account.data.length !== POOL_BYTES) return null;
  const from = new Reader(account.data);
  const status = from.u64();
  const authorityBump = from.u64();
  from.skip(160);
  const fee = { numerator: from.u64(), denominator: from.u64() };
  const owed = [from.u64(), from.u64()] as const;
  from.skip(16);
  const openTime = from.u64();
  from.skip(104);
  const vaults = [from.address(), from.address()] as const;
  const mints = [from.address(), from.address()] as const;
  return { status, authorityBump, fee, owed, openTime, vaults, mints };
}

function trades({ status, openTime }: PoolState, snapshot: Snapshot): boolean {
  if (status !== STATUS.waiting) return status === STATUS.initialized || status === STATUS.swapOnly;
  const clock = readClock(snapshot);
  return clock !== null && clock.time >= openTime;
}

function openPool(address: SolanaAddress, snapshot: Snapshot): VenuePool | null {
  const pool = readPool(snapshot.get(address));
  if (!pool || pool.authorityBump !== AUTHORITY_BUMP || !trades(pool, snapshot)) return null;
  const { fee, mints, vaults } = pool;
  if (mints[0] === mints[1] || fee.numerator >= fee.denominator) return null;

  const forSale = (side: 0 | 1) => {
    const mint = { address: mints[side], program: TOKEN_PROGRAM };
    return (vaultBalance(snapshot.get(vaults[side]), mint) ?? 0n) - pool.owed[side];
  };
  const reserves = [forSale(0), forSale(1)] as const;
  if (reserves[0] <= 0n || reserves[1] <= 0n) return null;

  const quote = (mintIn: SolanaAddress, amountIn: bigint): PoolQuote | null => {
    if (!mints.includes(mintIn) || amountIn <= 0n || amountIn > U64_MAX) return null;
    const [sold, bought] = mintIn === mints[0] ? reserves : [reserves[1], reserves[0]];
    const kept = (amountIn * fee.numerator + fee.denominator - 1n) / fee.denominator;
    const net = amountIn - kept;
    const out = (net * bought) / (sold + net);
    return out > 0n ? { out, units: UNITS } : null;
  };

  return {
    venue: 'amm4',
    address,
    mints,
    quote,
    swap(mintIn, amountIn, { authority, source, target }) {
      if (!quote(mintIn, amountIn)) {
        throw new RangeError('the pool cannot take this amount of this token');
      }
      return {
        program: AMM4_PROGRAM,
        // The same whichever token is sold: the program tells that by the token of the source.
        accounts: [
          read(TOKEN_PROGRAM),
          write(address),
          read(AUTHORITY),
          write(vaults[0]),
          write(vaults[1]),
          write(source),
          write(target),
          { address: authority, writable: false, signer: true },
        ],
        data: concatBytes(u8(SWAP), u64(amountIn), u64(0n)),
      };
    },
    hop(mintIn, receiving) {
      if (!mints.includes(mintIn)) return null;
      const itself = write(address);
      return [
        read(AMM4_PROGRAM),
        write(receiving),
        read(mintIn),
        read(mintIn === mints[0] ? mints[1] : mints[0]),
        itself,
        read(AUTHORITY),
        // The routing program still counts the accounts of the order book, here and at the end, and nobody reads them.
        ...[itself, itself, itself],
        write(vaults[0]),
        write(vaults[1]),
        ...[itself, itself, itself, itself, itself, itself],
      ];
    },
  };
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

export const amm4: Venue = {
  name: 'amm4',
  program: AMM4_PROGRAM,
  needs: (_, account) => readPool(account)?.vaults ?? null,
  open: openPool,
};
