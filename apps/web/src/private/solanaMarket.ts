import {
  TOKEN_PROGRAM,
  WRAPPED_SOL,
  atRest,
  bestRoute,
  canPassThrough,
  programAddress,
  readPools,
  tokenAccountOf,
  type ListedPool,
  type PoolAccounts,
  type ReadAccounts,
  type SolanaAddress,
  type SwapRoute,
  type Trade,
  type TradedPool,
  type VenuePool,
} from '@moor/shielded/solana';
import type { ListedToken } from '@moor/shielded/solana-tokens';
import { zeroAddress } from 'viem';
import type { SolanaChain } from '../lib/solanaChain';

/** What an amount brings now, and the call that brings it. */
export interface SolanaTrade {
  out: bigint;
  /** What it would bring at the price of the large pools, if its own size did not move that. */
  atRest: bigint;
  /** The tokens between the two. */
  via: readonly SolanaAddress[];
  call: SwapRoute;
}

export interface SolanaSeller {
  key: SolanaAddress;
  /** The token program of what it sells. */
  program?: SolanaAddress | null | undefined;
}
export interface SolanaSale {
  out: bigint;
  call: SwapRoute;
  middle?: SolanaAddress;
}

/** Where a private balance on Solana trades. The coin goes by the zero address, as everywhere in the pool. */
export interface SolanaMarket {
  /** Reads what a swap between two tokens can go through, unless that was just done. `now` is for the press. */
  look(from: SolanaAddress, to: SolanaAddress, now?: boolean): Promise<void>;
  /** The best of what was read last. Null when nothing there trades the two, or not that much. */
  best(from: SolanaAddress, to: SolanaAddress, amountIn: bigint): SolanaTrade | null;
  /** The same for a one-time key that sells from its own accounts, and can open one for a coin in between. */
  sell(
    from: SolanaAddress,
    to: SolanaAddress,
    amountIn: bigint,
    key: SolanaSeller,
  ): SolanaSale | null;
  /** Whether anything there trades the two at all. */
  joins(from: SolanaAddress, to: SolanaAddress): boolean;
}

/** Blocks come every 0.4 seconds, and a form that stays open asks for its price again every ten. */
const FRESH_MS = 8_000;
/** What the pool's own work leaves of the units a transaction can have. */
const ROUTE_UNITS = 850_000;

/** The most a trade may lose to the size of the pools, in basis points. */
const MOST_LOST_BPS = 500n;
/** Shares of an amount that are small enough to ask whether less of it would find a price. */
const LESS = [10n, 1_000n, 1_000_000n, 1_000_000_000n];

export const losesTooMuch = ({ out, atRest }: Pick<SolanaTrade, 'out' | 'atRest'>) =>
  out * 10_000n < atRest * (10_000n - MOST_LOST_BPS);

/** Whether a trade has no price for being too large, and a smaller one would have one. */
export const isTooLarge = (
  market: SolanaMarket,
  from: SolanaAddress,
  to: SolanaAddress,
  amountIn: bigint,
) => LESS.some((share) => market.best(from, to, amountIn / share) !== null);

const mintOf = (token: SolanaAddress) => (token === zeroAddress ? WRAPPED_SOL : token);

const larger = (a: bigint, b: bigint) => (a > b ? a : b);

interface Seen {
  at: number;
  pools: readonly TradedPool[];
  /** By token, an account of the pool's a swap can pass through. */
  between: ReadonlyMap<SolanaAddress, SolanaAddress>;
}

/**
 * The pools of the listed tokens, and those the relayer finds for any other. They are read whole, so the node learns which two tokens somebody looks at, and neither
 * which way nor how much. The price is worked out here.
 */
