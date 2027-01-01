import type { IndexedDbStoreOptions, SentPayment } from '@moor/shielded';
import { browserSealKey } from './keyRootSession';

/** Kept apart from the disposable scan, scoped to the account, chain and pool. */
export interface UnfinishedSwap {
  candidates: { commitment: string; nullifiers: string[]; deadline: string }[];
  token: string;
  owed: { to: string; amount: string }[];
  /** A prepared send may have left this browser. Keep it blocked until the pool and scan settle it. */
  inFlight?: { nullifiers: string[]; deadline: string; commitments: string[] };
}

/** A repeated recipient is not evidence that this particular prepared send landed. */
export function followUpSeen(
  flight: NonNullable<UnfinishedSwap['inFlight']>,
  sent: readonly Pick<SentPayment, 'commitment' | 'followUp' | 'swap'>[],
  position: number,
): boolean {
  if (flight.commitments.length === 0) return false;
  const seen = new Set(
    sent
      .filter((payment) => payment.followUp && payment.swap === position)
      .map((payment) => payment.commitment),
  );
  return flight.commitments.every((commitment) => seen.has(BigInt(commitment)));
}

const STORE = 'jobs';
const SLOT = 'unfinished-swap';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const asked = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Private storage failed.'));
  });
const finished = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Private storage was not saved.'));
    tx.onerror = () => reject(tx.error ?? new Error('Private storage failed.'));
  });

export class UnfinishedSwapStore {
  private constructor(
    private readonly db: IDBDatabase,
    private readonly scope: string,
  ) {
    db.onversionchange = () => db.close();
  }

  static async open({
    keys,
    pool,
    indexedDB: factory = globalThis.indexedDB,
  }: IndexedDbStoreOptions): Promise<UnfinishedSwapStore> {
    const scope = `${keys.chain.chainFamily}:${keys.chain.chainId}:${pool.toLowerCase()}`;
    const context = encoder.encode(scope);
    const identity = new Uint8Array(keys.ovk.length + context.length);
    identity.set(keys.ovk);
    identity.set(context, keys.ovk.length);
    const digest = await crypto.subtle.digest('SHA-256', identity);
    const name = `moor-unfinished-swap-${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')}`;
    const opening = factory.open(name, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
    return new UnfinishedSwapStore(await asked(opening), name);
  }

  private async sealed(value: UnfinishedSwap): Promise<{ iv: Uint8Array; data: ArrayBuffer }> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode(this.scope) },
      await browserSealKey(),
      encoder.encode(JSON.stringify(value)),
    );
    return { iv, data };
  }

  async load(): Promise<UnfinishedSwap | null> {
    const request = this.db.transaction(STORE).objectStore(STORE).get(SLOT) as IDBRequest<
      { iv: Uint8Array; data: ArrayBuffer } | undefined
    >;
    const record = await asked(request);
    if (!record) return null;
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: new Uint8Array(record.iv),
        additionalData: encoder.encode(this.scope),
      },
      await browserSealKey(),
      record.data,
    );
    const value = JSON.parse(decoder.decode(plain)) as UnfinishedSwap;
    if (
      !Array.isArray(value.candidates) ||
      !Array.isArray(value.owed) ||
      typeof value.token !== 'string'
    )
      throw new Error('The unfinished swap record is damaged.');
    return value;
  }

  async save(value: UnfinishedSwap): Promise<void> {
    const sealed = await this.sealed(value);
    const tx = this.db.transaction(STORE, 'readwrite', { durability: 'strict' });
    tx.objectStore(STORE).put(sealed, SLOT);
    await finished(tx);
  }

  async clear(): Promise<void> {
    const tx = this.db.transaction(STORE, 'readwrite', { durability: 'strict' });
    tx.objectStore(STORE).delete(SLOT);
    await finished(tx);
  }

  close(): void {
    this.db.close();
  }
}
