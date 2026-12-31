import { WRAPPED_SOL } from '../address';
import type { SolanaAddress } from '../address';
import type { TradedPool } from './best';

type Priced = Pick<TradedPool, 'mints' | 'quote' | 'withheld'>;

const THOUSAND_DOLLARS = 1_000_000_000n;
/** What has to be left of it after going in and out again, in hundredths of a percent: 95% of 95%. */
const LEFT = 9_025n;

/**
 * Whether a coin can be bought and sold for a thousand dollars without losing more than 5% each time, the fees of its pools
 * included. Only pools with SOL or USDC count, and those of these two say what a SOL is worth. A coin that keeps a part of
 * every transfer cannot be swapped at all.
 */
export function isDeepEnough(
  pools: readonly Priced[],
  { mint, usdc }: { mint: SolanaAddress; usdc: SolanaAddress },
): boolean {
  const most = (from: SolanaAddress, to: SolanaAddress, amount: bigint) =>
    pools
      .filter(({ mints, withheld }) => {
        return mints.includes(from) && mints.includes(to) && !withheld?.includes(mint);
      })
      .reduce((best, pool) => {
        const out = amount > 0n ? (pool.quote(from, amount)?.out ?? 0n) : 0n;
        return out > best ? out : best;
      }, 0n);
  return [
    { base: usdc, amount: THOUSAND_DOLLARS },
    { base: WRAPPED_SOL, amount: most(usdc, WRAPPED_SOL, THOUSAND_DOLLARS) },
  ].some(({ base, amount }) => {
    const back = most(mint, base, most(base, mint, amount));
    return amount > 0n && back * 10_000n >= amount * LEFT;
  });
}
