/*
 * What a reload would cut off or lose. The page takes a new version by itself (newVersion.ts), and only while there is
 * none of this.
 */

let running = 0;
const holds = new Set<() => boolean>();
let whenDone: (() => void)[] = [];

/** Counts an action or an open wallet request until it ends, well or not. */
export function busyWith<T>(work: Promise<T>): Promise<T> {
  running += 1;
  const done = () => {
    running -= 1;
    if (running > 0) return;
    const next = whenDone;
    whenDone = [];
    next.forEach((act) => act());
  };
  work.then(done, done);
  return work;
}

/** Runs `act` once nothing counted by `busyWith` is under way, which can be at once. */
export function afterWork(act: () => void): void {
  if (running === 0) act();
  else whenDone.push(act);
}

/** Asks `lost` each time a reload is possible: true while one would lose something. Returns how to stop asking. */
export function holdWhile(lost: () => boolean): () => void {
  holds.add(lost);
  return () => void holds.delete(lost);
}

export const isBusy = () => running > 0 || [...holds].some((lost) => lost());
