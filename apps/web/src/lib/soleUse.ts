const here = new Set<string>();

/**
 * Takes `name` for one piece of work in this browser. Null while another has it, in this tab or any other. Whoever has
 * it calls the answer when done; a tab that closes lets go by itself.
 */
export async function take(name: string): Promise<(() => void) | null> {
  if (here.has(name)) return null;
  here.add(name);
  const letGo = await takeFromTabs(name);
  if (!letGo) {
    here.delete(name);
    return null;
  }
  return () => {
    here.delete(name);
    letGo();
  };
}

export async function isTaken(name: string): Promise<boolean> {
  if (here.has(name)) return true;
  const locks = await locksOf()
    ?.query()
    .catch(() => null);
  return !!locks?.held?.some((lock) => lock.name === name);
}

/** Missing on a page without https. */
const locksOf = () => (navigator as { locks?: LockManager }).locks;

function takeFromTabs(name: string): Promise<(() => void) | null> {
  const locks = locksOf();
  const alone = () => undefined;
  if (!locks) return Promise.resolve(alone);
  return new Promise((answer) => {
    locks
      .request(name, { ifAvailable: true }, (lock) => {
        if (!lock) return answer(null);
        return new Promise<void>((done) => answer(done));
      })
      // A browser that keeps no locks for this page: this tab is then all there is to ask.
      .catch(() => answer(alone));
  });
}
