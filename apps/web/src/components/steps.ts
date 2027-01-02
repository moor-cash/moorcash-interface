import { useCallback, useState } from 'react';

import { isSilentLine } from '../lib/keepAsking';

/** One row of an action's progress. `detail` is the sub-step of a grouped row ("Combining your balance (2 of 8)": "Proving"). */
export type Step = {
  label: string;
  detail: string;
  /** A real count from the note, "Combining your balance (2 of 8)": shown as 2/8 and run up to 8/8 when the row is done. */
  count?: { at: number; of: number };
};
/** Where the action as a whole stands; every row but the last is always done. */
export type StepsState = 'running' | 'done' | 'failed';

const clean = (text: string) => text.trim().replace(/(…|\.\.\.|\.)$/, '');

/**
 * Adds one progress note to the rows. "Combining your balance (2 of 8): Proving" groups under its prefix, so a run of notes
 * with the same prefix updates one row's detail instead of adding rows; a note equal to the last row is dropped. That a
 * network is out of reach is no step, so what comes next takes its place.
 */
export function addStep(steps: readonly Step[], note: string): Step[] {
  const colon = note.indexOf(': ');
  const next: Step =
    colon > 0 && colon < 48
      ? { label: clean(note.slice(0, colon)), detail: clean(note.slice(colon + 2)) }
      : { label: clean(note), detail: '' };
  if (!next.label) return [...steps];
  // "Label (2 of 8)" becomes one row "Label" with a count, so the row counts up instead of adding a row per item.
  const counted = /^(.*?)\s*\((\d+) of (\d+)\)$/.exec(next.label);
  if (counted) {
    const [at, of] = [Number(counted[2]), Number(counted[3])];
    next.label = counted[1]!;
    // One of one is no progress to follow.
    if (of > 1) next.count = { at, of };
  }
  const waited = isSilentLine(steps.at(-1)?.label ?? '');
  const rows = waited ? steps.slice(0, -1) : [...steps];
  const last = rows.at(-1);
  if (last?.label === next.label) {
    const same = last.detail === next.detail && last.count?.at === next.count?.at;
    return same ? rows : [...rows.slice(0, -1), next];
  }
  return [...rows, next];
}

/** All the rows a list of progress notes makes, in order. */
export const stepsFromNotes = (notes: readonly string[]) => notes.reduce<Step[]>(addStep, []);

/**
 * The rows for one action: pass `note` as the task's progress callback, and `clear` before the next run. `end` has the
 * last row say how that step ended. The rows stay after the action ends, so the list can keep its ticks until the form
 * resets.
 */
export function useSteps() {
  const [steps, setSteps] = useState<Step[]>([]);
  const note = useCallback((text: string) => setSteps((s) => addStep(s, text)), []);
  const end = useCallback((text: string) => setSteps((s) => addStep(s.slice(0, -1), text)), []);
  const clear = useCallback(() => setSteps([]), []);
  return { steps, note, end, clear };
}
