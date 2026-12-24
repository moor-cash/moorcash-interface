import { interestOf, type VaultFacts } from '../lib/earn';
import type { EarnVault } from '../lib/earnVaults';
import { usdOf, type Symbol } from '../lib/market';
import type { Move } from '../lib/portfolioHistory';

/** What the private balance has in one vault. */
export type EarnHolding = {
  vault: EarnVault;
  shares: number;
  /** Null until the private history is read. */
  moves: readonly Move[] | null;
  /** The private balance is not open, so what is deposited is not known. */
  locked: boolean;
};

/** What a deposit is worth and has earned; null while that is not known. */
export type Standing = { worth: number | null; interest: number | null };

/** One holding, in the vault's asset. */
export function standing(
  { vault, shares, moves }: EarnHolding,
  facts: VaultFacts | null,
): Standing {
  // Nothing ever lent is nothing earned; anything else waits for the past share prices.
  const never = shares === 0 && !!moves && !moves.some((m) => m.symbol === vault.symbol);
  return {
    worth: shares === 0 ? 0 : facts && shares * facts.now.price,
    interest: never ? 0 : facts && moves && interestOf(vault, moves, facts),
  };
}

const inUsd = (amount: number | null, asset: Symbol) => (amount ? usdOf(amount, asset) : amount);

const sum = (parts: (number | null)[]) =>
  parts.reduce<number | null>((all, n) => (all === null || n === null ? null : all + n), 0);

/** Several holdings together, in dollars. */
export function together(
  holdings: readonly EarnHolding[],
  facts: ReadonlyMap<string, VaultFacts>,
): Standing {
  const each = holdings.map((h) => {
    const { worth, interest } = standing(h, facts.get(h.vault.symbol) ?? null);
    return { worth: inUsd(worth, h.vault.asset), interest: inUsd(interest, h.vault.asset) };
  });
  return { worth: sum(each.map((x) => x.worth)), interest: sum(each.map((x) => x.interest)) };
}
