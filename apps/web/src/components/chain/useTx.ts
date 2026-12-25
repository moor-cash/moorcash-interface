import { useCallback, useEffect, useRef, useState } from 'react';

import { busyWith } from '../../lib/busy';
import { TxError, TxRejected, type TxStage } from '../../lib/walletTx';
import { useSteps, type Step, type StepsState } from '../steps';

export type TxPhase = 'idle' | TxStage | 'done';

/** Long enough for a button's check to draw in and be seen before the form moves on to its next state. */
export const CHECK_HOLD_MS = 700;

/** The row each stage adds to the list under the button. An approval or an example run names them its own way. */
export type StageLabels = Record<TxStage, string>;

export const TX_STAGES: StageLabels = {
  wallet: 'Confirm in your wallet',
  sending: 'Waiting for the network',
};

/** The example pages walk the same steps without a wallet, and say so on each row. */
export const DEMO_STAGES: StageLabels = {
  wallet: 'Wallet step, skipped',
  sending: 'Send step, nothing sent',
};

/** An allowance on the example pages. */
export const DEMO_APPROVAL_STAGES: StageLabels = {
  wallet: 'Approval step, skipped',
  sending: 'Approval, nothing sent',
};

/** The rows of an allowance, which comes before the action itself. */
export const approvalStages = (symbol: string): StageLabels => ({
  wallet: `Approve ${symbol} in your wallet`,
  sending: 'Waiting for the approval',
});

/**
 * Runs one wallet transaction and tracks where it is, with one row per stage for the list under the button. A refusal
 * becomes an inline message and a cross on its row; a rejection in the wallet quietly returns to idle and clears the
 * rows. `fallback` is the area's own words for a failure nothing else explains.
 */
export function useTx(fallback: string) {
  const [phase, setPhase] = useState<TxPhase>('idle');
  const [error, setError] = useState('');
  const [outcome, setOutcome] = useState<StepsState>('running');
  const { steps, note, clear } = useSteps();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const run = useCallback(
    async <T>(
      work: (onStage: (s: TxStage) => void) => Promise<T>,
      labels: StageLabels = TX_STAGES,
    ) => {
      setError('');
      clear();
      setOutcome('running');
      setPhase('wallet');
      note(labels.wallet);
      try {
        const out = await busyWith(
          work((s) => {
            if (!alive.current) return;
            setPhase(s);
            note(labels[s]);
          }),
        );
        if (alive.current) {
          setOutcome('done');
          setPhase('done');
        }
        return out;
      } catch (e) {
        if (!alive.current) return undefined;
        setPhase('idle');
        if (e instanceof TxRejected) {
          clear();
          return undefined;
        }
        setOutcome('failed');
        setError(e instanceof TxError ? e.message : fallback);
        return undefined;
      }
    },
    [fallback, note, clear],
  );
  const reset = useCallback(() => {
    setPhase('idle');
    setError('');
    clear();
  }, [clear]);
  return {
    phase,
    error,
    steps,
    outcome,
    run,
    reset,
    busy: phase === 'wallet' || phase === 'sending',
  };
}

export type Tx = ReturnType<typeof useTx>;

/**
 * One list for an allowance and the action after it: the approval's ticked rows stay above the action's. The list as
 * a whole follows whichever of the two ran last.
 */
export function txSteps(...txs: Tx[]): { steps: Step[]; state: StepsState } {
  const ran = txs.filter((t) => t.steps.length > 0);
  const last = ran[ran.length - 1];
  return {
    steps: ran.flatMap((t) => t.steps),
    state: !last || last.busy ? 'running' : last.outcome,
  };
}
