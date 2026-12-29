import {
  IndexedDbStore,
  ScanIntegrityError,
  Scanner,
  StaleStoreError,
  StoreConflictError,
  StoreError,
  type IndexedDbStoreOptions,
  type ScannerOptions,
} from '@moor/shielded';
import { NoAnswerError } from '../lib/keepAsking';

/**
 * Resumes the saved scan, or starts over when it cannot be used: a restarted local chain redeploys the pool at the
 * same address, so the old chain's scan opens and must be thrown away. Everything the store holds is found again on
 * chain; only the time of the rescan is lost.
 */
export async function openScan(
  storeOptions: IndexedDbStoreOptions,
  scan: Omit<ScannerOptions, 'store'>,
  /** Whether a spare node answers now. Only the main one's word is enough to throw a scan away. */
  onSpare: () => boolean = () => false,
) {
  const attempt = async () => {
    const store = await IndexedDbStore.open(storeOptions);
    try {
      const scanner = await Scanner.open({ ...scan, store });
      await scanner.sync();
      return { store, scanner };
    } catch (e) {
      store.close();
      throw e;
    }
  };
  try {
    return await attempt();
  } catch (e) {
    // Another tab saved first: its pages are good, read them again.
    if (e instanceof StoreConflictError) return attempt();
    // A saved scan the chain has since moved away from either has a root the pool never had, or stops fitting the
    // events that follow it.
    const mismatch = e instanceof StaleStoreError || e instanceof ScanIntegrityError;
    if (!mismatch && !(e instanceof StoreError)) throw e;
    // The spare node may just be some blocks behind.
    if (mismatch && onSpare()) throw new NoAnswerError(e.message, { cause: e });
    await IndexedDbStore.delete(storeOptions);
    return attempt();
  }
}
