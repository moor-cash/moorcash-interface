import { useCallback, useRef, useState } from 'react';

import { waitingEntryId } from '../lib/activityFacts';
import { useSession } from '../lib/session';
import type { LocalPool } from '../private/localPool';
import type { OpenOrder } from '../private/solanaOrders';
import { usePoolRead } from './usePoolRead';

/** How often an order on its way is asked about. */
const POLL_MS = 15_000;

type Found = { pool: LocalPool; list: OpenOrder[] };

const read = (pool: LocalPool) => pool.toSolana?.open() ?? Promise.resolve([]);

/** This account's swaps to Solana whose money has not arrived; `refresh` asks again. */
export function useOpenOrders() {
  const { localPool, annotate } = useSession();
  const [found, setFound] = useState<Found | null>(null);
  const mine = found && found.pool === localPool ? found.list : [];
  const waits = mine.some((o) => o.state !== 'waiting');

  const last = useRef<Found | null>(null);
  const take = useCallback(
    (pool: LocalPool, list: OpenOrder[]) => {
      const left = last.current?.pool === pool ? last.current.list : [];
      last.current = { pool, list };
      setFound(last.current);
      for (const { id } of left)
        if (!list.some((o) => o.id === id))
          annotate(pool.chain, waitingEntryId(id), {
            status: pool.toSolana?.endOf(id) === 'back' ? 'Failed' : 'Completed',
          });
    },
    [annotate],
  );
  const refresh = usePoolRead(read, take, waits ? POLL_MS : 0);
  return { list: mine, refresh };
}
