import { useCallback, useEffect, useRef, useState } from 'react';
import { busyWith } from '../lib/busy';
import { shortAmount } from '../lib/market';
import { unanswered } from '../lib/keepAsking';
import { useSession } from '../lib/session';
import { errorWords, isShortOfFunds, isUserRejection } from '../lib/onchain';
import { haptic } from '../lib/haptics';
import { prefersReducedMotion } from '../lib/motion';
import { useSteps, type Step, type StepsState } from '../components/steps';

/** How long the green check stays on the button before it turns back into the form's action. */
const DONE_MS = 3000;
/** The least time each step shows with its spinner before the next appears, so fast steps can still be read. */
const STEP_MS = 650;
const REJECTED = 'Rejected in your wallet';
/** Progress notes left out of the list. */
const QUIET_STEPS = /^(waiting for the network|syncing your balance)/i;
/** The button's turn into its spinner (ActionButton's `enter`); the task's first heavy step waits it out. */
const MORPH_MS = 240;

export type RunPhase = 'idle' | 'running' | 'done';
/**
 * Does the work, reporting each step through `progress`; resolves with the one-line result for the toast. `last` takes
 * the place of Done under the steps, where something still goes on.
 */
export type RunTask = (
  progress: (note: string) => void,
) => Promise<string | { text: string; last: string }>;
export type RunOptions = {
  /** The wallet is asked to sign before anything else, so the list opens on "Confirm in your wallet". */
  fromWallet?: boolean;
  /** Runs once it went through; the place to clear the form. */
  onDone?: () => void;
  /** Runs once it failed, unless the wallet said no; the place to ask for a new price. */
  onFail?: () => void;
  /** The line under the button when it fails, in place of the general wallet and node wording. */
  errorText?: (e: unknown) => string;
};
export type InlineRun = {
  phase: RunPhase;
  /** The rows for the list under the button; they stay after the run ends, until `reset` or the next run. */
  steps: Step[];
  /** How the last run ended, for the list's marks: a failed run keeps a cross on the step it stopped at. */
  outcome: StepsState;
  /** The result line once done; the toast shows it and the done button carries it as its name. */
  result: string;
  /** One short line for under the button; empty when there is nothing wrong. */
  error: string;
  start: (task: RunTask, options?: RunOptions) => void;
  setError: (message: string) => void;
  /** Turns a done button back into the form's action at once and clears the list; call it when the form changes. */
  reset: () => void;
};

/**
 * Resolves once the busy button has painted and finished turning into its spinner, so the work that follows cannot
 * stall that motion halfway; at once where there is no frame to wait for.
 */
function afterMorph() {
  return new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame !== 'function' || document.hidden) {
      resolve();
      return;
    }
    const hold = prefersReducedMotion() ? 0 : MORPH_MS;
    requestAnimationFrame(() => window.setTimeout(resolve, hold));
  });
}

/** An amount for a result line, the same figure the form showed and the balance will. */
export const resultAmount = shortAmount;

/** Empties a field once what it said went through. What was typed meanwhile is for the next action and stays. */
export const clearSent = (sent: string) => (now: string) => (now === sent ? '' : now);

/** Wallet and node errors carry raw hex and library versions; the line under the button says only what to do. */
export function runErrorText(e: unknown) {
  if (isUserRejection(e)) return REJECTED;
  const text = errorWords(e);
  if (isShortOfFunds(e))
    return 'Your wallet does not have enough for this plus network gas. Nothing was sent.';
  if (/custom error|0x[0-9a-f]{64}/i.test(text))
    return 'The network refused this transaction. Nothing was sent.';
  // The app's own reads wait for an answer and its own errors have no short message, so this is the wallet's, whose
  // node may still have passed the transaction on. Wallets use an internal error for almost anything, so not that one.
  if (
    (e as { shortMessage?: string } | null)?.shortMessage &&
    unanswered(e) &&
    !/internal error/i.test(text)
  )
    return 'Can’t reach the network right now. If your wallet lists no new transaction, try again.';
  return text ? text.split('\n')[0]! : 'Something went wrong. Nothing was sent.';
}

