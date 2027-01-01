import { SideDb } from './side-db';
import { openRecord, request, sealRecord } from './store-idb';
import type { IndexedDbStoreOptions } from './store-idb';

/** A username as it was when its address was last paid. */
export interface PaidName {
  address: string;
  name: string;
  /** Unix seconds. */
  time: number;
}

const STORE = 'paid-names';
const LIST = 'list';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * The usernames of the addresses this account paid from this device (ADR-0059). The chain does not hold them, so they
 * have a database of their own: the scan's is deleted whenever it is out of step. Sealed under the same key.
 */
export class PaidNames {
  private readonly db: SideDb;

  constructor(options: IndexedDbStoreOptions) {
    this.db = new SideDb(options, STORE);
  }

  close(): void {
    this.db.close();
  }

  /** Newest first. */
  load(): Promise<PaidName[]> {
    return this.db.run('readonly', async (table, key) =>
      read(key, await request<unknown>(table.get(LIST))),
    );
  }

  /** Read and written in one transaction, so two tabs paying at once both keep theirs. */
  save(paid: PaidName): Promise<void> {
    return this.db.run('readwrite', async (table, key) => {
      const saved = read(key, await request<unknown>(table.get(LIST)));
      const isOther = (p: PaidName) => p.address !== paid.address || p.name !== paid.name;
      const next = encoder.encode(JSON.stringify([paid, ...saved.filter(isOther)]));
      table.put(sealRecord(key, STORE, LIST, next), LIST);
    });
  }
}

function read(key: Uint8Array, record: unknown): PaidName[] {
  if (record === undefined) return [];
  return JSON.parse(decoder.decode(openRecord(key, STORE, LIST, record))) as PaidName[];
}
