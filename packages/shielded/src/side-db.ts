import { StoreError, databaseName, request, storeKey, transactionDone } from './store-idb';
import type { IndexedDbStoreOptions } from './store-idb';

const VERSION = 1;

/**
 * A database of one table beside the scan's, opened when something is first asked of it. A browser with no room left
 * fails that one question and not the balance that is being opened. One that takes the connection away, as a phone does
 * from a page out of sight, is asked for another.
 */
export class SideDb {
  private opening: Promise<IDBDatabase> | undefined;
  private readonly key: Uint8Array;

  constructor(
    private readonly options: IndexedDbStoreOptions,
    private readonly table: string,
  ) {
    this.key = storeKey(options);
  }

  close(): void {
    this.opening?.then(
      (db) => db.close(),
      // It never opened.
      () => undefined,
    );
    this.opening = undefined;
  }

  /** Runs `work` in one transaction, sealed under the account's key. What it writes is on disk once this resolves. */
  async run<T>(
    mode: IDBTransactionMode,
    work: (table: IDBObjectStore, key: Uint8Array) => T | Promise<T>,
  ): Promise<T> {
    for (let isNew = !this.opening; ; isNew = true) {
      const opening = (this.opening ??= this.open());
      try {
        const db = await opening;
        const tx = db.transaction(this.table, mode, { durability: 'strict' });
        const result = await work(tx.objectStore(this.table), this.key);
        if (mode === 'readwrite') await transactionDone(tx);
        return result;
      } catch (e) {
        // What was read does not make sense: it reads the same over another connection.
        if (e instanceof StoreError) throw e;
        // Somebody else who asked at the same time may have another one by now.
        if (this.opening === opening) this.close();
        if (isNew) throw e;
      }
    }
  }

  private async open(): Promise<IDBDatabase> {
    const factory = this.options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new StoreError('IndexedDB is not available here');
    const opening = factory.open(databaseName(this.key, this.table), VERSION);
    opening.onupgradeneeded = () => opening.result.createObjectStore(this.table);
    const db = await request(opening);
    // Another tab is deleting it or bringing in a later version.
    db.onversionchange = () => db.close();
    return db;
  }
}
