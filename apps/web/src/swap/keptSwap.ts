import { holdWhile } from '../lib/busy';
import type { BridgeToken } from '../lib/bridge';
import type { Symbol } from '../lib/market';
import type { TokenThere } from '../components/TokenSelect';

type Kept = {
  chain: string;
  from: Symbol;
  to: Symbol;
  toPicked: boolean;
  amount: string;
  /** The token on Solana being bought instead of `to`, when there is one. */
  onSolana?: BridgeToken;
  /** The same for one on another network. */
  across?: TokenThere;
};

/** The pair and amount on screen, kept while another tab is open so coming back finds the swap as it was left. */
let kept: Kept | null = null;
holdWhile(() => !!kept?.amount);

export const keptSwap = (chain: string) => (kept?.chain === chain ? kept : null);
export const keepSwap = (next: Kept) => {
  kept = next;
};
