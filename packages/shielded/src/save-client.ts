import type { AccountSave } from './save';
import { SAVE_NONCE_BYTES, doSaveWork, saveWorkBits, saveWorkFor } from './save-work';
import { concatBytes } from './bytes';
import { knownLeaves } from './list-reader';
import { GROUP_LEAVES } from './note-tree';
import type { ScanState } from './store';

/** How far the save on the server goes, in leaves, kept beside the account's scan. Zero when it has none. */
export interface SaveMemory {
  loadSaved(): Promise<number | undefined>;
  saveSaved(leaves: number): Promise<void>;
}

export interface SaveKeeper {
  /**
   * What the server has of this account, to go on from. Null when it has nothing at all, and undefined when that is of
   * no use, so that the account is not a new one.
   */
  saved(): Promise<ScanState | null | undefined>;
  /** To be called when a scan has got so far. Writes a save when the last one is well behind that. Never fails. */
  keep(leaves: number, load: () => Promise<ScanState | undefined>): Promise<void>;
}

/** A shorter pool is read from the chain sooner than a save comes. */
const WORTH_A_SAVE = 10 * GROUP_LEAVES;
/** The times of writing follow the pool, not what the account does. */
const EVERY = 16 * GROUP_LEAVES;

const OPEN_PATIENCE_MS = 8_000;
const WRITE_PATIENCE_MS = 60_000;
const PAUSE_MS = 10 * 60_000;

/** Keeps a sealed copy of an account's scan at a server, for the account's other devices (ADR-0071). */
export function saveKeeper(
  url: string,
  save: AccountSave,
  memory: SaveMemory,
  options: {
    /** What the server asks for the smallest save. */
    leastBits: number;
    /** Finds the nonce, off the page's thread if it can. */
    work?: (job: Uint8Array, bits: number) => Promise<Uint8Array>;
    fetch?: typeof fetch;
    now?: () => number;
  },
): SaveKeeper {
  const { leastBits, work = doSaveWork, fetch: send = fetch, now = Date.now } = options;
  let busy = false;
  let pausedUntil = 0;

  const post = (path: string, body: string | Uint8Array<ArrayBuffer>, patience: number) =>
    send(`${url}/v1/saves${path}`, {
      method: 'POST',
      credentials: 'omit',
      // With this type a browser does not ask the server first, which would take a round trip more.
      headers: { 'content-type': 'text/plain' },
      body,
      signal: AbortSignal.timeout(patience),
    });
  const failed = (status: number) => new Error(`the server for saves answered ${status}`);

  /** What lies there, if anything. */
  const fetched = async (): Promise<Uint8Array | undefined> => {
    const response = await post('/open', await save.id(), OPEN_PATIENCE_MS);
    if (response.status === 404) return undefined;
    if (!response.ok) throw failed(response.status);
    return new Uint8Array(await response.arrayBuffer());
  };

  const saved: SaveKeeper['saved'] = async () => {
    // Without the save all of the list is searched, which takes far longer than asking once more.
    const sealed = await fetched().catch(fetched);
    const state = sealed && (await save.open(sealed));
    await memory.saveSaved(state ? knownLeaves(state) : 0);
    return sealed ? state : null;
  };

  const write = async (sealed: Uint8Array) => {
    const job = await saveWorkFor(save.token, sealed);
    const nonce = await work(job, saveWorkBits(sealed.length, leastBits));
    if (nonce.length !== SAVE_NONCE_BYTES) throw new Error('that is no work');
    const body = new Uint8Array(concatBytes(save.token, nonce, sealed));
    const response = await post('', body, WRITE_PATIENCE_MS);
    if (!response.ok) throw failed(response.status);
  };

  return {
    saved,
    async keep(leaves, load) {
      if (busy || leaves < WORTH_A_SAVE || now() < pausedUntil) return;
      busy = true;
      try {
        let last = await memory.loadSaved();
        if (last === undefined) {
          const there = await saved();
          last = there ? knownLeaves(there) : 0;
        }
        if (last > 0 && leaves - last < EVERY) return;
        const state = await load();
        // Another device could not tell that a second node has yet to speak, and would take a part for all of it.
        if (state === undefined || state.unconfirmed?.length || state.unread !== undefined) return;
        const sealed = await save.seal(state);
        if (sealed) await write(sealed);
        // One too long to be kept is tried again when a further one is due, not each time.
        await memory.saveSaved(knownLeaves(state));
      } catch {
        // The account is none the worse for it on this device.
        pausedUntil = now() + PAUSE_MS;
      } finally {
        busy = false;
      }
    },
  };
}
