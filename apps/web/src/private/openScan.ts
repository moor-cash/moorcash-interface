import {
  IndexedDbStore,
  LEAST_SAVE_WORK,
  MemoryStore,
  NodesDisagreeError,
  ScanIntegrityError,
  Scanner,
  StaleStoreError,
  StoreConflictError,
  StoreError,
  StoreTooNewError,
  listServer,
  saveKeeper,
  saveOf,
} from '@moor/shielded';
import type {
  IndexedDbStoreOptions,
  SaveMemory,
  ScannerOptions,
  ScanState,
  ShieldedKeys,
  ShieldedStore,
  workerNoteFinder,
} from '@moor/shielded';

import { NoAnswerError } from '../lib/keepAsking';
import type { PoolChain } from '../lib/poolChains';
import { logFetch } from './logFetch';
import { mainDiversifierOf } from './mainAddress';
import type { PoolHistory } from './poolHistory';
import { scanKernel } from './scanKernel';

/** For parts of the list: the time goes to one that is still coming in, and a server that sends nothing is given up. */
const LIST_PARTS = { fetch: logFetch(10_000), patienceMs: 120_000 };

interface Resuming {
  /** The pool, the account and how its scan is read. */
  scan: Omit<ScannerOptions, 'store' | 'list' | 'onDoubt'>;
  store: Omit<IndexedDbStoreOptions, 'onLost'>;
  /** Whether a spare node answers now. Only the main one's word is enough to throw a scan away. */
  onSpare?: () => boolean;
  /** What a server has for this scan; null where there is none for it. */
  server?: (store: ScanStore) => Server | null;
  /** What this shows may be wrong, or can no longer be brought up to date. Never called before `show`. */
  onDoubt: () => void;
}

type ScanStore = ShieldedStore & SaveMemory & Pick<IndexedDbStore, 'close'>;

type Server = {
  list: NonNullable<ScannerOptions['list']>;
  /** Keeps the account's save up to date, once the tree has this many leaves. */
  keep: (leaves: number) => Promise<void>;
};

interface Opening extends Pick<Resuming, 'store' | 'onDoubt'> {
  keys: ShieldedKeys;
  domain: bigint;
  history: Pick<PoolHistory, 'source' | 'onSpare'>;
  notes: Pick<ReturnType<typeof workerNoteFinder>, 'find' | 'search' | 'work'>;
  chain: PoolChain;
  rpcUrl: string;
  /** What another device of this account has saved, before the pool is read on from there. */
  onSaved?: (state: ScanState) => void;
}

/**
 * What a large pool is opened with from Moor's server: the short list, and what another device of this account has
 * saved (ADR-0071). Someone who picked their own node trusts it alone, and the server does not hear of them.
 */
function fromServer(
  { keys, notes, chain, rpcUrl, onSaved }: Opening,
  store: ScanStore,
): Server | null {
  if (!chain.sync || rpcUrl !== chain.rpc) return null;
  const { url, signers, worthFrom } = chain.sync;
  const source = listServer(url, {
    chain: chain.chainId,
    pool: chain.pool,
    signers,
    ...LIST_PARTS,
  });
  const saves = saveKeeper(url, saveOf(keys, chain.pool), store, {
    leastBits: LEAST_SAVE_WORK,
    work: notes.work,
  });
  const saved = async () => {
    const state = await saves.saved();
    if (state) onSaved?.(state);
    return state;
  };
  return {
    list: {
      ...{ source, search: notes.search, kernel: scanKernel, saved },
      ...(worthFrom !== undefined && { worthFrom }),
    },
    keep: (leaves: number) => saves.keep(leaves, () => store.peek()),
  };
}

/** What a browser says that has no room left, whichever way a store was told. */
const isFull = (e: unknown): boolean => {
  const { name, cause } = (e ?? {}) as { name?: unknown; cause?: unknown };
  return name === 'QuotaExceededError' || (cause !== undefined && isFull(cause));
};

