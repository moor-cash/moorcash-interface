import { useCallback, useState } from 'react';

import { useSession } from '../lib/session';
import type { LocalPool, WaitingWithdrawal } from '../private/localPool';
import { usePoolRead } from './usePoolRead';

const read = (pool: LocalPool) => pool.waitingWithdrawals();

/** The withdrawals a relayer left at their one-time address; `refresh` reads them again. */
export function useWaitingWithdrawals() {
  const { localPool } = useSession();
  const [found, setFound] = useState<{ pool: LocalPool; list: WaitingWithdrawal[] } | null>(null);
  const take = useCallback(
    (pool: LocalPool, list: WaitingWithdrawal[]) => setFound({ pool, list }),
    [],
  );
  const refresh = usePoolRead(read, take);
  return { list: found && found.pool === localPool ? found.list : [], refresh };
}
