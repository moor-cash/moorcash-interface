import { describe, expect, it } from 'vitest';

import { concatBytes, toHex } from '../src/bytes';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WRAPPED_SOL,
  fromBase58,
  keyBytes,
  toBase58,
} from '../src/solana/address';
import type { SolanaAddress } from '../src/solana/address';
import { u16, u64 } from '../src/solana/layout';
import type { RouteAccount, SwapRoute } from '../src/solana/payload';
import { canPassThrough, quoteThrough, swapThrough } from '../src/solana/venues/router';
import type { HeldAccount, VenuePool } from '../src/solana/venues/venue';
import { AUTHORITY, moments, tokenAccount, trades } from './fixtures/raydium/moments';

const U64_MAX = (1n << 64n) - 1n;
const USDC_TEXT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const MSOL_TEXT = 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So';
const USDC = fromBase58(USDC_TEXT);
const MSOL = fromBase58(MSOL_TEXT);
const AMM4_PROGRAM = fromBase58('675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8');
const AMM4_AUTHORITY = fromBase58('5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1');
const ROUTER = fromBase58('routeUGWgWzqBWFcrCfv8tritsqukccJPu3q5GPP3xS');

const start = moments[0]!;
/** MASK keeps 3% of every transfer, so its pools and its accounts are of the newer token program. */
const MASK = start
  .pool('maskSolClmm')
  .mints.find((mint) => start.get(mint)?.owner === TOKEN_2022_PROGRAM)!;

const through = trades.filter((t) => t.pools.length === 2);
const paid = through.filter((t) => t.out !== null);
const other = (pool: VenuePool, mint: SolanaAddress) => pool.mints.find((m) => m !== mint)!;

const accounts = {
  authority: `0x${'a1'.repeat(32)}`,
  source: `0x${'b2'.repeat(32)}`,
  target: `0x${'c3'.repeat(32)}`,
} as const;
const MIDDLE = `0x${'d4'.repeat(32)}` as const;

const r = (address: SolanaAddress): RouteAccount => ({ address, writable: false, signer: false });
const w = (address: SolanaAddress): RouteAccount => ({ address, writable: true, signer: false });
const told = (route: SwapRoute) => ({
  accounts: route.accounts.map(
    (a) => `${a.signer ? 's' : ''}${a.writable ? 'w' : a.signer ? '' : 'r'} ${toBase58(a.address)}`,
  ),
  data: toHex(route.data).slice(2),
});

function routeOf({ moment, pools, mintIn, amountIn }: (typeof trades)[number]) {
  const [first, second] = [moment.pool(pools[0]!), moment.pool(pools[1]!)];
  return swapThrough(first, second, mintIn, amountIn, accounts, MIDDLE)!;
}

