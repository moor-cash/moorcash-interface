import type { Symbol } from '../lib/market';

/**
 * A relayer is paid from one private note of the native coin that the payment itself does not spend. This is thrown
 * when no note is left for it, although the balance as a whole covers the fee.
 */
export class FeeNoteShort extends Error {
  override name = 'FeeNoteShort';
  /** True when a smaller amount would leave a note free for the fee; otherwise only another deposit helps. */
  readonly lessHelps: boolean;
  /** The coin relayers are paid in there. */
  readonly native: Symbol;

  constructor(lessHelps: boolean, native: Symbol, options?: ErrorOptions) {
    super(
      lessHelps
        ? `This amount uses up every ${native} deposit that could pay the relayer fee. Use a little less, or deposit more ${native}.`
        : `This token can’t pay the relayer fee, so private ${native} has to, and you have none to spare. A small deposit is enough.`,
      options,
    );
    this.lessHelps = lessHelps;
    this.native = native;
  }
}

/**
 * Whether a smaller amount frees a note for `fee`, given the values of the account's native notes. A payment takes the
 * largest note first, so the second largest is the best that can be left over.
 */
export function smallerAmountHelps(nativeNotes: readonly bigint[], fee: bigint): boolean {
  const largestFirst = [...nativeNotes].sort((a, b) => (a === b ? 0 : a > b ? -1 : 1));
  return (largestFirst[1] ?? 0n) >= fee;
}

/** A button label that long would overflow on a phone; the reason then goes in the note under the button. */
const LABEL_MAX = 40;

export type PlanProblem = { label: string; note: string | null; deposit: boolean };

/** What the button says when a payment cannot be planned, what goes under it, and whether a press opens Deposit. */
export function planProblem(e: unknown, fallback: string): PlanProblem {
  if (e instanceof FeeNoteShort)
    return e.lessHelps
      ? { label: `Use a little less ${e.native}`, note: e.message, deposit: false }
      : { label: `Deposit a little more ${e.native}`, note: e.message, deposit: true };
  const message = e instanceof Error ? e.message : fallback;
  return message.length > LABEL_MAX
    ? { label: fallback, note: message, deposit: false }
    : { label: message, note: null, deposit: false };
}
