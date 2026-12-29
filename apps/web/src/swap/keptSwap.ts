import { holdWhile } from '../lib/busy';
import type { Symbol } from '../lib/market';

type Kept = { chain: string; from: Symbol; to: Symbol; toPicked: boolean; amount: string };

/** The pair and amount on screen, kept while another tab is open so coming back finds the swap as it was left. */
let kept: Kept | null = null;
holdWhile(() => !!kept?.amount);

export const keptSwap = (chain: string) => (kept?.chain === chain ? kept : null);
export const keepSwap = (next: Kept) => {
  kept = next;
};