describe('a quote through two pools', () => {
  it('is what mainnet paid, to the last unit, for every mix of pools', () => {
    const compared = new Map<string, number>();
    for (const { moment, pools, mintIn, amountIn, out, units } of paid) {
      const [first, second] = [moment.pool(pools[0]!), moment.pool(pools[1]!)];
      const quote = quoteThrough(first, second, mintIn, amountIn);
      expect(quote?.out, `${amountIn} through ${pools.join(' and ')}`).toBe(out);
      expect(quote!.units).toBeGreaterThanOrEqual(units);
      expect(quote!.units).toBeLessThan(units + 150_000);
      const mix = `${first.venue} ${second.venue}`;
      compared.set(mix, (compared.get(mix) ?? 0) + 1);
    }
    expect([...compared.keys()].sort()).toEqual([
      'amm4 amm4',
      'amm4 clmm',
      'clmm amm4',
      'clmm clmm',
    ]);
    for (const [mix, count] of compared) expect(count, mix).toBeGreaterThanOrEqual(12);
  });

  it('has the units of both pools and what the routing program takes itself', () => {
    const [first, second] = [start.pool('raySolAmm4'), start.pool('rayUsdcClmm')];
    const amount = 1_000_000_000n;
    const sold = first.quote(WRAPPED_SOL, amount)!;
    const bought = second.quote(other(first, WRAPPED_SOL), sold.out)!;
    expect(quoteThrough(first, second, WRAPPED_SOL, amount)!.units).toBe(
      sold.units + bought.units + 75_000,
    );
  });

  it('counts what the token in the middle keeps, on its way in and on its way out', () => {
    const { data } = start.get(MASK)!;
    const at = extensionAt(data, 1);
    const free = start.with(MASK, at + 72 + 16, u16(0)).with(MASK, at + 90 + 16, u16(0));
    const outOf = (moment: typeof start) =>
      quoteThrough(
        moment.pool('maskSolClmm'),
        moment.pool('maskUsdcClmm'),
        WRAPPED_SOL,
        100_000_000n,
      )!.out;
    const share = Number((outOf(start) * 10_000n) / outOf(free)) / 10_000;
    expect(share).toBeGreaterThan(0.97 * 0.97 - 0.005);
    expect(share).toBeLessThan(0.97 * 0.97 + 0.02);
  });

  it('is none for what mainnet refused: too little to buy anything, or more than a pool has', () => {
    const refused = through.filter((t) => t.out === null);
    expect(refused.filter((t) => t.amountIn < 1_000n).length).toBeGreaterThanOrEqual(4);
    expect(refused.filter((t) => t.amountIn > 1_000n).length).toBeGreaterThanOrEqual(4);
    for (const { moment, pools, mintIn, amountIn } of refused) {
      const [first, second] = [moment.pool(pools[0]!), moment.pool(pools[1]!)];
      expect(quoteThrough(first, second, mintIn, amountIn)).toBeNull();
      expect(swapThrough(first, second, mintIn, amountIn, accounts, MIDDLE)).toBeNull();
    }
  });

  it('is none for nothing, for more than there is, and for more than either pool can take', () => {
    const pairs = [
      ['msolSolAmm4', 'msolUsdcAmm4'],
      ['msolSolAmm4', 'msolUsdcClmm'],
      ['msolSolClmm', 'msolUsdcAmm4'],
      ['msolSolClmm', 'msolUsdcClmm'],
    ] as const;
    for (const [one, two] of pairs) {
      const [first, second] = [start.pool(one), start.pool(two)];
      for (const amount of [0n, -1n, U64_MAX + 1n, 1n << 200n]) {
        expect(quoteThrough(first, second, WRAPPED_SOL, amount)).toBeNull();
        expect(swapThrough(first, second, WRAPPED_SOL, amount, accounts, MIDDLE)).toBeNull();
      }
      const onlyCurves = one.endsWith('Amm4') && two.endsWith('Amm4');
      expect(quoteThrough(first, second, WRAPPED_SOL, U64_MAX) !== null).toBe(onlyCurves);
    }
    const large = 120_000_000_000n;
    expect(start.pool('msolSolAmm4').quote(WRAPPED_SOL, large)).not.toBeNull();
    expect(
      quoteThrough(start.pool('msolSolAmm4'), start.pool('msolUsdcClmm'), WRAPPED_SOL, large),
    ).toBeNull();
  });

  it('is none for pools that do not follow each other, or lead back to the token that is sold', () => {
    const [msolSol, msolUsdc, raySol] = [
      start.pool('msolSolAmm4'),
      start.pool('msolUsdcAmm4'),
      start.pool('raySolAmm4'),
    ];
    const amount = 1_000_000_000n;
    const none = (first: VenuePool, second: VenuePool, mintIn: SolanaAddress) => {
      expect(quoteThrough(first, second, mintIn, amount)).toBeNull();
      expect(swapThrough(first, second, mintIn, amount, accounts, MIDDLE)).toBeNull();
    };
    none(msolUsdc, raySol, USDC);
    none(msolSol, msolUsdc, USDC);
    none(msolSol, msolSol, WRAPPED_SOL);
    none(msolSol, start.pool('msolSolClmm'), WRAPPED_SOL);
  });

  it('is none when either pool cannot be in a call of the routing program', () => {
    const [cpmm, msolUsdc] = [start.pool('solUsdcCpmm'), start.pool('msolUsdcAmm4')];
    expect(cpmm.quote(WRAPPED_SOL, 1_000_000n)).not.toBeNull();
    for (const [first, second, mintIn] of [
      [cpmm, msolUsdc, WRAPPED_SOL],
      [msolUsdc, cpmm, MSOL],
    ] as const) {
      expect(quoteThrough(first, second, mintIn, 1_000_000n)).toBeNull();
      expect(swapThrough(first, second, mintIn, 1_000_000n, accounts, MIDDLE)).toBeNull();
    }
  });
});

