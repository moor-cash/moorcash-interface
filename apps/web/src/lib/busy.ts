/*
 * What a reload would cut off or lose. The page takes a new version by itself (newVersion.ts), and only while there is
 * none of this.
 */

let running = 0;
let acting = 0;
const holds = new Set<() => boolean>();
let whenDone: (() => void)[] = [];

/** Counts a balance that opens, an open wallet request or a last read until it ends, well or not. */
export function keepPage<T>(work: Promise<T>): Promise<T> {
  running += 1;
  const done = () => void (running -= 1);
  work.then(done, done);
  return work;
}

/** The same for an action, which closing the balance it spends from would cut off too. */
export function busyWith<T>(work: Promise<T>): Promise<T> {
  acting += 1;
  const done = () => {
    acting -= 1;
    if (acting > 0) return;
    const next = whenDone;
    whenDone = [];
    next.forEach((act) => act());
  };
  work.then(done, done);
  return keepPage(work);
}

/** Runs `act` once no action is under way, which can be at once. */
export function afterWork(act: () => void): void {
  if (acting === 0) act();
  else whenDone.push(act);
}

/** Asks `lost` each time a reload is possible: true while one would lose something. Returns how to stop asking. */
export function holdWhile(lost: () => boolean): () => void {
  holds.add(lost);
  return () => void holds.delete(lost);
}

/** Has the browser ask before the page is closed, until the returned function is called. Phones close it all the same. */
export function askToStay(): () => void {
  const ask = (e: BeforeUnloadEvent) => e.preventDefault();
  window.addEventListener('beforeunload', ask);
  return () => window.removeEventListener('beforeunload', ask);
}

export const isBusy = () => running > 0 || [...holds].some((lost) => lost());
