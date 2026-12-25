import { isEncryptedTo } from './encryption';
import { breather } from './pace';

/**
 * Says for each output of a pool whether it is encrypted to the account. That takes a scalar multiplication an output,
 * nearly all the work of a scan, and needs nothing but the key and the ciphertexts, so it can run on other threads.
 */
export type NoteFinder = (ciphertexts: readonly Uint8Array[]) => Promise<boolean[]>;

/** Finds notes on this thread, with pauses for the page. */
export function noteFinder(ivk: bigint): NoteFinder {
  return async (ciphertexts) => {
    const pause = breather();
    const found: boolean[] = [];
    for (const ciphertext of ciphertexts) {
      found.push(isEncryptedTo(ciphertext, ivk));
      await pause();
    }
    return found;
  };
}

export interface FinderRequest {
  id: number;
  ivk: bigint;
  ciphertexts: readonly Uint8Array[];
}

export interface FinderResponse {
  id: number;
  found: boolean[];
}

/** The part of a Worker this uses. */
export interface FinderWorker {
  postMessage(message: FinderRequest): void;
  addEventListener(type: 'message', listener: (event: { data: FinderResponse }) => void): void;
  addEventListener(type: 'error', listener: () => void): void;
  terminate(): void;
}

/** Outputs in one message to a worker. */
const PER_MESSAGE = 32;
/** Fewer than this are done here before a worker would have started. */
const WORTH_A_WORKER = 2 * PER_MESSAGE;
/** Workers with nothing to do for this long are stopped; the next long scan starts new ones. */
const IDLE_MS = 10_000;

/**
 * Finds notes in several workers at once, each running note-finder-worker.ts. They start with the first long scan. The
 * key goes to them and nowhere else, and should one fail, this thread does the work. Under Vite:
 *
 *   workerNoteFinder({
 *     spawn: () => new Worker(new URL('./notes.worker.ts', import.meta.url), { type: 'module' }),
 *     workers: 4,
 *     ivk: keys.ivk,
 *   })
 *
 * where notes.worker.ts is `import { serveNoteFinder } from '@moor/shielded/note-finder-worker'; serveNoteFinder(self);`.
 */
export function workerNoteFinder(options: {
  spawn: () => FinderWorker;
  workers: number;
  ivk: bigint;
}): { find: NoteFinder; close: () => void } {
  const { spawn, workers, ivk } = options;
  const here = noteFinder(ivk);
  const asked = new Map<
    number,
    { answer: (found: boolean[]) => void; fail: (error: Error) => void }
  >();
  let running: FinderWorker[] = [];
  let lastId = 0;
  let unusable = false;
  let idle: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    clearTimeout(idle);
    for (const worker of running) worker.terminate();
    running = [];
    for (const { fail } of asked.values()) fail(new Error('the note finder stopped'));
    asked.clear();
  };
  const giveUp = () => {
    unusable = true;
    stop();
  };
  const start = () => {
    for (let i = 0; i < workers; i++) {
      const worker = spawn();
      running.push(worker);
      worker.addEventListener('error', giveUp);
      worker.addEventListener('message', ({ data }) => {
        asked.get(data.id)?.answer(data.found);
        asked.delete(data.id);
        if (asked.size === 0) idle = setTimeout(stop, IDLE_MS);
      });
    }
  };
  const ask = (ciphertexts: readonly Uint8Array[]) =>
    new Promise<boolean[]>((answer, fail) => {
      const id = ++lastId;
      asked.set(id, { answer, fail });
      running[id % running.length]!.postMessage({ id, ivk, ciphertexts });
    });

  return {
    async find(ciphertexts) {
      if (unusable || ciphertexts.length < WORTH_A_WORKER) return here(ciphertexts);
      try {
        clearTimeout(idle);
        if (running.length === 0) start();
        const parts: Promise<boolean[]>[] = [];
        for (let i = 0; i < ciphertexts.length; i += PER_MESSAGE) {
          parts.push(ask(ciphertexts.slice(i, i + PER_MESSAGE)));
        }
        return (await Promise.all(parts)).flat();
      } catch {
        giveUp();
        return here(ciphertexts);
      }
    },
    close: giveUp,
  };
}
