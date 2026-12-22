import type { Address, Hex } from 'viem';

import type { FeeTerms } from './fee-terms';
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

/** A withdrawal that pays its relayer out of its own amount (ADR-0049 T1), as it was handed to a relayer. */
export interface LoggedWithdrawal {
  /** The one-time address of `terms`, which the pool pays. */
  account: Address;
  terms: FeeTerms;
  /** The FeeForwarder that opens it. */
  forwarder: Address;
  /** What the pool pays that address, in the token's base units. */
  paidOut: bigint;
  /** The pool refuses the withdrawal after this time, in seconds. */
  deadline: bigint;
}

const VERSION = 1;
const STORE = 'withdrawals';
/** Time after the deadline for a last block to reach the node, before a record is let go. */
const GRACE_SECONDS = 600n;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * The terms of every relayed withdrawal in flight. A relayer can call the pool without the relay router, and the money
 * then waits at the one-time address, which only these terms open: losing them would lose it. They are kept in a
 * database of their own because nothing on chain could bring them back, while the scan's database is deleted and read
 * again whenever it is out of step. Sealed under the same key as the scan.
 */
export class WithdrawalLog {
  private constructor(
    private readonly db: IDBDatabase,
    private readonly key: Uint8Array,
  ) {
    db.onversionchange = () => db.close();
  }

  static async open(options: IndexedDbStoreOptions): Promise<WithdrawalLog> {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new StoreError('IndexedDB is not available here');
    const key = storeKey(options);
    const opening = factory.open(databaseName(key, 'withdrawals'), VERSION);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
    return new WithdrawalLog(await request(opening), key);
  }

  close(): void {
    this.db.close();
  }

  /** Resolves once the record is on disk. */
  async add(withdrawal: LoggedWithdrawal): Promise<void> {
    const id = withdrawal.account.toLowerCase();
    const plaintext = encoder.encode(
      JSON.stringify(withdrawal, (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)),
    );
    const tx = this.db.transaction(STORE, 'readwrite', { durability: 'strict' });
    tx.objectStore(STORE).put(sealRecord(this.key, STORE, id, plaintext), id);
    await transactionDone(tx);
  }

  async all(): Promise<LoggedWithdrawal[]> {
    const store = this.db.transaction(STORE, 'readonly').objectStore(STORE);
    const [ids, records] = await Promise.all([
      request(store.getAllKeys()),
      request<unknown[]>(store.getAll()),
    ]);
    return records.map((record, i) =>
      decode(openRecord(this.key, STORE, ids[i] as string, record)),
    );
  }

  async remove(account: Address): Promise<void> {
    const tx = this.db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(account.toLowerCase());
    await transactionDone(tx);
  }

  /**
   * The withdrawals whose money still waits at its one-time address. `balanceOf` reads what that address holds of the
   * withdrawal's token. Records that can no longer matter are dropped: past the deadline, with nothing waiting. Anyone
   * can send dust to the address, so less than half of what the pool paid does not count.
   */
  async waiting(
    balanceOf: (withdrawal: LoggedWithdrawal) => Promise<bigint>,
    now = BigInt(Math.floor(Date.now() / 1000)),
  ): Promise<LoggedWithdrawal[]> {
    const logged = await this.all();
    const balances = await Promise.all(logged.map(balanceOf));
    const waiting = logged.filter((w, i) => balances[i]! * 2n >= w.paidOut);
    for (const w of logged) {
      if (!waiting.includes(w) && w.deadline + GRACE_SECONDS < now) await this.remove(w.account);
    }
    return waiting;
  }
}

function decode(plaintext: Uint8Array): LoggedWithdrawal {
  const v = JSON.parse(decoder.decode(plaintext)) as {
    account: Address;
    forwarder: Address;
    terms: Record<'recipient' | 'token', Address> &
      Record<'fee' | 'sold', string> &
      Record<'path' | 'salt', Hex>;
    paidOut: string;
    deadline: string;
  };
  return {
    account: v.account,
    forwarder: v.forwarder,
    terms: { ...v.terms, fee: BigInt(v.terms.fee), sold: BigInt(v.terms.sold) },
    paidOut: BigInt(v.paidOut),
    deadline: BigInt(v.deadline),
  };
}
