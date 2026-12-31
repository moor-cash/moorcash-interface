import { useState } from 'react';

import type { LocalPool } from '../private/localPool';
import type { ChainId } from './market';
import { isUserRejection } from './onchain';
import { useSession } from './session';

/**
 * The balance whose Moor address stands for the wallet. It has one on every network, so that is the one on screen, or
 * else any other that is open.
 */
export const walletPool = <P extends Pick<LocalPool, 'chain'>>(
  pools: readonly P[],
  chain: ChainId,
): P | null => pools.find((pool) => pool.chain === chain) ?? pools[0] ?? null;

/**
 * Whether a Moor address may be given out whole: once the wallet is known to rebuild its keys, as money paid to it
 * before that could be lost. In a wallet Moor cannot tell that about, `confirm` asks for the second signature.
 */
export function useWholeAddress(pool: Pick<LocalPool, 'keysChecked' | 'confirmKeys'> | null) {
  const { notify } = useSession();
  const [asking, setAsking] = useState(false);
  const confirm = async (): Promise<boolean> => {
    if (!pool || pool.keysChecked()) return true;
    setAsking(true);
    try {
      await pool.confirmKeys();
      return true;
    } catch (e) {
      notify(
        isUserRejection(e)
          ? 'You rejected the signature. Your Moor address was not copied.'
          : (e instanceof Error && e.message.split('\n')[0]) ||
              'Your Moor address could not be confirmed. Try again.',
      );
      return false;
    } finally {
      setAsking(false);
    }
  };
  return { whole: !pool || pool.keysChecked(), asking, confirm };
}
