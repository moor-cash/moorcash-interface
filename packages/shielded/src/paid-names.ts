import {
  StoreError,
  databaseName,
  openRecord,
  request,
  sealRecord,
  storeKey,
  transactionDone,
} from './store-idb';
import type { IndexedDbStoreOptions } from './store-idb';

/** A username as it was when its address was last paid. */
export interface PaidName {
  address: string;
  name: string;
  /** Unix seconds. */
  time: number;
}

const VERSION = 1;
const STORE = 'paid-names';
const LIST = 'list';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * The usernames of the addresses this account paid from this device (ADR-0059). The chain does not hold them, so they
 * have a database of their own: the scan's is deleted whenever it is out of step. Sealed under the same key.
 */
export class PaidNames {
  private constructor(
    private readonly db: IDBDatabase,
    private readonly key: Uint8Array,
  ) {
    db.onversionchange = () => db.close();
  }

  static async open(options: IndexedDbStoreOptions): Promise<PaidNames> {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new StoreError('IndexedDB is not available here');
    const key = storeKey(options);
    const opening = factory.open(databaseName(key, STORE), VERSION);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
    return new PaidNames(await request(opening), key);
  }

  close(): void {
    this.db.close();
  }

  /** Newest first. */
  async load(): Promise<PaidName[]> {
    const store = this.db.transaction(STORE, 'readonly').objectStore(STORE);
    return this.read(await request<unknown>(store.get(LIST)));
  }

  /** Read and written in one transaction, so two tabs paying at once both keep theirs. */
  async save(paid: PaidName): Promise<void> {
    const tx = this.db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const saved = this.read(await request<unknown>(store.get(LIST)));
    const next = [paid, ...saved.filter((p) => p.address !== paid.address || p.name !== paid.name)];
    store.put(sealRecord(this.key, STORE, LIST, encoder.encode(JSON.stringify(next))), LIST);
    await transactionDone(tx);
  }

  private read(record: unknown): PaidName[] {
    if (record === undefined) return [];
    return JSON.parse(decoder.decode(openRecord(this.key, STORE, LIST, record))) as PaidName[];
  }
}
