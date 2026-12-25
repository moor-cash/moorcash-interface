/*
 * What a reload would cut off or lose. The page takes a new version by itself (newVersion.ts), and only while there is
 * none of this.
 */

let running = 0;
const holds = new Set<() => boolean>();

/** Counts an action or an open wallet request until it ends, well or not. */
export function busyWith<T>(work: Promise<T>): Promise<T> {
  running += 1;
  const done = () => {
    running -= 1;
  };
  work.then(done, done);
  return work;
}

/** Asks `lost` each time a reload is possible: true while one would lose something. Returns how to stop asking. */
export function holdWhile(lost: () => boolean): () => void {
  holds.add(lost);
  return () => void holds.delete(lost);
}

export const isBusy = () => running > 0 || [...holds].some((lost) => lost());
