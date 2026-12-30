import { describe, expect, it, vi } from 'vitest';

import {
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WRAPPED_SOL,
  fromBase58,
  keyBytes,
} from '../src/solana/address';
import type { SolanaAddress } from '../src/solana/address';
import * as solana from '../src/solana/index';
import { u64 } from '../src/solana/layout';
import { readTokenAmount } from '../src/solana/tokens';
import { atRest, bestRoute, readPools } from '../src/solana/venues/best';
import type { BestRoute, RouteSearch } from '../src/solana/venues/best';
import { readClock } from '../src/solana/venues/mint';
import { swapThrough } from '../src/solana/venues/router';
import { CLOCK } from '../src/solana/venues/venue';
import type { HeldAccount, VenuePool } from '../src/solana/venues/venue';
import { listed, moments, trades } from './fixtures/raydium/moments';
import type { Moment } from './fixtures/raydium/moments';

const U64_MAX = (1n << 64n) - 1n;
const USDC = fromBase58('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const MSOL = fromBase58('mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So');
const RAY = fromBase58('4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R');
const start = moments[0]!;
const MASK = start
  .pool('maskSolClmm')
  .mints.find((mint) => start.get(mint)?.owner === TOKEN_2022_PROGRAM)!;
const TOKENS = [WRAPPED_SOL, USDC, MSOL, RAY, MASK];

const accounts = {
  authority: `0x${'a1'.repeat(32)}`,
  source: `0x${'b2'.repeat(32)}`,
  target: `0x${'c3'.repeat(32)}`,
} as const;
const MIDDLE = `0x${'d4'.repeat(32)}` as const;

const refs = [...listed.values()];
const addressOf = (name: string) => listed.get(name)!.address;
const nameOf = (pool: VenuePool) =>
  [...listed].find(([, { address }]) => address === pool.address)![0];
const namesOf = (route: BestRoute | null) => route?.pools.map(nameOf);
const allPools = (moment: Moment) => [...listed.keys()].map((name) => moment.pool(name));
const readFrom = (moment: Moment) =>
  vi.fn((addresses: readonly SolanaAddress[]) =>
    Promise.resolve(addresses.map((address) => moment.get(address))),
  );

describe('reading pools', () => {
  it('asks for the pools first, then for everything at once, and names nothing twice', async () => {
    const read = readFrom(start);
    const pools = await readPools([...refs, refs[0]!, refs[3]!], read);
    expect(pools.map((pool) => pool.address)).toEqual(refs.map((ref) => ref.address));
    expect(read).toHaveBeenCalledTimes(2);
    const [[first], [second]] = read.mock.calls as [[SolanaAddress[]], [SolanaAddress[]]];
    expect(first).toEqual(refs.map((ref) => ref.address));
    expect(new Set(second).size).toBe(second.length);
    expect(second).toEqual(expect.arrayContaining([...start.held.keys()]));
    expect(second).toContain(CLOCK);
    expect(second.length).toBeLessThanOrEqual(100);
  });

  it('gives the pools as they were in the second read', async () => {
    const [before, after] = [start, moments.at(-1)!];
    const name = [...listed.keys()].find(
      (n) =>
        before.pool(n).quote(WRAPPED_SOL, 1_000_000_000n)?.out !==
        after.pool(n).quote(WRAPPED_SOL, 1_000_000_000n)?.out,
    )!;
    const answers = [before, after];
    const read = (addresses: readonly SolanaAddress[]) => {
      const moment = answers.shift()!;
      return Promise.resolve(addresses.map((address) => moment.get(address)));
    };
    const [pool] = await readPools([listed.get(name)!], read);
    expect(pool!.quote(WRAPPED_SOL, 1_000_000_000n)).toEqual(
      after.pool(name).quote(WRAPPED_SOL, 1_000_000_000n),
    );
  });

  it('leaves out what is no pool of its program and a pool that must not be used', async () => {
    const off = start.with(addressOf('maskSolClmm'), 389, [0b10000]);
    const nowhere = `0x${'77'.repeat(32)}` as const;
    const pools = await readPools(
      [
        { venue: 'clmm', address: addressOf('msolSolAmm4') },
        { venue: 'amm4', address: nowhere },
        listed.get('maskSolClmm')!,
        listed.get('raySolAmm4')!,
      ],
      readFrom(off),
    );
    expect(pools.map(nameOf)).toEqual(['raySolAmm4']);
  });

  it('finds a pool that is also listed under another program, before or after', async () => {
    const [right, wrong] = [
      listed.get('raySolAmm4')!,
      { venue: 'clmm', address: addressOf('raySolAmm4') } as const,
    ];
    for (const both of [
      [right, wrong],
      [wrong, right],
    ]) {
      expect((await readPools(both, readFrom(start))).map(nameOf)).toEqual(['raySolAmm4']);
    }
  });

  it('asks for the clock even when no pool names it', async () => {
    const pools = await readPools([listed.get('solUsdcCpmm')!], readFrom(start));
    expect(pools.map(nameOf)).toEqual(['solUsdcCpmm']);
  });

  it('reads nothing more when there is no pool among them, and nothing at all for none', async () => {
    const read = readFrom(start);
    expect(await readPools([{ venue: 'cpmm', address: USDC }], read)).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await readPools([], read)).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('passes on a read that fails, be it the first or the second', async () => {
    const failing = (from: number) => {
      let calls = 0;
      return (addresses: readonly SolanaAddress[]): Promise<(HeldAccount | null)[]> =>
        ++calls < from
          ? Promise.resolve(addresses.map((address) => start.get(address)))
          : Promise.reject(new Error('the node is gone'));
    };
    await expect(readPools(refs, failing(1))).rejects.toThrow('the node is gone');
    await expect(readPools(refs, failing(2))).rejects.toThrow('the node is gone');
  });

  it('says which tokens keep back a part of a transfer', async () => {
    const pools = await readPools(refs, readFrom(start));
    for (const pool of pools) {
      expect(pool.withheld, nameOf(pool)).toEqual(pool.mints.filter((mint) => mint === MASK));
    }
    // The same fee from the next epoch on, and none before.
    const { epoch } = readClock(start)!;
    const { data } = start.get(MASK)!;
    const fees = data.findIndex((_, i) => i > 165 && data[i] === 1 && data[i + 2] === 108) + 4;
    const later = start.with(MASK, fees + 88, [0, 0]).with(MASK, fees + 90, u64(epoch + 1n));
    const [pool] = await readPools([listed.get('maskSolClmm')!], readFrom(later));
    expect(pool!.withheld).toEqual([]);
  });
});

const mintOutOf = ({ moment, pools, mintIn }: (typeof trades)[number]) =>
  pools.reduce<SolanaAddress>(
    (mint, name) => moment.pool(name).mints.find((m) => m !== mint)!,
    mintIn,
  );

const choiceOf = (trade: (typeof trades)[number]) =>
  [moments.indexOf(trade.moment), trade.mintIn, mintOutOf(trade), trade.amountIn].join();

/** The trades that were simulated at one moment for one amount: what a buyer could choose from. */
const choices = [...new Set(trades.map(choiceOf))].map((choice) =>
  trades.filter((trade) => choiceOf(trade) === choice),
);

describe('the best route', () => {
  it('is chosen by prices that are mainnet’s, for the pools on their own as well', () => {
    const alone = trades.filter((trade) => trade.pools.length === 1);
    expect(alone).toHaveLength(12);
    for (const { moment, pools, mintIn, amountIn, out, units } of alone) {
      const quote = moment.pool(pools[0]!).quote(mintIn, amountIn)!;
      expect(quote.out, `${amountIn} in ${pools[0]!}`).toBe(out);
      expect(quote.units).toBeGreaterThanOrEqual(units);
    }
  });

  it('is the one that mainnet paid most for, among all it was asked about', () => {
    const kinds = new Set<string>();
    let complete = 0;
    for (const group of choices) {
      const { moment, mintIn, amountIn } = group[0]!;
      if (amountIn < 1_000n) continue;
      const mintOut = mintOutOf(group[0]!);
      const route = bestRoute(allPools(moment), { mintIn, mintOut, amountIn, through: TOKENS })!;
      const most = group.reduce((a, b) => ((b.out ?? 0n) > (a.out ?? 0n) ? b : a));
      expect(route.out).toBeGreaterThanOrEqual(most.out!);
      const taken = group.find((t) => t.pools.join() === namesOf(route)!.join());
      // Where not all of them stood still, the best may be one that has no number of mainnet's.
      if (!taken) continue;
      expect(route.out).toBe(most.out);
      expect(namesOf(route)).toEqual(most.pools);
      expect(route.units).toBeGreaterThanOrEqual(taken.units);
      kinds.add(route.pools.map((pool) => pool.venue).join(' '));
      complete++;
    }
    expect(complete).toBeGreaterThanOrEqual(6);
    expect(kinds.size).toBeGreaterThanOrEqual(3);
  });

  it('is found among every pool and every pair', () => {
    const amounts = [1_000n, 1_000_000n, 1_000_000_000n, 200_000_000_000n];
    for (const mintIn of TOKENS.slice(0, 4)) {
      for (const mintOut of TOKENS.slice(0, 4)) {
        if (mintIn === mintOut) continue;
        for (const amountIn of amounts) {
          const pools = allPools(start);
          const direct = pools.map((pool) =>
            pool.mints.includes(mintOut) ? pool.quote(mintIn, amountIn)?.out : undefined,
          );
          const pairs = pools.flatMap((first) =>
            pools.map((second) => {
              const middle = first.mints.find((m) => m !== mintIn)!;
              const apart = middle !== mintOut && second.mints.includes(mintOut);
              if (!apart || first.venue === 'cpmm' || second.venue === 'cpmm') return undefined;
              const between = first.quote(mintIn, amountIn)?.out;
              return between && second.quote(middle, between)?.out;
            }),
          );
          const most = [...direct, ...pairs].reduce<bigint>((a, b) => (b && b > a ? b : a), 0n);
          const route = bestRoute(pools, { mintIn, mintOut, amountIn, through: TOKENS });
          expect(route?.out ?? 0n).toBe(most);
        }
      }
    }
  });

  it('goes through a token in the middle only when it is told which', () => {
    const trade = { mintIn: MSOL, mintOut: RAY, amountIn: 1_000_000_000n };
    const pools = allPools(start);
    expect(bestRoute(pools, trade)).toBeNull();
    expect(bestRoute(pools, { ...trade, through: [USDC] })?.middle).toBe(USDC);
    expect(bestRoute(pools, { ...trade, through: [WRAPPED_SOL] })?.middle).toBe(WRAPPED_SOL);
    expect(bestRoute(pools, { ...trade, through: [MASK, MSOL, RAY] })).toBeNull();
    const direct = bestRoute(pools, { ...trade, mintOut: USDC })!;
    expect(direct.middle).toBeNull();
    expect(direct.pools).toHaveLength(1);
  });

  it('is none for no amount, too large a one, one token twice, or a token nobody trades', () => {
    const pools = allPools(start);
    const trade = { mintIn: WRAPPED_SOL, mintOut: USDC, amountIn: 1n, through: TOKENS };
    for (const amountIn of [0n, -1n, U64_MAX + 1n]) {
      expect(bestRoute(pools, { ...trade, amountIn })).toBeNull();
    }
    const amountIn = 1_000_000_000n;
    expect(bestRoute(pools, { ...trade, amountIn, mintOut: WRAPPED_SOL })).toBeNull();
    expect(bestRoute(pools, { ...trade, amountIn, mintOut: CLOCK })).toBeNull();
    expect(bestRoute(pools, { ...trade, amountIn, mintIn: CLOCK })).toBeNull();
    expect(bestRoute([], { ...trade, amountIn })).toBeNull();
  });

  it('never begins or ends with a token that keeps back a part, though it may go through one', async () => {
    const pools = await readPools(refs, readFrom(start));
    const amountIn = 100_000_000n;
    const search = (mintIn: SolanaAddress, mintOut: SolanaAddress) =>
      bestRoute(pools, { mintIn, mintOut, amountIn, through: TOKENS });
    expect(search(WRAPPED_SOL, MASK)).toBeNull();
    expect(search(MASK, USDC)).toBeNull();
    const only = pools.filter((pool) => pool.mints.includes(MASK));
    const route = bestRoute(only, {
      ...{ mintIn: WRAPPED_SOL, mintOut: USDC, amountIn },
      through: [MASK],
    });
    expect(namesOf(route)).toEqual(['maskSolClmm', 'maskUsdcClmm']);
  });
});

/** A pool that pays the same for any amount. */
function flat(
  id: number,
  mints: readonly [SolanaAddress, SolanaAddress],
  out: bigint,
  units: number,
): VenuePool {
  return {
    venue: 'amm4',
    address: `0x${id.toString(16).padStart(64, '0')}`,
    mints,
    quote: () => ({ out, units }),
    swap: () => ({ program: TOKEN_PROGRAM, accounts: [], data: Uint8Array.of(id) }),
    hop: () => [],
  };
}

describe('the choice between routes', () => {
  const trade: RouteSearch = { mintIn: WRAPPED_SOL, mintOut: USDC, amountIn: 10n, through: [RAY] };
  const direct = (id: number, out: bigint, units: number) =>
    flat(id, [WRAPPED_SOL, USDC], out, units);
  const pair = (out: bigint, units: number) => [
    flat(101, [RAY, WRAPPED_SOL], 5n, units),
    flat(102, [RAY, USDC], out, units),
  ];
  const chosen = (pools: VenuePool[], search = trade) =>
    bestRoute(pools, search)?.pools.map((pool) => Number(pool.address));

  it('goes by what arrives, then by the fewest units, then by the order of the pools', () => {
    expect(chosen([direct(1, 7n, 10), direct(2, 8n, 99), direct(3, 6n, 1)])).toEqual([2]);
    expect(chosen([direct(1, 8n, 30), direct(2, 8n, 10), direct(3, 8n, 20)])).toEqual([2]);
    expect(chosen([direct(1, 8n, 10), direct(2, 8n, 10)])).toEqual([1]);
    expect(chosen([...pair(9n, 10), direct(1, 8n, 10)])).toEqual([101, 102]);
    expect(chosen([...pair(8n, 10), direct(1, 8n, 10)])).toEqual([1]);
    expect(chosen([...pair(8n, 10), direct(1, 8n, 200_000)])).toEqual([101, 102]);
  });

  it('leaves out what takes more units than there are', () => {
    const pools = [direct(1, 7n, 100_000), direct(2, 8n, 100_001)];
    expect(chosen(pools, { ...trade, budget: 100_001 })).toEqual([2]);
    expect(chosen(pools, { ...trade, budget: 100_000 })).toEqual([1]);
    expect(chosen(pools, { ...trade, budget: 99_999 })).toBeUndefined();
    // Two pools may each fit and be too much together, with what the call itself takes.
    const units = bestRoute(pair(9n, 300_000), trade)!.units;
    expect(units).toBeGreaterThan(600_000);
    expect(chosen(pair(9n, 300_000), { ...trade, budget: units })).toEqual([101, 102]);
    expect(chosen(pair(9n, 300_000), { ...trade, budget: units - 1 })).toBeUndefined();
    // No transaction has more than 1.4 million, whether that is said or not.
    expect(chosen([direct(1, 7n, 1_400_001)])).toBeUndefined();
    expect(chosen(pair(9n, 700_000))).toBeUndefined();
  });
});

describe('the call of a route', () => {
  it('is that of its pool, or the one through both of its pools', () => {
    const pools = allPools(start);
    const [mintIn, amountIn] = [WRAPPED_SOL, 1_000_000_000n];
    const straight = bestRoute(pools, { mintIn, mintOut: MSOL, amountIn })!;
    expect(straight.build(accounts)).toEqual(straight.pools[0]!.swap(mintIn, amountIn, accounts));
    const onlyRay = pools.filter((pool) => pool.mints.includes(RAY));
    const route = bestRoute(onlyRay, { mintIn, mintOut: USDC, amountIn, through: [RAY] })!;
    const [first, second] = route.pools;
    const call = swapThrough(first!, second!, mintIn, amountIn, accounts, MIDDLE);
    expect(call).not.toBeNull();
    expect(route.build(accounts, MIDDLE)).toEqual(call);
    expect(() => route.build(accounts)).toThrow(TypeError);
  });

  it('is none when a pool names the account the swap is paid from, into or by as its own', () => {
    const [mintIn, amountIn] = [WRAPPED_SOL, 1_000_000_000n];
    const name = 'maskSolClmm';
    for (const ours of [accounts.authority, accounts.source, accounts.target]) {
      // Where the pool's account says which one keeps its past prices.
      const pool = start.with(addressOf(name), 201, keyBytes(ours)).pool(name);
      const route = bestRoute([pool], { mintIn, mintOut: MASK, amountIn })!;
      expect(() => route.build(accounts)).toThrow('names an account of the swap');
    }
    const pool = start.with(addressOf(name), 201, keyBytes(MIDDLE)).pool(name);
    const others = allPools(start).filter(
      ({ mints }) => mints.includes(USDC) && mints.includes(WRAPPED_SOL),
    );
    const search = { mintIn: USDC, mintOut: MASK, amountIn: 1_000_000n, through: [WRAPPED_SOL] };
    const route = bestRoute([pool, ...others], search)!;
    expect(route.pools).toHaveLength(2);
    expect(() => route.build(accounts, MIDDLE)).toThrow('names an account of the swap');
  });
});

describe('what an amount would bring at the price of a small trade', () => {
  const pools = allPools(start);
  const trade = { mintIn: WRAPPED_SOL, mintOut: USDC };
  const find = (names: string[], amountIn: bigint) =>
    bestRoute(
      names.map((name) => start.pool(name)),
      { ...trade, amountIn, through: TOKENS },
    )!;

  it('is the price in the reserves less the fee, when a pool is nothing but its reserves', () => {
    const amountIn = 30_000_000_000n;
    const route = bestRoute([start.pool('raySolAmm4')], {
      ...{ mintIn: WRAPPED_SOL, mintOut: RAY, amountIn },
    })!;
    const { data } = start.get(addressOf('raySolAmm4'))!;
    const reserve = (at: number) => {
      const vault = solana.solanaAddress(
        `0x${Buffer.from(data.slice(at, at + 32)).toString('hex')}`,
      );
      return readTokenAmount(start.get(vault)!.data);
    };
    const [sold, bought] =
      route.pools[0]!.mints[0] === WRAPPED_SOL
        ? [reserve(336), reserve(368)]
        : [reserve(368), reserve(336)];
    const exact = (((amountIn * bought) / sold) * 9_975n) / 10_000n;
    const still = atRest(route, { ...trade, amountIn });
    expect(still).toBeGreaterThan(route.out);
    expect(exact - still).toBeGreaterThanOrEqual(0n);
    expect(exact - still).toBeLessThan(exact / 10_000n);
  });

  it('is further above what arrives the larger the trade, through one pool or two', () => {
    for (const names of [
      ['solUsdcClmm'],
      ['raySolAmm4', 'rayUsdcAmm4'],
      ['raySolClmm', 'rayUsdcClmm'],
      ['msolSolAmm4', 'msolUsdcClmm'],
    ]) {
      const lost = [100_000_000n, 1_000_000_000n, 10_000_000_000n].map((amountIn) => {
        const route = find(names, amountIn);
        const still = atRest(route, { ...trade, amountIn });
        expect(still).toBeGreaterThanOrEqual(route.out);
        return Number(((still - route.out) * 1_000_000n) / still);
      });
      expect(lost, names.join()).toEqual([...lost].sort((a, b) => a - b));
      expect(lost[0]).toBeLessThan(lost[2]!);
    }
  });

  it('is never less than what arrives, nor far above it for a few units', () => {
    for (const amountIn of [30n, 100n, 1_000n, 54_321n, 1_000_000n]) {
      const route = bestRoute(pools, { ...trade, amountIn, through: TOKENS });
      if (!route) continue;
      const still = atRest(route, { ...trade, amountIn });
      expect(still).toBeGreaterThanOrEqual(route.out);
      expect(still - route.out).toBeLessThanOrEqual(route.out / 50n + 1n);
    }
  });

  it('is worked out in whole units, from the smallest share that still shows a price', () => {
    // A pool that pays the full price for anything but the whole amount, and half of it for that.
    const halving = (whole: bigint, price: bigint, per: bigint): VenuePool => ({
      ...flat(1, [WRAPPED_SOL, USDC], 0n, 1),
      quote(_, amount) {
        const out = (amount * price) / (amount < whole ? per : per * 2n);
        return out > 0n ? { out, units: 1 } : null;
      },
    });
    for (const [amountIn, price, per, expected] of [
      [5_000_000_000n, 2n, 7n, 1_428_571_000n],
      [2_000_001n, 2n, 7n, 571_420n],
      [54_329n, 2n, 7n, 15_522n],
      [30_000n, 2n, 7n, 8_570n],
      [10n, 3n, 1n, 30n],
      [10n, 2n, 7n, 1n],
    ] as const) {
      const route = bestRoute([halving(amountIn, price, per)], { ...trade, amountIn })!;
      expect(atRest(route, { ...trade, amountIn }), `${amountIn}`).toBe(expected);
    }
  });

  it('is what arrives when a tenth of the amount would bring nothing', () => {
    const route = bestRoute([start.pool('solUsdcClmm')], { ...trade, amountIn: 40n });
    expect(route?.out).toBeGreaterThan(0n);
    expect(atRest(route!, { ...trade, amountIn: 40n })).toBe(route!.out);
  });
});

describe('what the package offers of all this', () => {
  it('is enough to find a route, check the account in the middle and build the call', () => {
    expect(solana).toMatchObject({ atRest, bestRoute, readPools });
    for (const name of ['canPassThrough', 'cpmmPoolAddress', 'readSwapMint'] as const) {
      expect(solana[name]).toBeTypeOf('function');
    }
  });
});
