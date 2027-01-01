import {
  PoolAccounts,
  fromBase58,
  type ListedPool,
  type SolanaAddress,
  tokenAccountOf,
} from '@moor/shielded/solana';
import { LISTED_TOKENS } from '@moor/shielded/solana-tokens';
import { bytesToHex, concatBytes, hexToBytes, zeroAddress } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import recordings from '@moor/shielded/solana/recorded-pools/amm4';
import { recordedPool, written, type Recording } from '@moor/shielded/solana/recorded-pools';
import { raydiumMarket, playMarket } from '../src/private/solanaMarket';

type Held = { owner: SolanaAddress; data: Uint8Array };

const recorded = (id: string) =>
  recordedPool((recordings as unknown as Recording[]).find((r) => r.pool.startsWith(id))!);
const solUsdc = recorded('58oQ');
const rayUsdc = recorded('6Umm');
const tokenOf = (symbol: string) => LISTED_TOKENS.find((t) => t.symbol === symbol)!;
const [USDC, RAY, WIF] = ['USDC', 'RAY', 'WIF'].map((s) => tokenOf(s).mint) as [
  SolanaAddress,
  SolanaAddress,
  SolanaAddress,
];
const TOKEN_PROGRAM = fromBase58('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const pool = new PoolAccounts({
  program: fromBase58('FeKSvjfnsqR68ZiqakNXZMuMqZQjE1a3Pjnjk7iNCr34'),
  pool: fromBase58('7xDFzvdtEFAxepHToWKJjTaXwk2kZYFh4sjUsVkaQisS'),
  tree: fromBase58('5xwUhX7sJ4sJRbhScJ9getbgjp1mbBcdL4Kj83xkHw3H'),
  feeRecipient: RAY,
});
const BETWEEN = fromBase58('B7b7k3RZHtMWHUj3jDD87srQD7ae8HnnhZa4DkYBUTUt');

/** A token account as it is made: a mint, an owner, nothing on it, and ready. */
const tokenAccount = (mint: SolanaAddress, owner: SolanaAddress): Held => {
  const data = new Uint8Array(165);
  data.set(concatBytes([hexToBytes(mint), hexToBytes(owner)]));
  data[108] = 1;
  return { owner: TOKEN_PROGRAM, data };
};

/** A pool of SOL and `mint` made of the one of SOL and USDC, so it asks a price nobody else does. */
const QUIET = fromBase58('7xDFzvdtEFAxepHToWKJjTaXwk2kZYFh4sjUsVkaQisS');
function quietPool(mint: SolanaAddress, amount: bigint): [SolanaAddress, Held][] {
  const [solVault, vault] = [
    fromBase58('HfNzvJ1CZhKRGg1uWGp9sPJQeJdNoxU1CmYeUYr1dFMs'),
    fromBase58('A5wEEs5abyGcnpiwL43y1VVKG8GsoitgNjSrKeAxMP2s'),
  ];
  const data = solUsdc.account.data;
  const named = (at: number) => solUsdc.get(bytesToHex(data.slice(at, at + 32)))!;
  const left = new Uint8Array(new BigUint64Array([amount]).buffer);
  return [
    [
      QUIET,
      written(
        336,
        concatBytes([solVault, vault].map((a) => hexToBytes(a))),
      )(written(432, hexToBytes(mint))(solUsdc.account)),
    ],
    [solVault, named(336)],
    [vault, written(64, left)(written(0, hexToBytes(mint))(named(368)))],
  ];
}

let chain: Map<SolanaAddress, Held>;
let asked: SolanaAddress[][];
const rpc = {
  accounts: (addresses: readonly SolanaAddress[]) => {
    asked.push([...addresses]);
    return Promise.resolve(
      addresses.map((a) => {
        const held = chain.get(a) ?? solUsdc.get(a) ?? rayUsdc.get(a);
        return held ? { lamports: 1n, ...held } : null;
      }),
    );
  },
};
/** What a relayer would say of a coin that is not listed. */
const poolsOf = vi.fn((_mint: SolanaAddress) => Promise.resolve<ListedPool[]>([]));
const market = (middles: Record<SolanaAddress, SolanaAddress[]> = {}) =>
  raydiumMarket({
    rpc,
    pool,
    tokens: LISTED_TOKENS,
    poolsOf,
    middles: () => new Map(Object.entries(middles) as [SolanaAddress, SolanaAddress[]][]),
  });