describe('the call that swaps through two pools', () => {
  it('is the one mainnet took in the simulations', () => {
    const recorded = paid.filter((t) => t.route);
    const mixes = new Set<string>();
    for (const trade of recorded) {
      const { moment, pools, mintIn, amountIn, route } = trade;
      const [first, second] = [moment.pool(pools[0]!), moment.pool(pools[1]!)];
      const middle = other(first, mintIn);
      const own = (mint: SolanaAddress) => tokenAccount(toBase58(mint)).address;
      const call = swapThrough(
        first,
        second,
        mintIn,
        amountIn,
        { authority: AUTHORITY, source: own(mintIn), target: own(other(second, middle)) },
        own(middle),
      )!;
      expect(call.program).toBe(ROUTER);
      expect(told(call), pools.join(' and ')).toEqual(route);
      mixes.add(`${first.venue} ${second.venue}`);
    }
    expect(mixes.size).toBe(4);
    expect(recorded.length).toBeGreaterThanOrEqual(10);
  });

  it('has the accounts of the program itself, then those of each pool in the order of the trade', () => {
    const [first, second] = [start.pool('msolSolAmm4'), start.pool('msolUsdcAmm4')];
    const vaults = (pool: VenuePool) => {
      const { data } = start.get(pool.address)!;
      return [336, 368].map((at) => w(toHex(data.slice(at, at + 32))));
    };
    const part = (
      pool: VenuePool,
      into: SolanaAddress,
      sold: SolanaAddress,
      bought: SolanaAddress,
    ) => {
      const itself = w(pool.address);
      return [
        ...[r(AMM4_PROGRAM), w(into), r(sold), r(bought), itself, r(AMM4_AUTHORITY)],
        ...[itself, itself, itself, ...vaults(pool)],
        ...[itself, itself, itself, itself, itself, itself],
      ];
    };
    const route = swapThrough(first, second, WRAPPED_SOL, 0x0102030405n, accounts, MIDDLE)!;
    expect(route.program).toBe(ROUTER);
    expect(route.accounts).toEqual([
      ...[TOKEN_PROGRAM, TOKEN_2022_PROGRAM, ASSOCIATED_TOKEN_PROGRAM, SYSTEM_PROGRAM].map(r),
      { address: accounts.authority, writable: false, signer: true },
      w(accounts.source),
      w(accounts.target),
      ...part(first, MIDDLE, WRAPPED_SOL, MSOL),
      ...part(second, accounts.target, MSOL, USDC),
    ]);
    // Exactly this much in, no minimum, and no price limits after it.
    expect(toHex(route.data)).toBe('0x0005040302010000000000000000000000');
  });

  it('has the authority as its only signer, never writable, and every account under one flag', () => {
    for (const trade of paid) {
      const route = routeOf(trade);
      expect(route.accounts.filter((a) => a.signer || a.address === accounts.authority)).toEqual([
        { address: accounts.authority, writable: false, signer: true },
      ]);
      const writable = new Map(route.accounts.map((a) => [a.address, a.writable]));
      for (const a of route.accounts) expect(writable.get(a.address)).toBe(a.writable);
    }
  });

  it('names an account twice only where the program wants it twice', () => {
    for (const trade of paid) {
      const { moment, pools, mintIn } = trade;
      const seen = new Set<SolanaAddress>();
      const twice = new Set<SolanaAddress>();
      for (const { address } of routeOf(trade).accounts) {
        if (seen.has(address)) twice.add(address);
        seen.add(address);
      }
      const both = pools.map((name) => moment.pool(name));
      const allowed = new Set<SolanaAddress>([
        accounts.target,
        other(both[0]!, mintIn),
        ...both.filter((pool) => pool.venue === 'amm4').map((pool) => pool.address),
        ...(both[0]!.venue === both[1]!.venue ? sharedBy(both[0]!, both[1]!) : []),
      ]);
      expect([...twice].filter((address) => !allowed.has(address))).toEqual([]);
      expect(seen.has(MIDDLE)).toBe(true);
    }
  });

  it('leaves out the tick arrays that the amount does not come near, and only those', () => {
    let left = 0;
    for (const trade of paid) {
      const { moment, pools, mintIn, amountIn } = trade;
      const [first, second] = [moment.pool(pools[0]!), moment.pool(pools[1]!)];
      const middle = other(first, mintIn);
      const named = new Set(routeOf(trade).accounts.map((a) => a.address));
      const legs = [
        [first, mintIn, amountIn, accounts.source, MIDDLE],
        [second, middle, first.quote(mintIn, amountIn)!.out, MIDDLE, accounts.target],
      ] as const;
      for (const [pool, sold, amount, source, target] of legs) {
        const whole = pool.hop(sold, target)!.map((a) => a.address);
        const alone = pool.swap(sold, amount, { ...accounts, source, target }).accounts;
        const missing = whole.filter((address) => !named.has(address));
        expect(alone.filter((a) => missing.includes(a.address))).toEqual([]);
        // A tick array, or the bitmap extension when only arrays that the pool knows itself are left.
        for (const address of missing) {
          expect([10_240, 1_832]).toContain(moment.get(address)?.data.length ?? 10_240);
        }
        left += missing.length;
      }
    }
    expect(left).toBeGreaterThan(0);
  });
});

