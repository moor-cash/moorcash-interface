/** Robinhood Chain's pace (poolChains.ts), for telling how long the scan needs to reach a new block. */
const BLOCKS_PER_SECOND = 9.3;
const STEP_SECONDS = 10;

/** Seconds until a scan that stays `confirmations` blocks behind the head reads a block made now. */
export const scanDelay = (confirmations: bigint) => Number(confirmations) / BLOCKS_PER_SECOND;

/** What is left of a wait, in steps of ten seconds: an estimate, so it never says more than "almost" at the end. */
export function timeLeft(seconds: number) {
  const left = Math.round(seconds / STEP_SECONDS) * STEP_SECONDS;
  return left > 0 ? `About ${left} seconds left` : 'Almost ready';
}

/** Tells `say` the time left now and every ten seconds after. Returns what stops it. */
export function countDown(seconds: number, say: (text: string) => void) {
  let left = seconds;
  say(timeLeft(left));
  const timer = setInterval(() => {
    left -= STEP_SECONDS;
    say(timeLeft(left));
    if (left <= 0) clearInterval(timer);
  }, STEP_SECONDS * 1_000);
  return () => clearInterval(timer);
}