beforeEach(() => {
  chain = new Map();
  asked = [];
  poolsOf.mockClear();
  vi.useRealTimers();
});

describe('swaps through the pools of the listed tokens', () => {
  it('bring what mainnet paid for the same trades', async () => {
    const swaps = market();
    await swaps.look(zeroAddress, USDC);
    let compared = 0;
    for (const { mintIn, amountIn, out } of solUsdc.trades) {
      const [from, to] = mintIn === USDC ? [USDC, zeroAddress] : [zeroAddress, USDC];
      expect(swaps.best(from, to, amountIn)?.out ?? null).toBe(out);
      compared += 1;
    }
    expect(compared).toBeGreaterThan(5);
  });

  it('call the pool from the accounts of the swap, with the whole amount', async () => {
    const swaps = market();
    await swaps.look(zeroAddress, USDC);
    const { call, via } = swaps.best(zeroAddress, USDC, 10n ** 9n)!;
    expect(call.accounts.filter((a) => a.signer).map((a) => a.address)).toEqual([pool.scratch]);
    const named = call.accounts.map((a) => a.address);
    expect(named).toEqual(expect.arrayContaining([pool.scratchIn, pool.scratchOut]));
    expect(new DataView(call.data.buffer, call.data.byteOffset).getBigUint64(1, true)).toBe(
      10n ** 9n,
    );
    expect(via).toEqual([]);
  });

  it('go through USDC when there is an account for it, and say so', async () => {
    chain.set(BETWEEN, tokenAccount(USDC, pool.scratch));
    const swaps = market({ [USDC]: [BETWEEN] });
    await swaps.look(zeroAddress, RAY);
    const trade = swaps.best(zeroAddress, RAY, 10n ** 9n)!;
    expect(trade.via).toEqual([USDC]);
    expect(trade.call.accounts.map((a) => a.address)).toContain(BETWEEN);
    // The same two trades one after the other.
    await swaps.look(zeroAddress, USDC);
    const usdc = swaps.best(zeroAddress, USDC, 10n ** 9n)!.out;
    await swaps.look(USDC, RAY);
    expect(trade.out).toBe(swaps.best(USDC, RAY, usdc)!.out);
  });

  it('take the next account when somebody spoiled the first, and none when all are', async () => {
    const other = fromBase58('FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR');
    chain.set(BETWEEN, tokenAccount(USDC, RAY));
    chain.set(other, tokenAccount(USDC, pool.scratch));
    const swaps = market({ [USDC]: [BETWEEN, other] });
    await swaps.look(zeroAddress, RAY, true);
    const named = swaps.best(zeroAddress, RAY, 10n ** 9n)!.call.accounts.map((a) => a.address);
    expect(named).toContain(other);
    expect(named).not.toContain(BETWEEN);
    chain.delete(other);
    await swaps.look(zeroAddress, RAY, true);
    expect(swaps.best(zeroAddress, RAY, 10n ** 9n)).toBeNull();
  });

  it('have no price before the pools were read, nor where no pool can be used', async () => {
    const swaps = market();
    expect(swaps.best(zeroAddress, USDC, 10n ** 9n)).toBeNull();
    await swaps.look(USDC, WIF);
    expect(swaps.best(USDC, WIF, 10n ** 6n)).toBeNull();
    expect(swaps.best(USDC, USDC, 10n ** 6n)).toBeNull();
  });

  it('ask the node the same whichever way and however much is traded', async () => {
    await market().look(zeroAddress, USDC);
    const oneWay = asked.splice(0);
    await market().look(USDC, zeroAddress);
    expect(asked).toEqual(oneWay);
  });

  it('are read once for a while, however often a price is asked for, and again at the press', async () => {
    vi.useFakeTimers();
    const swaps = market();
    await Promise.all([swaps.look(zeroAddress, USDC), swaps.look(USDC, zeroAddress)]);
    const once = asked.length;
    await swaps.look(zeroAddress, USDC);
    expect(asked).toHaveLength(once);
    await swaps.look(zeroAddress, USDC, true);
    expect(asked).toHaveLength(2 * once);
    vi.advanceTimersByTime(9_000);
    await swaps.look(zeroAddress, USDC);
    expect(asked).toHaveLength(3 * once);
  });

  it('keep the last price when the node does not answer, and say that it did not', async () => {
    const swaps = market();
    await swaps.look(zeroAddress, USDC);
    const before = swaps.best(zeroAddress, USDC, 10n ** 9n)!.out;
    const honest = rpc.accounts;
    rpc.accounts = () => Promise.reject(new Error('gone'));
    await expect(swaps.look(zeroAddress, USDC, true)).rejects.toThrow('gone');
    rpc.accounts = honest;
    expect(swaps.best(zeroAddress, USDC, 10n ** 9n)!.out).toBe(before);
    await swaps.look(zeroAddress, USDC);
    expect(swaps.best(zeroAddress, USDC, 10n ** 9n)!.out).toBe(before);
  });

  it('say how much the size of a trade costs on top of the price', async () => {
    const swaps = market();
    await swaps.look(zeroAddress, USDC);
    const small = swaps.best(zeroAddress, USDC, 10n ** 9n)!;
    const large = swaps.best(zeroAddress, USDC, 5_000n * 10n ** 9n)!;
    const lost = ({ out, atRest }: { out: bigint; atRest: bigint }) =>
      1 - Number(out) / Number(atRest);
    expect(lost(small)).toBeLessThan(0.001);
    expect(lost(large)).toBeGreaterThan(0.05);
  });
});

