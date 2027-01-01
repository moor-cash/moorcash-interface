import type { CrossingSide, Held } from '@moor/shielded';
import type { BridgeEnds } from '@moor/shielded/bridges';
import type { Hex } from 'viem';

/** A signed step that the relayer sends by itself once its money is there. `amount` is what reaches the balance. */
export interface KeptStep extends Held {
  ran: () => Promise<boolean>;
}

/** Money on its way to an account: one of the amounts, the most first. */
export interface Coming {
  token: Hex;
  amounts: readonly bigint[];
  /** A little more than the amount may come. */
  mayBeMore?: boolean;
}

/** Where the money of a swap can end, and who sent it to the bridge: the relayer, its chain, and its name for it. */
export type Handed = BridgeEnds & { by: { chain: number; relayer: string; job: string } };

/** Signs the steps for what comes to one account and leaves them with the relayer. Every round is for a higher fee. */
export type LeaveSteps = (round: number) => Promise<KeptStep[]>;

/** What was signed for money on its way can run as long as anything may still come or come back. */
export const WAITS_SECONDS = 7n * 24n * 3_600n;
/** The fee of now, and two above it in case the network gets dearer before the money comes. */
const ROUNDS = 3;
/** The page may be closed once the relayer has the steps of the rounds up to this one. Gas often rises a little. */
const ENOUGH = 1;
const SIDES: readonly CrossingSide[] = ['arrival', 'departure'];

/**
 * The last steps of a swap to another chain (ADR-0072 C10), left with the relayer while the money is under way. Once
 * enough of them are there the swap ends whether or not this page stays open.
 */
export function lastSteps(
  leave: Partial<Record<CrossingSide, LeaveSteps>>,
  onKept: () => void,
): {
  /** Whether the relayer has a step for the money there, or is about to get one. */
  has: (side: CrossingSide) => 'kept' | 'soon' | null;
  ran: (side: CrossingSide) => Promise<Held[]>;
  stop: () => void;
} {
  const kept: Record<CrossingSide, KeptStep[]> = { arrival: [], departure: [] };
  const sides = SIDES.filter((side) => leave[side]);
  const soon = new Set(sides);
  let isOver = false;

  const run = async () => {
    for (let round = 0; round < ROUNDS; round++) {
      for (const side of sides) {
        if (isOver) return;
        kept[side].push(...(await leave[side]!(round)));
        soon.delete(side);
      }
      if (round === ENOUGH && sides.length > 0) onKept();
    }
  };
  // Without the relayer the page does what is left itself, or the next one that is opened.
  void run()
    .catch(() => undefined)
    .finally(() => soon.clear());

  return {
    has: (side) => (soon.has(side) ? 'soon' : kept[side].length > 0 ? 'kept' : null),
    ran: async (side) => {
      const answers = await Promise.all(
        kept[side].map(async (step) => ((await step.ran().catch(() => false)) ? [step] : [])),
      );
      return answers.flat().map(({ token, amount }) => ({ token, amount }));
    },
    stop: () => void (isOver = true),
  };
}
