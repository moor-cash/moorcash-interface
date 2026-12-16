import { useState } from 'react';

import type { ChainId } from './market';
import { useSession } from './session';

/**
 * Calls `reset` in the render where the network changes, so a trade form can start fresh on the new network while
 * staying mounted: the card keeps its place and only its figures crossfade, instead of the whole form remounting.
 */
export function useChainReset(reset: (chain: ChainId) => void) {
  const { chain } = useSession();
  const [seen, setSeen] = useState(chain);
  if (seen !== chain) {
    setSeen(chain);
    reset(chain);
  }
}
