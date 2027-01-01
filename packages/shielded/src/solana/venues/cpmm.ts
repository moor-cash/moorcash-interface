import { bytesEqual } from '../../bytes';
import { TOKEN_2022_PROGRAM, fromBase58, keyBytes, programAddress } from '../address';
import type { SolanaAddress } from '../address';
import { Reader, concatBytes, u64 } from '../layout';
import type { RouteAccount } from '../payload';
import { readClock, readSwapMint, vaultBalance } from './mint';
import type { SwapMint } from './mint';
import type { HeldAccount, PoolQuote, Snapshot, Venue, VenuePool } from './venue';

export const CPMM_PROGRAM = fromBase58('CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C');
/** Signs for every vault: the program's own address under `vault_and_lp_mint_auth_seed`. */
const AUTHORITY = fromBase58('GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL');

/** How the program marks its accounts in their first eight bytes, and how long they are. */
const POOL = { mark: Uint8Array.of(0xf7, 0xed, 0xe3, 0xf5, 0xd7, 0xc3, 0xde, 0x46), bytes: 637 };
const CONFIG = { mark: Uint8Array.of(0xda, 0xf4, 0x21, 0x68, 0xcb, 0xcb, 0x2b, 0x6f), bytes: 236 };
/** `swap_base_input`: exactly this much in. */
const SWAP = Uint8Array.of(0x8f, 0xbe, 0x5a, 0xda, 0xc4, 0x1e, 0x33, 0xde);

const RATE_UNIT = 1_000_000n;
const SWAPS_OFF = 4;
const U64_MAX = (1n << 64n) - 1n;
/** By how many of the two tokens are of Token-2022. The most seen: 25,167, 30,002 and 35,353. */
const UNITS = [27_000, 32_000, 38_000] as const;

type Pair<T> = readonly [T, T];
type Side = 0 | 1;

interface PoolState {
  config: SolanaAddress;
  vaults: Pair<SolanaAddress>;
  mints: Pair<SolanaAddress>;
  observation: SolanaAddress;
  status: number;
  /** Fees that still lie in the vaults and are not the pool's any more. */
  owed: Pair<bigint>;
  openTime: bigint;
  /** Which side pays the fee of whoever made the pool: the one that is sold, or always the same; null when neither does. */
  creatorFeeOn: 'sold' | Side | null;
}

/** One of the pool's two tokens, with what of it is for sale. */
interface Reserve {
  mint: SwapMint;
  vault: SolanaAddress;
  amount: bigint;
}

/** Selling one token for the other, with the share of each that is a fee. */
interface Sale {
  sold: Reserve;
  bought: Reserve;
  soldRate: bigint;
  boughtRate: bigint;
}

const holds = (account: HeldAccount, { mark, bytes }: typeof POOL) =>
  account.owner === CPMM_PROGRAM &&
  account.data.length === bytes &&
  bytesEqual(account.data.subarray(0, mark.length), mark);

function readPool(account: HeldAccount | null): PoolState | null {
  if (!account || !holds(account, POOL)) return null;
  const from = new Reader(account.data).skip(8);
  const addresses = () => [from.address(), from.address()] as const;
  const amounts = () => [from.u64(), from.u64()] as const;

  const config = from.address();
  from.skip(32);
  const vaults = addresses();
  from.skip(32);
  const mints = addresses();
  from.skip(64);
  const observation = from.address();
  from.skip(1);
  const status = from.u8();
  from.skip(11);
  const protocol = amounts();
  const fund = amounts();
  const openTime = from.u64();
  from.skip(8);
  const creatorFeeOn = readCreatorFeeOn(from.u8(), from.u8());
  from.skip(6);
  const creator = amounts();
  if (creatorFeeOn === undefined) return null;
  return {
    ...{ config, vaults, mints, observation, status, openTime, creatorFeeOn },
    owed: [protocol[0] + fund[0] + creator[0], protocol[1] + fund[1] + creator[1]],
  };
}

/** Undefined for numbers the program does not know. */
function readCreatorFeeOn(on: number, enabled: number): PoolState['creatorFeeOn'] | undefined {
  if (on > 2 || enabled > 1) return undefined;
  if (enabled === 0) return null;
  return on === 0 ? 'sold' : on === 1 ? 0 : 1;
}

function readRates(account: HeldAccount | null): { trade: bigint; creator: bigint } | null {
  if (!account || !holds(account, CONFIG)) return null;
  const from = new Reader(account.data).skip(12);
  return { trade: from.u64(), creator: from.skip(88).u64() };
}

function readReserve(pool: PoolState, side: Side, snapshot: Snapshot): Reserve | null {
  const [address, vault] = [pool.mints[side], pool.vaults[side]];
  const mint = readSwapMint(address, snapshot.get(address));
  if (!mint?.usable) return null;
  const held = vaultBalance(snapshot.get(vault), mint);
  if (held === null || held <= pool.owed[side]) return null;
  return { mint, vault, amount: held - pool.owed[side] };
}