export function raydiumMarket({
  rpc,
  pool,
  tokens,
  poolsOf,
  middles,
}: {
  rpc: { accounts: ReadAccounts };
  pool: PoolAccounts;
  /** The listed ones, USDC first. */
  tokens: readonly ListedToken[];
  /** Where any other coin trades. */
  poolsOf: (mint: SolanaAddress) => Promise<readonly ListedPool[]>;
  /** Accounts the relayers keep for swaps that go through a third token, by that token. */
  middles: () => ReadonlyMap<SolanaAddress, readonly SolanaAddress[]>;
}): SolanaMarket {
  const seen = new Map<string, Seen>();
  const reading = new Map<string, Promise<void>>();

  // Every token names its pools with SOL and USDC. SOL names none, so for SOL it is those of USDC. The largest of these
  // comes along with every pair, to compare a price in SOL with one in USDC.
  const usdc = tokens[0]!;
  const poolsFor = async (pair: readonly SolanaAddress[]) => {
    const named = await Promise.all(
      pair.map((token) => {
        const listed = token === zeroAddress ? usdc : tokens.find((t) => t.mint === token);
        return listed ? Promise.resolve(listed.pools) : poolsOf(token);
      }),
    );
    return [...named.flat(), ...usdc.pools.slice(0, 1)];
  };

  /**
   * What the amount would bring at the price of the large pools: sold for SOL and that for the other token, each through
   * USDC if that pays more. No call goes that way, since it may take four pools, but it shows when the few pools a call
   * can use ask far more than everybody else.
   */
  const elsewhere = (pools: readonly TradedPool[], { mintIn, mintOut, amountIn }: Trade) => {
    const way: VenuePool[] = [];
    let amount = amountIn / 1_000n || amountIn;
    for (const [from, to] of [
      [mintIn, WRAPPED_SOL],
      [WRAPPED_SOL, mintOut],
    ] as const) {
      if (from === to) continue;
      const leg = bestRoute(pools, {
        ...{ mintIn: from, mintOut: to, amountIn: amount },
        through: [usdc.mint],
      });
      if (!leg) return 0n;
      way.push(...leg.pools);
      amount = leg.out;
    }
    return atRest({ pools: way, out: 0n }, { mintIn, amountIn });
  };

  const accountsBetween = async () => {
    const offered = [...middles()].flatMap(([mint, addresses]) =>
      addresses.map((address) => ({ mint, address })),
    );
    const accounts = offered.length > 0 ? await rpc.accounts(offered.map((o) => o.address)) : [];
    const usable = offered.filter(({ mint }, i) =>
      canPassThrough(accounts[i] ?? null, mint, pool.scratch),
    );
    return new Map(usable.reverse().map(({ mint, address }) => [mint, address]));
  };

  const read = async (key: string, pair: readonly SolanaAddress[]) => {
    const [pools, between] = await Promise.all([
      poolsFor(pair).then((listed) => readPools(listed, (addresses) => rpc.accounts(addresses))),
      accountsBetween(),
    ]);
    seen.set(key, { at: Date.now(), pools, between });
  };

  return {
    look(from, to, now = false) {
      const pair = [from, to].sort();
      const key = pair.join();
      const last = seen.get(key);
      if (!now && last && Date.now() - last.at < FRESH_MS) return Promise.resolve();
      const same = reading.get(key);
      if (!now && same) return same;
      const asking = read(key, pair).finally(() => {
        if (reading.get(key) === asking) reading.delete(key);
      });
      reading.set(key, asking);
      return asking;
    },
    best(from, to, amountIn) {
      const known = seen.get([from, to].sort().join());
      if (!known || from === to || amountIn <= 0n) return null;
      const { pools, between } = known;
      const trade = { mintIn: mintOf(from), mintOut: mintOf(to), amountIn };
      const route = bestRoute(pools, {
        ...trade,
        through: [...between.keys()],
        budget: ROUTE_UNITS,
      });
      if (!route) return null;
      const { middle } = route;
      const { scratch: authority, scratchIn: source, scratchOut: target } = pool;
      return {
        out: route.out,
        atRest: larger(atRest(route, trade), elsewhere(pools, trade)),
        via: middle ? [middle] : [],
        call: route.build({ authority, source, target }, middle ? between.get(middle) : undefined),
      };
    },
    sell(from, to, amountIn, { key, program }) {
      const known = seen.get([from, to].sort().join());
      if (!known || from === to || amountIn <= 0n) return null;
      const [mintIn, mintOut] = [mintOf(from), mintOf(to)];
      const through = [WRAPPED_SOL, usdc.mint].filter((m) => m !== mintIn && m !== mintOut);
      const route = bestRoute(known.pools, { mintIn, mintOut, amountIn, through });
      if (!route) return null;
      const { middle, out } = route;
      const own = (mint: SolanaAddress, of = TOKEN_PROGRAM) => tokenAccountOf(key, mint, of);
      const held = {
        authority: key,
        source: own(mintIn, program ?? TOKEN_PROGRAM),
        target: own(mintOut),
      };
      const call = route.build(held, middle ? own(middle) : undefined);
      return { out, call, ...(middle && { middle }) };
    },
    joins(from, to) {
      const known = seen.get([from, to].sort().join());
      if (!known) return false;
      const trades = (a: SolanaAddress, b: SolanaAddress) =>
        known.pools.some(({ mints }) => mints.includes(a) && mints.includes(b));
      const [a, b] = [mintOf(from), mintOf(to)];
      return trades(a, b) || [...known.between.keys()].some((m) => trades(a, m) && trades(m, b));
    },
  };
}

