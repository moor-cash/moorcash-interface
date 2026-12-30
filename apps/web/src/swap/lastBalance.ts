import { shortAmount, usdOf } from '../lib/market';
import { useMask, useSession } from '../lib/session';
import { plainSymbol } from '../lib/tokens';

/** The largest holdings a line names; the rest are counted. */
const NAMED = 3;

/** What the private balance held when it was last read, in words. Null unless the new reading is still awaited. */
export function useLastBalance() {
  const { seenByChain, chain } = useSession();
  const mask = useMask();
  const held = Object.entries(seenByChain?.[chain] ?? {})
    .filter(([, amount]) => amount > 0)
    .sort(([a, x], [b, y]) => (usdOf(y, b) ?? 0) - (usdOf(x, a) ?? 0));
  if (!held.length) return null;
  const named = held
    .slice(0, NAMED)
    .map(([token, amount]) => `${shortAmount(amount)} ${plainSymbol(token)}`)
    .join(', ');
  const more = held.length > NAMED ? ` and ${held.length - NAMED} more` : '';
  return `Last private balance: ${mask(named + more)}`;
}
