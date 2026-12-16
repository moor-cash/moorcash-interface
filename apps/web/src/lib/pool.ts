import { poolLive, type ChainId } from './market';
import { useSession } from './session';

/** Whether the current chain (or the one given) has a Moor pool, so its primary buttons can act. */
export function usePoolLive(chain?: ChainId) {
  const session = useSession();
  return poolLive(chain ?? session.chain);
}
