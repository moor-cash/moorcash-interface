import type { ChainId, Symbol } from '../lib/market';

/**
 * A token picked on another network. The trade form resets its tokens when the network changes, so the pick waits
 * here and the matching picker applies it before the new network's card is painted.
 */
let carried: { chain: ChainId; label: string; symbol: Symbol } | null = null;

export function carry(pick: typeof carried) {
  carried = pick;
}

/**
 * The pick waiting for this picker on the new network. A form can start from it while it resets, which saves the
 * second render the picker's own layout effect would otherwise cost; that effect still clears it.
 */
export function carriedPick(chain: ChainId, label: string): Symbol | null {
  return carried?.chain === chain && carried.label === label ? carried.symbol : null;
}