function openPool(address: SolanaAddress, snapshot: Snapshot): VenuePool | null {
  const pool = readPool(snapshot.get(address));
  const clock = readClock(snapshot);
  if (!pool || !clock || pool.status & SWAPS_OFF || clock.time < pool.openTime) return null;
  const rates = readRates(snapshot.get(pool.config));
  const [first, second] = [readReserve(pool, 0, snapshot), readReserve(pool, 1, snapshot)];
  if (!rates || !first || !second) return null;

  const saleOf = (mintIn: SolanaAddress): Sale | null => {
    const side = pool.mints.indexOf(mintIn);
    if (side < 0) return null;
    const onSold = pool.creatorFeeOn === 'sold' || pool.creatorFeeOn === side;
    const onBought = pool.creatorFeeOn !== null && !onSold;
    return {
      sold: side === 0 ? first : second,
      bought: side === 0 ? second : first,
      soldRate: rates.trade + (onSold ? rates.creator : 0n),
      boughtRate: onBought ? rates.creator : 0n,
    };
  };
  const units = UNITS[[first, second].filter((r) => r.mint.program === TOKEN_2022_PROGRAM).length]!;
  const quote = (mintIn: SolanaAddress, amountIn: bigint): PoolQuote | null => {
    const sale = saleOf(mintIn);
    const out = sale && paidFor(sale, amountIn, clock.epoch);
    return out === null ? null : { out, units };
  };

  return {
    venue: 'cpmm',
    address,
    mints: pool.mints,
    quote,
    swap(mintIn, amountIn, { authority, source, target }) {
      const sale = saleOf(mintIn);
      if (!sale || !quote(mintIn, amountIn)) {
        throw new RangeError('the pool cannot take this amount of this token');
      }
      const { sold, bought } = sale;
      return {
        program: CPMM_PROGRAM,
        accounts: [
          { address: authority, writable: false, signer: true },
          read(AUTHORITY),
          read(pool.config),
          write(address),
          write(source),
          write(target),
          write(sold.vault),
          write(bought.vault),
          read(sold.mint.program),
          read(bought.mint.program),
          read(sold.mint.address),
          read(bought.mint.address),
          write(pool.observation),
        ],
        data: concatBytes(SWAP, u64(amountIn), u64(0n)),
      };
    },
    // The routing program asks for a writable signer when it calls this one, and the authority never is one.
    hop: () => null,
  };
}

/** What the buyer receives for `amountIn`, or null when that is nothing. */
function paidFor(sale: Sale, amountIn: bigint, epoch: bigint): bigint | null {
  if (amountIn <= 0n || amountIn > U64_MAX) return null;
  const { sold, bought, soldRate, boughtRate } = sale;
  const arrived = amountIn - sold.mint.transferFee(amountIn, epoch);
  const net = without(arrived, soldRate);
  if (net <= 0n) return null;
  const sent = without((net * bought.amount) / (sold.amount + net), boughtRate);
  const out = sent - bought.mint.transferFee(sent, epoch);
  return out > 0n ? out : null;
}

/** `amount` less a share of it, which is rounded up once even when it is two fees. */
const without = (amount: bigint, rate: bigint) =>
  amount - (amount * rate + RATE_UNIT - 1n) / RATE_UNIT;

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

export const cpmm: Venue = {
  name: 'cpmm',
  program: CPMM_PROGRAM,
  needs(_, account) {
    const pool = readPool(account);
    return pool && [pool.config, ...pool.vaults, ...pool.mints];
  },
  open: openPool,
};

/** The numbers fees may be set under. 26 are taken and new ones follow in order, so these leave room for more. */
export const CPMM_CONFIG_INDEXES: readonly number[] = Array.from({ length: 64 }, (_, i) => i);

/**
 * Where the pool of two tokens under these fees is, unless whoever made it chose another address. Anybody can make one there at
 * any price, so an address is no reason to trust a pool.
 */
export function cpmmPoolAddress(
  config: number | SolanaAddress,
  mintA: SolanaAddress,
  mintB: SolanaAddress,
): SolanaAddress {
  const fees = typeof config === 'number' ? configAddress(config) : config;
  const mints = mintA < mintB ? [mintA, mintB] : [mintB, mintA];
  return programAddress(CPMM_PROGRAM, ['pool', ...[fees, ...mints].map(keyBytes)]).address;
}

/** Unlike every other number of the program, the one in this seed has its high byte first. */
const configAddress = (index: number) =>
  programAddress(CPMM_PROGRAM, ['amm_config', Uint8Array.of(index >> 8, index & 0xff)]).address;
