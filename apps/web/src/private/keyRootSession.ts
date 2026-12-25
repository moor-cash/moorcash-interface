/*
 * Keeps the key root of each wallet that opened its private balance in this browser, so the wallet signs once and
 * every later visit opens from here: after a reload, a closed tab or a new connection. The root is sealed with
 * AES-GCM under a key held in IndexedDB, and only the sealed bytes go to localStorage. "Lock now" removes a wallet's
 * entry; so does the auto-lock delay passing, when one is set. Disconnecting keeps it for the next connection.
 *
 * What this does not stop: script running inside this page could ask the browser to unseal it, and so could someone
 * who can use this browser profile or copies all of it. The sealed bytes alone are useless.
 */

const STORE_KEY = 'moor.keyRoots.v2';
/** Roots of the message used until 2026-12-25. They open other, empty balances, so they go (ADR-0060 P4). */
const OLD_STORE_KEY = 'moor.keyRoots';
const DB_NAME = 'moor-session';
const DB_STORE = 'keys';
const SEAL_KEY_ID = 'key-root-seal';
const SEAL_BYTES_ID = 'key-root-seal-bytes';

try {
  localStorage.removeItem(OLD_STORE_KEY);
} catch {
  // Storage is blocked, so there is nothing to remove.
}

interface Sealed {
  iv: string;
  data: string;
  /** Epoch ms after which the entry is void; absent when auto-lock is off. */
  until?: number;
}
type Entries = Record<string, Sealed>;

const slot = (chainId: bigint | number, account: string) =>
  `${chainId.toString()}:${account.toLowerCase()}`;
const isOf = (account: string) => (id: string) => id.endsWith(`:${account.toLowerCase()}`);

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

const importSealKey = (bytes: Uint8Array<ArrayBuffer>) =>
  crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);

/**
 * The browser's own sealing key. It is a CryptoKey that cannot be exported where the browser can keep one. WebKit
 * wraps those with a key from the system keychain, and inside some iPhone apps that fails when it is written or read
 * back; there the key is kept as bytes instead, or the wallet would be asked to sign on every visit.
 */
export async function browserSealKey(): Promise<CryptoKey> {
  const open = indexedDB.open(DB_NAME, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(DB_STORE);
  const db = await request(open);
  const get = <T>(id: string) =>
    request(db.transaction(DB_STORE).objectStore(DB_STORE).get(id) as IDBRequest<T | undefined>);
  const put = (value: unknown, id: string) =>
    request(db.transaction(DB_STORE, 'readwrite').objectStore(DB_STORE).put(value, id));
  try {
    const bytes = await get<Uint8Array<ArrayBuffer>>(SEAL_BYTES_ID);
    if (bytes) return await importSealKey(bytes);
    try {
      const saved = await get<CryptoKey>(SEAL_KEY_ID);
      if (saved) return saved;
      await put(
        await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
          'encrypt',
          'decrypt',
        ]),
        SEAL_KEY_ID,
      );
      const kept = await get<CryptoKey>(SEAL_KEY_ID);
      if (kept) return kept;
    } catch {
      // This browser cannot keep a CryptoKey.
    }
    const fresh = crypto.getRandomValues(new Uint8Array(32));
    await put(fresh, SEAL_BYTES_ID);
    return await importSealKey(fresh);
  } finally {
    db.close();
  }
}

let sealKey: () => Promise<CryptoKey> = browserSealKey;

/** Tests swap the IndexedDB-held key for one of their own. */
export function setSealKeyForTests(get: () => Promise<CryptoKey>): void {
  sealKey = get;
}

function read(): Entries {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as unknown;
    return saved && typeof saved === 'object' ? (saved as Entries) : {};
  } catch {
    return {};
  }
}

function write(entries: Entries): void {
  try {
    if (Object.keys(entries).length === 0) localStorage.removeItem(STORE_KEY);
    else localStorage.setItem(STORE_KEY, JSON.stringify(entries));
  } catch {
    // Without storage the next visit asks for the signature.
  }
}

const alive = (entry: Sealed | undefined): entry is Sealed =>
  !!entry && typeof entry.data === 'string' && (!entry.until || entry.until > Date.now());

/** Forgets the wallet's root, on every chain. */
export function clearKeyRoot(account: string): void {
  const mine = isOf(account);
  write(Object.fromEntries(Object.entries(read()).filter(([id]) => !mine(id))));
}

/** True when this browser holds the account's sealed root, so opening needs no signature. */
export function hasKeyRoot(chainId: bigint | number, account: string): boolean {
  return alive(read()[slot(chainId, account)]);
}

export async function saveKeyRoot(
  chainId: bigint | number,
  account: string,
  root: Uint8Array,
): Promise<void> {
  try {
    const id = slot(chainId, account);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(id) },
      await sealKey(),
      new Uint8Array(root),
    );
    write({ ...read(), [id]: { iv: toB64(iv), data: toB64(new Uint8Array(data)) } });
  } catch {
    // Without IndexedDB the next visit asks for the signature.
  }
}

/** The sealed root of this account, or null when there is none, it expired or it no longer opens. */
export async function loadKeyRoot(
  chainId: bigint | number,
  account: string,
): Promise<Uint8Array | null> {
  const id = slot(chainId, account);
  const saved = read()[id];
  if (!alive(saved)) {
    if (saved) clearKeyRoot(account);
    return null;
  }
  let key: CryptoKey;
  try {
    key = await sealKey();
  } catch {
    // The browser may give the key next time, so the entry stays.
    return null;
  }
  try {
    const root = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(saved.iv), additionalData: new TextEncoder().encode(id) },
      key,
      fromB64(saved.data),
    );
    return new Uint8Array(root);
  } catch {
    clearKeyRoot(account);
    return null;
  }
}

/** Moves the account's expiry to `ms` from now, or removes it (auto-lock off). */
export function keepKeyRootFor(account: string, ms: number | null): void {
  const mine = isOf(account);
  const entries = read();
  if (!Object.keys(entries).some(mine)) return;
  const until = ms === null ? {} : { until: Date.now() + ms };
  write(
    Object.fromEntries(
      Object.entries(entries).map(([id, { iv, data, until: was }]) => [
        id,
        mine(id) ? { iv, data, ...until } : { iv, data, ...(was ? { until: was } : {}) },
      ]),
    ),
  );
}

/** How long until the account's root lapses, in ms: another tab in use moves it on. 0 when there is no expiry to wait for. */
export function keyRootTimeLeft(account: string): number {
  const mine = isOf(account);
  const ends = Object.entries(read()).flatMap(([id, e]) => (mine(id) && e.until ? [e.until] : []));
  return Math.max(0, ...ends.map((until) => until - Date.now()));
}

/** Calls back when another tab forgets the account's root: a lock there locks here too. */
export function onKeyRootForgotten(account: string, forgotten: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && e.key !== STORE_KEY) return;
    if (!Object.keys(read()).some(isOf(account))) forgotten();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
