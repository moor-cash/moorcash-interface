import { readFileSync } from 'node:fs';

import { base64 } from '@scure/base';
import { describe, expect, it } from 'vitest';

import { TOKEN_PROGRAM, WRAPPED_SOL, fromBase58, toBase58 } from '../src/solana/address';
import type { SolanaAddress } from '../src/solana/address';
import { nameAddress, readTokenName } from '../src/solana/tokenName';
import { isDeepEnough } from '../src/solana/venues/depth';
import type { TradedPool } from '../src/solana/venues/best';
import { moments } from './fixtures/raydium/moments';

interface Coin {
  mint: string;
  accounts: Record<string, { owner: string; data: string }>;
}

type Priced = Pick<TradedPool, 'mints' | 'quote' | 'withheld'>;

/** Two coins of the mainnet: one of the older token program and one of the newer, which carries its own name. */
const coins = JSON.parse(
  readFileSync(new URL('./fixtures/solana-coins.json', import.meta.url), 'utf8'),
) as Record<'bonk' | 'pump', Coin>;

const accountOf = ({ accounts }: Coin, address: SolanaAddress) => {
  const account = accounts[toBase58(address)];
  return account ? { owner: fromBase58(account.owner), data: base64.decode(account.data) } : null;
};

describe('what a coin calls itself', () => {
  const read = (coin: Coin) => {
    const mint = fromBase58(coin.mint);
    return readTokenName(mint, accountOf(coin, mint)!, accountOf(coin, nameAddress(mint)));
  };

  it('is in an account beside its mint, or in the mint itself for the newer program', () => {
    expect(read(coins.bonk)).toEqual({ symbol: 'Bonk', name: 'Bonk' });
    expect(read(coins.pump)).toEqual({ symbol: 'PUMP', name: 'Pump' });
  });

  it('is nothing where there is none, or none that belongs to this coin', () => {
    const mint = fromBase58(coins.bonk.mint);
    const [account, beside] = [mint, nameAddress(mint)].map((a) => accountOf(coins.bonk, a)!);
    expect(readTokenName(mint, account!, null)).toBeNull();
    expect(readTokenName(WRAPPED_SOL, account!, beside!)).toBeNull();
    expect(readTokenName(mint, account!, { ...beside!, owner: TOKEN_PROGRAM })).toBeNull();
    const cut = { ...beside!, data: beside!.data.slice(0, 90) };
    expect(readTokenName(mint, account!, cut)).toBeNull();
    const long = beside!.data.slice();
    long.set([255, 255, 255, 255], 65);
    expect(readTokenName(mint, account!, { ...beside!, data: long })).toBeNull();
  });
});

describe('whether a coin has enough of a market', () => {
  const USDC = fromBase58('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  const RAY = fromBase58('4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R');
  const start = moments[0]!;
  const real = (...names: string[]) => names.map((name) => start.pool(name));

  const COIN = `0x${'c0'.repeat(32)}` as const;
  /** A pool that keeps the product of what it holds and takes `fee` hundredths of a percent. */
  const pool = (held: readonly [SolanaAddress, bigint][], fee = 25n): Priced => ({
    mints: [held[0]![0], held[1]![0]],
    quote(mintIn, amountIn) {
      const [own, other] = mintIn === held[0]![0] ? held : [held[1]!, held[0]!];
      const net = (amountIn * (10_000n - fee)) / 10_000n;
      const out = (other![1] * net) / (own![1] + net);
      return out > 0n ? { out, units: 1 } : null;
    },
  });
  /** 60 dollars for one SOL, in a pool nobody moves. */
  const SOL_USDC = pool([
    [WRAPPED_SOL, 10n ** 15n],
    [USDC, 60n * 10n ** 12n],
  ]);
  const inSol = (dollars: bigint, fee?: bigint) =>
    pool(
      [
        [WRAPPED_SOL, (dollars * 10n ** 9n) / 60n],
        [COIN, 10n ** 15n],
      ],
      fee,
    );
  const inUsdc = (dollars: bigint) =>
    pool([
      [COIN, 10n ** 15n],
      [USDC, dollars * 10n ** 6n],
    ]);
  const deep = (...pools: Priced[]) => isDeepEnough(pools, { mint: COIN, usdc: USDC });

  it('is a yes for one of the mainnet, whether its pools are with SOL or with USDC', () => {
    const coin = { mint: RAY, usdc: USDC };
    expect(isDeepEnough(real('solUsdcClmm', 'raySolClmm'), coin)).toBe(true);
    expect(isDeepEnough(real('solUsdcClmm', 'rayUsdcAmm4'), coin)).toBe(true);
    expect(isDeepEnough(real('solUsdcClmm', 'msolSolClmm'), coin)).toBe(false);
  });

  it('asks that a thousand dollars lose no more than five percent on the way in and out', () => {
    // A thousand dollars move a pool with 22,000 on each side by 4.4%, and one with 18,000 by 5.3%.
    expect(deep(SOL_USDC, inSol(22_000n))).toBe(true);
    expect(deep(SOL_USDC, inSol(18_000n))).toBe(false);
    expect(deep(SOL_USDC, inUsdc(22_000n))).toBe(true);
    expect(deep(SOL_USDC, inUsdc(18_000n))).toBe(false);
    expect(deep(SOL_USDC, inSol(18_000n), inUsdc(22_000n))).toBe(true);
  });

  it('counts what the pool takes as its fee', () => {
    expect(deep(SOL_USDC, inSol(1_000_000n, 400n))).toBe(true);
    expect(deep(SOL_USDC, inSol(1_000_000n, 600n))).toBe(false);
  });

  it('is a no for a coin that keeps a part of every transfer', () => {
    const taxed = { ...inSol(1_000_000n), withheld: [COIN] };
    expect(deep(SOL_USDC, taxed)).toBe(false);
    expect(deep(SOL_USDC, { ...inSol(1_000_000n), withheld: [] })).toBe(true);
  });

  it('is a no where nothing trades it, and where nobody says what SOL is worth', () => {
    expect(deep(SOL_USDC)).toBe(false);
    expect(deep()).toBe(false);
    expect(deep(inSol(1_000_000n))).toBe(false);
  });
});