/** With play money there is no market, only an exchange that always pays the same for one SOL. */
export function playMarket(
  { program, usdcPerSol }: NonNullable<SolanaChain['exchange']>,
  pool: PoolAccounts,
  usdc: SolanaAddress,
): SolanaMarket {
  const desk = programAddress(program, ['exchange']).address;
  const [sol, dollars] = [10n ** 9n, BigInt(Math.round(usdcPerSol * 1e6))];
  const plain = (address: SolanaAddress, writable = false) => ({
    ...{ address, writable },
    signer: false,
  });
  const joins = (from: SolanaAddress, to: SolanaAddress) =>
    (from === zeroAddress && to === usdc) || (from === usdc && to === zeroAddress);
  const exchange = (
    [from, to]: readonly [SolanaAddress, SolanaAddress],
    amountIn: bigint,
    [authority, source, target]: readonly [SolanaAddress, SolanaAddress, SolanaAddress],
  ) => {
    if (!joins(from, to) || amountIn <= 0n) return null;
    const sells = from === zeroAddress;
    const out = sells ? (amountIn * dollars) / sol : (amountIn * sol) / dollars;
    const data = new DataView(new ArrayBuffer(17));
    data.setUint8(0, 1);
    data.setBigUint64(1, amountIn, true);
    data.setBigUint64(9, out, true);
    const call: SwapRoute = {
      program,
      accounts: [
        { address: authority, writable: false, signer: true },
        plain(source, true),
        plain(target, true),
        plain(tokenAccountOf(desk, mintOf(from), TOKEN_PROGRAM), true),
        plain(tokenAccountOf(desk, mintOf(to), TOKEN_PROGRAM), true),
        plain(desk),
        plain(TOKEN_PROGRAM),
      ],
      data: new Uint8Array(data.buffer),
    };
    return { out, call };
  };
  return {
    look: () => Promise.resolve(),
    joins,
    best(from, to, amountIn) {
      const found = exchange([from, to], amountIn, [pool.scratch, pool.scratchIn, pool.scratchOut]);
      return found && { ...found, atRest: found.out, via: [] };
    },
    sell: (from, to, amountIn, { key }) =>
      exchange([from, to], amountIn, [
        key,
        tokenAccountOf(key, mintOf(from), TOKEN_PROGRAM),
        tokenAccountOf(key, mintOf(to), TOKEN_PROGRAM),
      ]),
  };
}
