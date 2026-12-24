/** Waits before the second and the third try. A public node over its limit for a moment answers by then. */
const WAITS = [1_500, 4_000];

/**
 * The first answer to arrive: from `asked`, which is under way, or from asking again after each wait. Nothing is asked
 * again once `wanted` says no, such as for an account or a node the user has left since.
 */
export async function orAgain<T>(
  asked: Promise<T>,
  ask: () => Promise<T>,
  wanted: () => boolean = () => true,
  waits: readonly number[] = WAITS,
): Promise<T> {
  let latest = asked;
  for (const wait of waits) {
    try {
      return await latest;
    } catch (error) {
      if (wanted()) await new Promise((resolve) => setTimeout(resolve, wait));
      if (!wanted()) throw error;
      latest = ask();
    }
  }
  return latest;
}
