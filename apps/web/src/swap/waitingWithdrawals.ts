import { useCallback, useEffect, useState } from 'react';

import { useSession } from '../lib/session';
import type { LocalPool, WaitingWithdrawal } from '../private/localPool';

type Found = { pool: LocalPool; list: WaitingWithdrawal[] };

/** Null when the read fails: the terms are on chain, so the next look finds them. */
const read = (pool: LocalPool): Promise<Found | null> =>
  pool.waitingWithdrawals().then(
    (list) => ({ pool, list }),
    () => null,
  );

/** The withdrawals a relayer left at their one-time address; `refresh` reads them again. */
export function useWaitingWithdrawals() {
  const { localPool, privateByChain } = useSession();
  // New after every scan, which can find a withdrawal this browser never saved.
  const scanned = localPool && privateByChain[localPool.chain];
  const [found, setFound] = useState<Found | null>(null);
  useEffect(() => {
    if (!localPool) return;
    let stale = false;
    void read(localPool).then((next) => {
      if (next && !stale) setFound(next);
    });
    return () => {
      stale = true;
    };
  }, [localPool, scanned]);
  const refresh = useCallback(async () => {
    const next = localPool && (await read(localPool));
    if (next) setFound(next);
  }, [localPool]);
  return { list: found && found.pool === localPool ? found.list : [], refresh };
}