/** What two pools of one program both name. */
const sharedBy = (first: VenuePool, second: VenuePool) => {
  const named = new Set(first.hop(first.mints[0], MIDDLE)!.map((a) => a.address));
  return second
    .hop(second.mints[0], MIDDLE)!
    .flatMap((a) => (named.has(a.address) ? a.address : []));
};

/** Where the value of an extension begins in an account of the newer token program. */
function extensionAt(data: Uint8Array, wanted: number): number {
  const view = new DataView(data.buffer, data.byteOffset);
  for (let at = 166; at + 4 <= data.length; at += 4 + view.getUint16(at + 2, true)) {
    if (view.getUint16(at, true) === wanted) return at + 4;
  }
  throw new Error(`no extension ${wanted}`);
}

describe('an account for the token in the middle', () => {
  const made = {
    [WRAPPED_SOL]: tokenAccount(toBase58(WRAPPED_SOL)).account,
    [USDC]: tokenAccount(USDC_TEXT).account,
    [MASK]: tokenAccount(toBase58(MASK)).account,
  };
  const changed = (account: HeldAccount, at: number, bytes: Uint8Array | readonly number[]) => {
    const data = account.data.slice();
    data.set(bytes, at);
    return { ...account, data };
  };
  const all = Object.entries(made) as [SolanaAddress, HeldAccount][];

  it('is safe as a token program made it, whatever lies in it', () => {
    for (const [mint, account] of all) {
      expect(canPassThrough(account, mint, AUTHORITY)).toBe(true);
      expect(canPassThrough(changed(account, 64, u64(7n)), mint, AUTHORITY)).toBe(true);
    }
  });

  it('is not when there is none, or it is another token’s, another owner’s or no token account', () => {
    expect(canPassThrough(null, USDC, AUTHORITY)).toBe(false);
    for (const [mint, account] of all) {
      expect(canPassThrough(account, MSOL, AUTHORITY)).toBe(false);
      expect(canPassThrough(account, mint, accounts.authority)).toBe(false);
      expect(canPassThrough(changed(account, 32, keyBytes(MSOL)), mint, AUTHORITY)).toBe(false);
      expect(canPassThrough({ ...account, owner: SYSTEM_PROGRAM }, mint, AUTHORITY)).toBe(false);
      const short = { ...account, data: account.data.slice(0, 164) };
      expect(canPassThrough(short, mint, AUTHORITY)).toBe(false);
      expect(canPassThrough({ ...account, data: new Uint8Array() }, mint, AUTHORITY)).toBe(false);
    }
  });

  it('is not when it was never made, is frozen, or somebody else may spend from it or close it', () => {
    for (const [mint, account] of all) {
      for (const state of [0, 2, 3]) {
        expect(canPassThrough(changed(account, 108, [state]), mint, AUTHORITY)).toBe(false);
      }
      expect(canPassThrough(changed(account, 72, [1]), mint, AUTHORITY)).toBe(false);
      expect(canPassThrough(changed(account, 129, [1]), mint, AUTHORITY)).toBe(false);
    }
  });

  it('is not when it asks more of a transfer than a new account does', () => {
    const { owner, data } = made[MASK]!;
    const added = (type: number, value: readonly number[]) => ({
      owner,
      data: concatBytes(data, u16(type), u16(value.length), Uint8Array.from(value)),
    });
    expect(canPassThrough(added(7, []), MASK, AUTHORITY)).toBe(true);
    expect(canPassThrough(added(0, []), MASK, AUTHORITY)).toBe(true);
    // A memo with every transfer in, no transfers by programs, and one that nobody knows yet.
    for (const type of [8, 11, 5, 99]) {
      expect(canPassThrough(added(type, [1]), MASK, AUTHORITY)).toBe(false);
    }
    expect(canPassThrough(changed({ owner, data }, 165, [1]), MASK, AUTHORITY)).toBe(false);
    // The older program has no longer accounts.
    expect(canPassThrough({ owner: TOKEN_PROGRAM, data }, MASK, AUTHORITY)).toBe(false);
  });
});