/**
 * Runs a trade right in its card: a spinner on the main button and the steps listed under it, a green check there
 * for a few seconds, the result in a toast, and any failure as one line under the button. Pass it to ActionButton as
 * `run`; the button draws the list and the error itself.
 */
export function useInlineRun(): InlineRun {
  const { notify } = useSession();
  const [phase, setPhase] = useState<RunPhase>('idle');
  const { steps, note: addNote, end: endStep, clear: clearSteps } = useSteps();
  // Notes queue here and reach the list one per STEP_MS while the run is on its way; once it went through, the rest
  // follow at once, since nobody should wait for a list.
  const queue = useRef<string[]>([]);
  const lastShown = useRef(0);
  const pump = useRef<number | undefined>(undefined);
  const flush = useCallback(() => {
    pump.current = undefined;
    const next = queue.current.shift();
    if (next === undefined) return;
    addNote(next);
    lastShown.current = Date.now();
    pump.current = window.setTimeout(flush, STEP_MS);
  }, [addNote]);
  const note = useCallback(
    (text: string) => {
      // Waiting on the chain and re-reading the balance happen in every action; the list skips them and ends on Done.
      if (QUIET_STEPS.test(text)) return;
      queue.current.push(text);
      if (pump.current === undefined) {
        const wait = Math.max(0, lastShown.current + STEP_MS - Date.now());
        pump.current = window.setTimeout(flush, wait);
      }
    },
    [flush],
  );
  const showRest = useCallback(() => {
    window.clearTimeout(pump.current);
    pump.current = undefined;
    queue.current.splice(0).forEach(addNote);
  }, [addNote]);
  const clear = useCallback(() => {
    window.clearTimeout(pump.current);
    pump.current = undefined;
    queue.current = [];
    lastShown.current = 0;
    clearSteps();
  }, [clearSteps]);
  // A form can go while its transaction is still on the way (a closed dialog, another tab). The list goes with it.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      window.clearTimeout(pump.current);
      pump.current = undefined;
      queue.current = [];
    };
  }, []);
  const [outcome, setOutcome] = useState<StepsState>('running');
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const running = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // When a run finishes, the form clears its own fields, which calls reset; that must not wipe the ticked list the
  // user is still reading, so resets in the first moment after a finish leave the list alone.
  const finishedAt = useRef(0);
  const reset = useCallback(() => {
    if (running.current) return;
    setError('');
    if (Date.now() - finishedAt.current < 1500) return;
    window.clearTimeout(timer.current);
    setPhase('idle');
    clear();
  }, [clear]);

  const start = useCallback(
    (
      task: RunTask,
      { fromWallet = false, onDone, onFail, errorText = runErrorText }: RunOptions = {},
    ) => {
      if (running.current) return;
      running.current = true;
      window.clearTimeout(timer.current);
      setError('');
      clear();
      if (fromWallet) note('Confirm in your wallet');
      setOutcome('running');
      setPhase('running');
      // The task builds the transaction before its first await, which holds the main thread for about 50 ms.
      // Starting it once the button has become a spinner keeps that turn smooth instead of freezing on the press.
      const whole = afterMorph()
        .then(() => task(note))
        .then((result) => {
          const { text, last } =
            typeof result === 'string' ? { text: result, last: 'Done' } : result;
          showRest();
          addNote(last);
          finishedAt.current = Date.now();
          setResult(text);
          setOutcome('done');
          setPhase('done');
          haptic('success');
          notify(text);
          onDone?.();
          timer.current = window.setTimeout(() => setPhase('idle'), DONE_MS);
        })
        .catch((e: unknown) => {
          setOutcome('failed');
          setPhase('idle');
          // Saying no in the wallet is a choice, not a failure: its step says so, with no line above it and no buzz.
          if (isUserRejection(e)) {
            showRest();
            endStep(REJECTED);
            return;
          }
          setError(errorText(e));
          onFail?.();
          haptic('error');
          // With the form gone there is no line under a button to say it on.
          if (gone.current) notify(errorText(e), 'error');
        })
        .finally(() => {
          running.current = false;
        });
      void busyWith(whole);
    },
    [notify, note, addNote, endStep, clear, showRest],
  );

  return { phase, steps, outcome, result, error, start, setError, reset };
}
