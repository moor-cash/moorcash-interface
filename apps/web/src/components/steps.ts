import { useCallback, useState } from 'react';

/** One row of an action's progress. `detail` is the sub-step of a grouped row ("Combining notes (2 of 8)": "Proving"). */
export type Step = { label: string; detail: string };
/** Where the action as a whole stands; every row but the last is always done. */
export type StepsState = 'running' | 'done' | 'failed';

const clean = (text: string) => text.trim().replace(/(…|\.\.\.|\.)$/, '');

/**
 * Adds one progress note to the rows. "Combining notes (2 of 8): Proving" groups under its prefix, so a run of notes
 * with the same prefix updates one row's detail instead of adding rows; a note equal to the last row is dropped.
 */
export function addStep(steps: readonly Step[], note: string): Step[] {
  const colon = note.indexOf(': ');
  const next: Step =
    colon > 0 && colon < 48
      ? { label: clean(note.slice(0, colon)), detail: clean(note.slice(colon + 2)) }
      : { label: clean(note), detail: '' };
  if (!next.label) return [...steps];
  const last = steps[steps.length - 1];
  if (last?.label === next.label) {
    return last.detail === next.detail ? [...steps] : [...steps.slice(0, -1), next];
  }
  return [...steps, next];
}

/** All the rows a list of progress notes makes, in order. */
export const stepsFromNotes = (notes: readonly string[]) => notes.reduce<Step[]>(addStep, []);

/**
 * The rows for one action: pass `note` as the task's progress callback, and `clear` before the next run. The rows stay
 * after the action ends, so the list can keep its ticks until the form resets.
 */
export function useSteps() {
  const [steps, setSteps] = useState<Step[]>([]);
  const note = useCallback((text: string) => setSteps((s) => addStep(s, text)), []);
  const clear = useCallback(() => setSteps([]), []);
  return { steps, note, clear };
}
