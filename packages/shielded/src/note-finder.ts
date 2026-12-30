import { TREE_DEPTH } from '@moor/circuits';

import { FIELD_BYTES, fieldBytes } from './field-bytes';
import { nodesOver } from './note-tree';
import type { ListSearch, SearchedGroup } from './pool-list';
import { OUTPUT_BYTES, RECEIVED, isOutput, unpackEvents } from './pool-page';
import { listSearch, slowKernel } from './scan-kernel';
import type { FinderKeys, ScanKernel } from './scan-kernel';
import { doSaveWork } from './save-work';
import type { PoolEvent } from './scanner';

/** Transactions in a row with no output that opens with the account's keys. */
export interface OthersTransactions {
  type: 'others';
  blockNumber: bigint;
  /** Of the first of their outputs; the rest follow. */
  leafIndex: number;
  outputs: number;
  /** Three for each transaction, 32 bytes little-endian each. */
  nullifiers: Uint8Array;
  /** When each transaction was made, in seconds, for the ones that say so. */
  times: (bigint | undefined)[];
}

/** Whole blocks of a pool as one account sees them. */
export interface FoundPage {
  /** In log order. */
  log: (PoolEvent | OthersTransactions)[];
  /** Places in `log` of the outputs that open with the incoming viewing key. */
  received: number[];
  /** Every output's commitment, 32 bytes little-endian each. */
  leaves: Uint8Array;
  /** The nodes over them (note-tree.ts), when the leaves follow one another. */
  nodes: Uint8Array;
}

/**
 * Looks for the account's transactions in packed events (pool-page.ts), leaving out blocks before `from`. That takes a
 * scalar multiplation an output and a hash for the tree, nearly all the work of a scan, and needs nothing but two
 * viewing keys and the page, so it can run on other threads.
 */
export type NoteFinder = (page: Uint8Array, from?: bigint) => Promise<FoundPage>;

type Transaction = { events: PoolEvent[]; own: boolean; firstOutput: number };

/** A transaction as the pool logs it, whatever its reserves log around that (scanner.ts). */
const WHOLE = /^n{3}(c{5}|sc{5}u?)$/;
const LETTERS = {
  nullifier: 'n',
  swap: 's',
  commitment: 'c',
  surplus: 'u',
  reserve: '',
  settled: '',
};

const isWhole = (events: readonly PoolEvent[]) =>
  WHOLE.test(events.map(({ type }) => LETTERS[type]).join(''));

/** Cut before the first nullifier after an output. What comes before any nullifier is a part of its own. */
function transactionsOf(events: readonly PoolEvent[], found: Uint8Array): Transaction[] {
  const transactions: Transaction[] = [];
  let current: Transaction = { events: [], own: true, firstOutput: 0 };
  let output = 0;
  let begun = false;
  for (const event of events) {
    if (event.type === 'nullifier' && (output > current.firstOutput || !begun)) {
      if (current.events.length > 0) transactions.push(current);
      current = { events: [], own: false, firstOutput: output };
      begun = true;
    }
    current.events.push(event);
    if (isOutput(event) && found[output++] !== 0) current.own = true;
  }
  if (current.events.length > 0) transactions.push(current);
  return transactions;
}

export async function findIn(
  page: Uint8Array,
  keys: FinderKeys,
  kernel: ScanKernel,
  from = 0n,
): Promise<FoundPage> {
  const unpacked = unpackEvents(page);
  const events = unpacked.events.filter(({ blockNumber }) => blockNumber >= from);
  const notes = events.filter(isOutput);
  const outputs = unpacked.outputs.subarray(unpacked.outputs.length - notes.length * OUTPUT_BYTES);
  const first = notes[0]?.leafIndex ?? 0;
  const inARow = notes.every(({ leafIndex }, i) => leafIndex === first + i);

  const leaves = new Uint8Array(notes.length * FIELD_BYTES);
  for (let i = 0; i < notes.length; i++) {
    leaves.set(outputs.subarray(i * OUTPUT_BYTES, i * OUTPUT_BYTES + FIELD_BYTES), i * FIELD_BYTES);
  }
  const found = await kernel.find(keys, outputs);
  const nodes = inARow
    ? await nodesOver(first, leaves, TREE_DEPTH, (level, row) => kernel.parents(level, row))
    : new Uint8Array();

  const log: FoundPage['log'] = [];
  const received: number[] = [];
  let others: { events: PoolEvent[]; first: number; outputs: number } | undefined;
  const flush = () => {
    if (others === undefined) return;
    const spent = others.events.flatMap((e) => (e.type === 'nullifier' ? [e] : []));
    log.push({
      type: 'others',
      blockNumber: others.events[0]!.blockNumber,
      leafIndex: first + others.first,
      outputs: others.outputs,
      nullifiers: fieldBytes(spent.map(({ nullifier }) => nullifier)),
      times: spent.filter((_, i) => i % 3 === 0).map(({ blockTimestamp }) => blockTimestamp),
    });
    others = undefined;
  };

  for (const { events: logged, own, firstOutput } of transactionsOf(events, found)) {
    // Whatever does not look as it should goes to the scan as it is, which knows what to say about it.
    if (own || !inARow || !isWhole(logged)) {
      flush();
      let output = firstOutput;
      for (const event of logged) {
        if (!isOutput(event)) {
          log.push(event);
          continue;
        }
        if (found[output++]! & RECEIVED) received.push(log.length);
        // A copy of its own: a view would take the whole page along to another thread.
        log.push({ ...event, ciphertext: event.ciphertext.slice() });
      }
      continue;
    }
    others ??= { events: [], first: firstOutput, outputs: 0 };
    others.outputs += logged.filter(isOutput).length;
    others.events.push(...logged);
    const settled = logged.filter(({ type }) => type === 'settled');
    if (settled.length > 0) {
      flush();
      log.push(...settled);
    }
  }
  flush();
  return { log, received, leaves, nodes };
}

