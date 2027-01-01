import type { Address } from 'viem';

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

/** A Private Swap that had more recipients than its proof has room for, and the ones it left to follow-up sends. */
export interface UnpaidSwap {
  /** Of the swap's first output, as in SwapRecord. */
  commitment: bigint;
  /** What the recipients get. */
  token: Address;
  /** In the order entered, the ones paid since included: who still waits is read from the chain. */
  owed: readonly { to: string; amount: bigint }[];
  /** The pool refuses the swap after this time, in seconds. */
  deadline: bigint;
  /** What a relayer asked for one transaction at the press, in the chain's coin. Missing when the wallet sent the swap. */
  fee?: number;
  /** The last send to some of them that was handed over. Until its deadline it can land, whatever became of the page. */
  sending?: { nullifiers: readonly bigint[]; deadline: bigint };
}

const VERSION = 1;
const STORE = 'unpaid-swaps';
const LIST = 'list';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Who this account's swaps still owe. The chain shows who was paid and never who was meant to be, so a page that goes
 * away halfway would forget them. A database of its own, because the scan's is deleted whenever it is out of step.
 * Sealed under the same key.
 */
export class UnpaidSwaps {
  private constructor(
    private readonly db: IDBDatabase,
    private readonly key: Uint8Array,
  ) {
    db.onversionchange = () => db.close();
  }

  static async open(options: IndexedDbStoreOptions): Promise<UnpaidSwaps> {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new StoreError('IndexedDB is not available here');
    const key = storeKey(options);
    const opening = factory.open(databaseName(key, STORE), VERSION);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
    return new UnpaidSwaps(await request(opening), key);
  }

  close(): void {
    this.db.close();
  }

  /** Oldest first. */
  async all(): Promise<UnpaidSwap[]> {
    const store = this.db.transaction(STORE, 'readonly').objectStore(STORE);
    return this.read(await request<unknown>(store.get(LIST)));
  }

  /** Adds the swap, or puts it in place of what was known of it. Resolves once it is on disk. */
  save(swap: UnpaidSwap): Promise<void> {
    return this.change((list) => {
      const at = list.findIndex((s) => s.commitment === swap.commitment);
      return at < 0 ? [...list, swap] : list.with(at, swap);
    });
  }

  remove(commitment: bigint): Promise<void> {
    return this.change((list) => list.filter((s) => s.commitment !== commitment));
  }

  /** Read and written in one transaction, so two tabs at once both keep theirs. */
  private async change(next: (list: UnpaidSwap[]) => UnpaidSwap[]): Promise<void> {
    const tx = this.db.transaction(STORE, 'readwrite', { durability: 'strict' });
    const store = tx.objectStore(STORE);
    const list = next(this.read(await request<unknown>(store.get(LIST))));
    store.put(sealRecord(this.key, STORE, LIST, encode(list)), LIST);
    await transactionDone(tx);
  }

  /** A list that cannot be read is an empty one: nothing else may fail over it. */
  private read(record: unknown): UnpaidSwap[] {
    if (record === undefined) return [];
    try {
      return decode(openRecord(this.key, STORE, LIST, record));
    } catch {
      return [];
    }
  }
}

const encode = (list: readonly UnpaidSwap[]) =>
  encoder.encode(
    JSON.stringify(list, (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)),
  );

function decode(plaintext: Uint8Array): UnpaidSwap[] {
  const list = JSON.parse(decoder.decode(plaintext)) as {
    commitment: string;
    token: Address;
    owed: { to: string; amount: string }[];
    deadline: string;
    fee?: number;
    sending?: { nullifiers: string[]; deadline: string };
  }[];
  return list.map(({ commitment, token, owed, deadline, fee, sending }) => ({
    commitment: BigInt(commitment),
    token,
    owed: owed.map(({ to, amount }) => ({ to, amount: BigInt(amount) })),
    deadline: BigInt(deadline),
    ...(fee !== undefined && { fee }),
    ...(sending && {
      sending: {
        nullifiers: sending.nullifiers.map(BigInt),
        deadline: BigInt(sending.deadline),
      },
    }),
  }));
}
