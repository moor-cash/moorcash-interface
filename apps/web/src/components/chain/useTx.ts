import { useCallback, useEffect, useRef, useState } from 'react';

import { TxError, TxRejected, type TxStage } from '../../lib/walletTx';

export type TxPhase = 'idle' | TxStage | 'done';

/**
 * Runs one wallet transaction and tracks where it is. A refusal becomes an inline message; a rejection in the
 * wallet quietly returns to idle. `fallback` is the area's own words for a failure nothing else explains.
 */
export function useTx(fallback: string) {
  const [phase, setPhase] = useState<TxPhase>('idle');
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const run = useCallback(
    async <T>(work: (onStage: (s: TxStage) => void) => Promise<T>) => {
      setError('');
      setPhase('wallet');
      try {
        const out = await work((s) => alive.current && setPhase(s));
        if (alive.current) setPhase('done');
        return out;
      } catch (e) {
        if (!alive.current) return undefined;
        setPhase('idle');
        if (e instanceof TxRejected) return undefined;
        setError(e instanceof TxError ? e.message : fallback);
        return undefined;
      }
    },
    [fallback],
  );
  const reset = useCallback(() => {
    setPhase('idle');
    setError('');
  }, []);
  return { phase, error, run, reset, busy: phase === 'wallet' || phase === 'sending' };
}