/** Finds notes on this thread, with the compiled kernel where that runs. */
export function noteFinder(
  keys: FinderKeys,
  loadKernel: () => Promise<ScanKernel> = () => Promise.resolve(slowKernel),
): NoteFinder {
  let kernel: Promise<ScanKernel> | undefined;
  return async (page, from) => {
    kernel ??= loadKernel().catch(() => slowKernel);
    return findIn(page, keys, await kernel, from);
  };
}

/** What a worker is asked: to find notes in a page, to search groups of the short list, or to do the work for a save. */
export type FinderTask =
  | { page: Uint8Array; from: bigint | undefined }
  | { groups: readonly Uint8Array[]; known: number }
  | { job: Uint8Array; bits: number };

export type FinderRequest = FinderTask & { id: number; keys: FinderKeys };

export type FinderResponse =
  | { id: number; found: FoundPage }
  | { id: number; searched: SearchedGroup[] }
  | { id: number; nonce: Uint8Array }
  /** The groups are not what a list has. */
  | { id: number; misfit: string };

/** The part of a Worker this uses. */
export interface FinderWorker {
  postMessage(message: FinderRequest): void;
  addEventListener(type: 'message', listener: (event: { data: FinderResponse }) => void): void;
  addEventListener(type: 'error', listener: () => void): void;
  terminate(): void;
}

/** A smaller page is done here before a worker would have started. */
const WORTH_A_WORKER = 200 * OUTPUT_BYTES;
/** Workers with nothing to do for this long are stopped; the next long scan starts new ones. */
const IDLE_MS = 10_000;

/**
 * Finds notes in several workers at once, each running note-finder-worker.ts and taking whole pages. One starts whenever
 * all the others are busy. The keys go to them and nowhere else, and should one fail, this thread does the work. Under Vite:
 *
 *   workerNoteFinder({
 *     spawn: () => new Worker(new URL('./notes.worker.ts', import.meta.url), { type: 'module' }),
 *     workers: 4,
 *     keys,
 *     loadKernel,
 *   })
 *
 * where notes.worker.ts calls `serveNoteFinder(self, loadKernel)` from '@moor/shielded/note-finder-worker'.
 */
export function workerNoteFinder(options: {
  spawn: () => FinderWorker;
  workers: number;
  keys: FinderKeys;
  loadKernel?: () => Promise<ScanKernel>;
}): {
  find: NoteFinder;
  search: ListSearch;
  work: typeof doSaveWork;
  close: () => void;
} {
  const { spawn, workers, loadKernel } = options;
  const keys = { ivk: options.keys.ivk, ovk: options.keys.ovk };
  const here = noteFinder(keys, loadKernel);
  const asked = new Map<
    number,
    { answer: (response: FinderResponse) => void; fail: (error: Error) => void }
  >();
  let running: { worker: FinderWorker; busy: number }[] = [];
  let lastId = 0;
  let unusable = false;
  let idle: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    clearTimeout(idle);
    for (const { worker } of running) worker.terminate();
    running = [];
    for (const { fail } of asked.values()) fail(new Error('the note finder stopped'));
    asked.clear();
  };
  const giveUp = () => {
    unusable = true;
    stop();
  };
  const start = () => {
    const started = { worker: spawn(), busy: 0 };
    running.push(started);
    started.worker.addEventListener('error', giveUp);
    started.worker.addEventListener('message', ({ data }) => {
      started.busy--;
      asked.get(data.id)?.answer(data);
      asked.delete(data.id);
      if (asked.size === 0) idle = setTimeout(stop, IDLE_MS);
    });
    return started;
  };
  const ask = (task: FinderTask) =>
    new Promise<FinderResponse>((answer, fail) => {
      const [first, ...others] = running;
      let next = others.reduce((a, b) => (b.busy < a.busy ? b : a), first ?? start());
      if (next.busy > 0 && running.length < workers) next = start();
      next.busy++;
      const id = ++lastId;
      asked.set(id, { answer, fail });
      next.worker.postMessage({ ...task, id, keys });
    });
  /** What a worker says, or undefined when there is none to ask. */
  const askSomeone = async (task: FinderTask): Promise<FinderResponse | undefined> => {
    if (unusable) return undefined;
    try {
      clearTimeout(idle);
      return await ask(task);
    } catch {
      giveUp();
      return undefined;
    }
  };

  return {
    async find(page, from) {
      if (page.length < WORTH_A_WORKER) return here(page, from);
      const answer = await askSomeone({ page, from });
      return answer && 'found' in answer ? answer.found : here(page, from);
    },
    async search(groups, known) {
      const answer = await askSomeone({ groups, known });
      if (answer && 'misfit' in answer) throw new RangeError(answer.misfit);
      if (answer && 'searched' in answer) return answer.searched;
      const kernel = await (loadKernel?.() ?? slowKernel);
      return listSearch(keys, kernel)(groups, known);
    },
    async work(job, bits) {
      const answer = await askSomeone({ job, bits });
      return answer && 'nonce' in answer ? answer.nonce : doSaveWork(job, bits);
    },
    close: giveUp,
  };
}