/** The saved scan, or none, to go on with in memory where the browser takes nothing more: only the next visit is slower. */
async function inMemory(options: IndexedDbStoreOptions): Promise<ScanStore> {
  let savedTo: number | undefined;
  const store = Object.assign(new MemoryStore(), {
    close: () => undefined,
    loadSaved: () => Promise.resolve(savedTo),
    saveSaved: (leaves: number) => Promise.resolve(void (savedTo = leaves)),
  });
  const saved = await IndexedDbStore.open(options).catch(() => undefined);
  try {
    const [state, mark, holds, leaves] = await Promise.all([
      saved?.peek(),
      saved?.loadMark(),
      saved?.loadHolds(),
      saved?.loadSaved(),
    ]);
    savedTo = leaves;
    if (state) await store.replace(state);
    if (mark) await store.saveMark(mark);
    if (holds) await store.saveHolds(holds);
  } catch {
    // Then it is read from the chain.
  } finally {
    saved?.close();
  }
  return store;
}

async function attempt(
  { scan, store: options, server: serverFor, onDoubt }: Resuming,
  openStore: (options: IndexedDbStoreOptions) => Promise<ScanStore> = (o) => IndexedDbStore.open(o),
) {
  let isShown = false;
  let isDoubtful = false;
  const doubt = () => {
    isDoubtful = true;
    if (isShown) onDoubt();
  };
  const store = await openStore({ ...options, onLost: doubt });
  try {
    const server = serverFor?.(store);
    const scanner = await Scanner.open({
      ...scan,
      store,
      onDoubt: doubt,
      ...(server && { list: server.list }),
    });
    await scanner.sync();
    /** To be called after a scan: keeps the account's save on the server up to date. Never fails. */
    const keep = () => server?.keep(scanner.tree.size) ?? Promise.resolve();
    /** To be called once the figures are shown. A doubt from before is said then too, when there is something to close. */
    const show = () => {
      isShown = true;
      if (isDoubtful) setTimeout(onDoubt);
    };
    return { store, scanner, keep, show };
  } catch (e) {
    store.close();
    if (!(e instanceof NodesDisagreeError)) throw e;
    // Nothing two nodes tell differently counts, so they are asked until they agree.
    throw new NoAnswerError(e.message, { cause: e });
  }
}

const TOO_NEW_KEY = 'moor.storeTooNew';

/** Whether this tab was reloaded since it first met a scan too new for it: then there is no newer Moor to be had. */
function wasReloaded(): boolean {
  const page = String(performance.timeOrigin);
  try {
    const first = sessionStorage.getItem(TOO_NEW_KEY);
    if (first === null) sessionStorage.setItem(TOO_NEW_KEY, page);
    return first !== null && first !== page;
  } catch {
    return false;
  }
}

/**
 * Resumes the saved scan, or starts over when it cannot be used: a restarted local chain redeploys the pool at the
 * same address, so the old chain's scan opens and must be thrown away. Everything the store holds is found again on
 * chain; only the time of the rescan is lost.
 */
export async function resumeScan(resuming: Resuming) {
  try {
    return await attempt(resuming);
  } catch (e) {
    // Another tab saved first: its pages are good, read them again.
    if (e instanceof StoreConflictError) return attempt(resuming);
    if (isFull(e)) return attempt(resuming, inMemory);
    // A saved scan the chain has since moved away from either has a root the pool never had, or stops fitting the
    // events that follow it.
    const mismatch = e instanceof StaleStoreError || e instanceof ScanIntegrityError;
    if (!mismatch && !(e instanceof StoreError)) throw e;
    // After a reload Moor itself went back to an earlier version, which cannot read what the later one saved.
    if (e instanceof StoreTooNewError && !wasReloaded())
      throw new Error('Moor was updated in another tab. Reload this page to go on.', { cause: e });
    // Only the main node's word is enough to throw a scan away: the spare one may just be some blocks behind.
    if (mismatch && resuming.onSpare?.()) throw new NoAnswerError(e.message, { cause: e });
    await IndexedDbStore.delete(resuming.store);
    return attempt(resuming);
  }
}

/** The scan of a pool on one of the EVM chains, with its server where it has one. */
export function openScan(opening: Opening) {
  const { keys, domain, history, notes, chain } = opening;
  const { source } = history;
  return resumeScan({
    scan: {
      keys,
      domain,
      source,
      confirmations: chain.confirmations,
      settledAfter: chain.settledAfter,
      startBlock: chain.fromBlock,
      ahead: source,
      saveEvery: chain.saveEvery,
      findNotes: notes.find,
      mainDiversifier: mainDiversifierOf(keys),
    },
    store: opening.store,
    onSpare: history.onSpare,
    server: (store) => fromServer(opening, store),
    onDoubt: opening.onDoubt,
  });
}
