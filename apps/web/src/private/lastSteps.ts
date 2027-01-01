import type { CrossingSide, Held } from '@moor/shielded';
import type { BridgeEnds } from '@moor/shielded/bridges';
import type { Hex } from 'viem';

import { FeesTooHighError } from './refusals';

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
/** Waits before a step is offered again; the last one repeats until the swap is over. */
const WAITS = [1_500, 3_000, 5_000, 10_000, 30_000];

/**
 * The last steps of a swap to another chain (ADR-0072 C10), left with the relayer while the money is under way. Once
 * enough of them are there the swap ends whether or not this page stays open. An answer that a node or the relayer misses
 * is asked for again: without it the swap would need this page to the end.
 */
export function lastSteps(
  find: () => Promise<Partial<Record<CrossingSide, LeaveSteps>>>,
  {
    onKept,
    isOver,
    waits = WAITS,
  }: { onKept: () => void; isOver: () => boolean; waits?: readonly number[] },
): {
  /** Whether the relayer has a step for the money there, or is about to get one. */
  has: (side: CrossingSide) => 'kept' | 'soon' | null;
  ran: (side: CrossingSide) => Promise<Held[]>;
} {
  const kept: Record<CrossingSide, KeptStep[]> = { arrival: [], departure: [] };
  const soon = new Set(SIDES);

  /** Null when it is no use any more. */
  const insist = async <T>(ask: () => Promise<T>): Promise<T | null> => {
    for (let tries = 0; !isOver(); tries++) {
      try {
        return await ask();
      } catch (e) {
        // Money that comes before the relayer answers is put in by the page.
        soon.clear();
        if (e instanceof FeesTooHighError) return null;
      }
      const wait = waits[Math.min(tries, waits.length - 1)];
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    return null;
  };
  const run = async () => {
    const leave = await insist(find);
    const sides = SIDES.filter((side) => leave?.[side]);
    for (const side of SIDES) if (!sides.includes(side)) soon.delete(side);
    for (let round = 0; round < ROUNDS; round++) {
      for (const side of sides) {
        const steps = await insist(() => leave![side]!(round));
        if (!steps) return;
        kept[side].push(...steps);
        soon.delete(side);
      }
      if (round === ENOUGH && sides.length > 0) onKept();
    }
  };
  void run();

  return {
    has: (side) => (soon.has(side) ? 'soon' : kept[side].length > 0 ? 'kept' : null),
    ran: async (side) => {
      const answers = await Promise.all(
        kept[side].map(async (step) => ((await step.ran().catch(() => false)) ? [step] : [])),
      );
      return answers.flat().map(({ token, amount }) => ({ token, amount }));
    },
  };
}