describe('a coin that is not listed', () => {
  const others = LISTED_TOKENS.filter((t) => t.symbol !== 'RAY');
  const swaps = () =>
    raydiumMarket({ rpc, pool, tokens: others, poolsOf, middles: () => new Map() });

  it('trades where the relayer says, for what those pools really ask', async () => {
    poolsOf.mockResolvedValueOnce([...tokenOf('RAY').pools]);
    const unlisted = swaps();
    await unlisted.look(USDC, RAY);
    expect(poolsOf.mock.calls).toEqual([[RAY]]);
    const same = market();
    await same.look(USDC, RAY);
    expect(unlisted.best(USDC, RAY, 10n ** 8n)!.out).toBe(same.best(USDC, RAY, 10n ** 8n)!.out);
    expect(poolsOf).toHaveBeenCalledTimes(1);
  });

  it('trades nowhere when the relayer names pools of something else, or none at all', async () => {
    const unlisted = swaps();
    poolsOf.mockResolvedValueOnce([...tokenOf('USDC').pools]);
    await unlisted.look(USDC, RAY);
    expect(unlisted.joins(USDC, RAY)).toBe(false);
    await unlisted.look(USDC, RAY, true);
    expect(unlisted.best(USDC, RAY, 10n ** 8n)).toBeNull();
  });
});

