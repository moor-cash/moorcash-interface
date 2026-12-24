/** Waits between tries; the last one repeats for as long as the answer is wanted. */
const WAITS = [1_500, 3_000, 5_000, 8_000];
/** How long the first node has to itself before the next one is asked too. */
const PATIENCE_MS = 2_500;

/**
 * Waits `ms`, or less when the connection or the tab comes back, which is when an answer is most likely. Behind a
 * hidden tab nothing is asked until someone looks at it again.
 */
function pause(ms: number) {
  return new Promise<void>((resolve) => {
    const go = () => {
      clearTimeout(timer);
      window.removeEventListener('online', go);
      document.removeEventListener('visibilitychange', goIfSeen);
      resolve();
    };
    const goIfSeen = () => {
      if (!document.hidden) go();
    };
    const timer = setTimeout(goIfSeen, ms);
    window.addEventListener('online', go);
    document.addEventListener('visibilitychange', goIfSeen);
  });
}

/**
 * Asks until there is an answer, however long the connection is gone. After a try that failed it resolves to null once
 * `wanted` says no, such as for an account or a node the user has left since. `onMiss` hears of every such try.
 */
export async function keepAsking<T>(
  ask: () => Promise<T>,
  {
    wanted,
    onMiss,
    waits = WAITS,
  }: { wanted: () => boolean; onMiss?: () => void; waits?: readonly number[] },
): Promise<T | null> {
  for (let tries = 0; ; tries++) {
    try {
      return await ask();
    } catch {
      onMiss?.();
    }
    if (!wanted()) return null;
    await pause(waits[Math.min(tries, waits.length - 1)]!);
    if (!wanted()) return null;
  }
}

/**
 * The first answer to the same question from several nodes. The next one is asked as soon as one refuses, or when the
 * ones asked so far stay silent; it fails only when all of them did.
 */
export function firstAnswer<T>(asks: (() => Promise<T>)[], patience = PATIENCE_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    let asked = 0;
    let failed = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const askNext = () => {
      clearTimeout(timer);
      const ask = asks[asked];
      if (!ask) return;
      asked++;
      if (asked < asks.length) timer = setTimeout(askNext, patience);
      ask().then(
        (answer) => {
          clearTimeout(timer);
          resolve(answer);
        },
        (error: unknown) => {
          failed++;
          if (failed === asks.length)
            reject(error instanceof Error ? error : new Error(String(error)));
          else askNext();
        },
      );
    };
    askNext();
  });
}
