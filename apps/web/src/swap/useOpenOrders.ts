import { useCallback, useEffect, useRef, useState } from 'react';

import { waitingEntryId } from '../lib/activityFacts';
import { useSession } from '../lib/session';
import type { LocalPool } from '../private/localPool';
import type { OpenOrder } from '../private/solanaOrders';

/** How often an order on its way is asked about. */
const POLL_MS = 15_000;

type Found = { pool: LocalPool; list: OpenOrder[] };

/** Null when the read fails: the orders are in the chain's own history, so the next look finds them. */
const read = async (pool: LocalPool): Promise<Found | null> => {
  const list = await pool.toSolana?.open().catch(() => null);
  return list ? { pool, list } : null;
};

/** This account's swaps to Solana whose money has not arrived; `refresh` asks again. */
export function useOpenOrders() {
  const { localPool, privateByChain, annotate } = useSession();
  // New after every scan, which can find a swap this browser never saved.
  const scanned = localPool && privateByChain[localPool.chain];
  const [found, setFound] = useState<Found | null>(null);
  const mine = found && found.pool === localPool ? found.list : [];
  const waits = mine.some((o) => o.state !== 'waiting');

  const last = useRef<Found | null>(null);
  const take = useCallback(
    (next: Found) => {
      const left = last.current?.pool === next.pool ? last.current.list : [];
      last.current = next;
      setFound(next);
      for (const { id } of left)
        if (!next.list.some((o) => o.id === id))
          annotate(next.pool.chain, waitingEntryId(id), {
            status: next.pool.toSolana?.endOf(id) === 'back' ? 'Failed' : 'Completed',
          });
    },
    [annotate],
  );
  useEffect(() => {
    if (!localPool?.toSolana) return;
    let live = true;
    const look = () =>
      void read(localPool).then((next) => {
        if (next && live) take(next);
      });
    look();
    const timer = waits ? window.setInterval(look, POLL_MS) : 0;
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [localPool, scanned, waits, take]);
  const refresh = useCallback(async () => {
    const next = localPool && (await read(localPool));
    if (next) take(next);
  }, [localPool, take]);
  return { list: mine, refresh };
}