describe('a pool too small for a trade', () => {
  const RAY_WITH_BOTH = {
    ...tokenOf('RAY'),
    pools: [
      { venue: 'amm4' as const, address: QUIET },
      { venue: 'amm4' as const, address: rayUsdc.address },
    ],
  };
  const swaps = () =>
    raydiumMarket({
      rpc,
      pool,
      tokens: [tokenOf('USDC'), RAY_WITH_BOTH],
      poolsOf,
      middles: () => new Map(),
    });
  /** What a SOL buys in RAY through the two large pools. */
  const fair = async () => {
    const market = swaps();
    await market.look(zeroAddress, USDC);
    const dollars = market.best(zeroAddress, USDC, 10n ** 9n)!.out;
    await market.look(USDC, RAY);
    return market.best(USDC, RAY, dollars)!.out;
  };

  it('is measured by what the large ones pay, also where those cannot be used together', async () => {
    const market = swaps();
    const right = await fair();
    // As deep as the pool it was made from, and a fifth dearer than the way over USDC.
    const { data } = solUsdc.get(bytesToHex(solUsdc.account.data.slice(336, 368)))!;
    const sol = new DataView(data.buffer, data.byteOffset).getBigUint64(64, true);
    for (const [address, held] of quietPool(RAY, (((right * sol) / 10n ** 9n) * 8n) / 10n))
      chain.set(address, held);
    await market.look(zeroAddress, RAY);
    const trade = market.best(zeroAddress, RAY, 10n ** 9n)!;
    expect(trade.via).toEqual([]);
    const lost = 1 - Number(trade.out) / Number(trade.atRest);
    expect(lost).toBeGreaterThan(0.17);
    expect(lost).toBeLessThan(0.23);
  });

  it('is told apart from no pool at all', async () => {
    const market = swaps();
    await market.look(zeroAddress, RAY);
    expect(market.joins(zeroAddress, RAY)).toBe(false);
    for (const [address, held] of quietPool(RAY, 10n ** 12n)) chain.set(address, held);
    await market.look(zeroAddress, RAY, true);
    expect(market.joins(zeroAddress, RAY)).toBe(true);
    expect(market.joins(RAY, zeroAddress)).toBe(true);
    expect(market.joins(RAY, WIF)).toBe(false);
  });
});

describe('a sale of a one-time key', () => {
  const KEY = fromBase58('HfNzvJ1CZhKRGg1uWGp9sPJQeJdNoxU1CmYeUYr1dFMs');
  const own = (mint: SolanaAddress) => tokenAccountOf(KEY, mint, TOKEN_PROGRAM);
  const WSOL = fromBase58('So11111111111111111111111111111111111111112');

  it('is for the same price, out of its own accounts and signed by it', async () => {
    const swaps = market();
    await swaps.look(zeroAddress, USDC);
    const sale = swaps.sell(zeroAddress, USDC, 10n ** 9n, { key: KEY })!;
    expect(sale.out).toBe(swaps.best(zeroAddress, USDC, 10n ** 9n)!.out);
    expect(sale.middle).toBeUndefined();
    const { accounts } = sale.call;
    expect(accounts.filter((a) => a.signer).map((a) => a.address)).toEqual([KEY]);
    expect(accounts.map((a) => a.address)).toEqual(expect.arrayContaining([own(WSOL), own(USDC)]));
    expect(accounts.map((a) => a.address)).not.toContain(pool.scratchIn);
  });

  it('goes through a coin in between without an account of the relayer’s for it', async () => {
    const swaps = market();
    await swaps.look(zeroAddress, RAY);
    const sale = swaps.sell(zeroAddress, RAY, 10n ** 9n, { key: KEY })!;
    expect(sale.middle).toBe(USDC);
    expect(sale.call.accounts.map((a) => a.address)).toContain(own(USDC));
  });
});

describe('swaps with play money', () => {
  it('go through the exchange, at the price it always has', async () => {
    const program = fromBase58('HfNzvJ1CZhKRGg1uWGp9sPJQeJdNoxU1CmYeUYr1dFMs');
    const swaps = playMarket({ program, usdcPerSol: 60 }, pool, USDC);
    await swaps.look(zeroAddress, USDC);
    expect(swaps.best(zeroAddress, USDC, 10n ** 9n)).toMatchObject({ out: 60_000_000n, via: [] });
    expect(swaps.best(USDC, zeroAddress, 60_000_000n)!.out).toBe(10n ** 9n);
    expect(swaps.best(zeroAddress, USDC, 10n ** 9n)!.call.program).toBe(program);
    const key = QUIET;
    const sale = swaps.sell(zeroAddress, USDC, 10n ** 9n, { key })!;
    expect(sale.out).toBe(60_000_000n);
    expect(sale.call.accounts[0]).toMatchObject({ address: key, signer: true });
  });
});
