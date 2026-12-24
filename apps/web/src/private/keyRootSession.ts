/*
 * Keeps the key root of an open private balance through a reload of the same tab, so a reload does not ask for the
 * wallet signature again. The root is sealed with AES-GCM under a browser key that cannot be exported (it lives in
 * IndexedDB as an opaque CryptoKey), and only the sealed bytes go to sessionStorage, which the browser drops when the
 * tab closes. Lock, disconnect, an account change or the auto-lock delay passing all clear it.
 *
 * What this does not stop: script running inside this page while the balance is open could ask the browser to unseal
 * it, as it could already read the keys from memory. Copied off the device, the sealed bytes are useless.
 */

const STORE_KEY = 'moor.keyRootSession';
const DB_NAME = 'moor-session';
const DB_STORE = 'keys';
const SEAL_KEY_ID = 'key-root-seal';

interface Sealed {
  slot: string;
  iv: string;
  data: string;
  /** Epoch ms after which the entry is void; absent when auto-lock is off. */
  until?: number;
}

const slot = (chainId: bigint | number, account: string) =>
  `${chainId.toString()}:${account.toLowerCase()}`;

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

async function browserSealKey(): Promise<CryptoKey> {
  const open = indexedDB.open(DB_NAME, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(DB_STORE);
  const db = await request(open);
  try {
    const saved = await request(
      db.transaction(DB_STORE).objectStore(DB_STORE).get(SEAL_KEY_ID) as IDBRequest<
        CryptoKey | undefined
      >,
    );
    if (saved) return saved;
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    await request(
      db.transaction(DB_STORE, 'readwrite').objectStore(DB_STORE).put(key, SEAL_KEY_ID),
    );
    return key;
  } finally {
    db.close();
  }
}

let sealKey: () => Promise<CryptoKey> = browserSealKey;

/** Tests swap the IndexedDB-held key for one of their own. */
export function setSealKeyForTests(get: () => Promise<CryptoKey>): void {
  sealKey = get;
}

function readSealed(): Sealed | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? 'null') as Sealed | null;
    return saved && typeof saved.slot === 'string' ? saved : null;
  } catch {
    return null;
  }
}

export function clearKeyRoot(): void {
  try {
    sessionStorage.removeItem(STORE_KEY);
  } catch {
    // Nothing was kept where storage is blocked.
  }
}

/** True when this tab holds a sealed root for the account, so opening needs no signature. */
export function hasKeyRoot(chainId: bigint | number, account: string): boolean {
  const saved = readSealed();
  return (
    !!saved && saved.slot === slot(chainId, account) && (!saved.until || saved.until > Date.now())
  );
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
    const entry: Sealed = { slot: id, iv: toB64(iv), data: toB64(new Uint8Array(data)) };
    sessionStorage.setItem(STORE_KEY, JSON.stringify(entry));
  } catch {
    // Without storage or IndexedDB the next reload asks for the signature, as before.
  }
}

/** The sealed root of this account, or null when there is none, it expired or it no longer opens. */
export async function loadKeyRoot(
  chainId: bigint | number,
  account: string,
): Promise<Uint8Array | null> {
  const saved = readSealed();
  if (!saved || !hasKeyRoot(chainId, account)) {
    if (saved) clearKeyRoot();
    return null;
  }
  try {
    const root = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: fromB64(saved.iv),
        additionalData: new TextEncoder().encode(saved.slot),
      },
      await sealKey(),
      fromB64(saved.data),
    );
    return new Uint8Array(root);
  } catch {
    clearKeyRoot();
    return null;
  }
}

/** Moves the expiry to `ms` from now, or removes it (auto-lock off). */
export function keepKeyRootFor(ms: number | null): void {
  const saved = readSealed();
  if (!saved) return;
  const next: Sealed = { slot: saved.slot, iv: saved.iv, data: saved.data };
  if (ms !== null) next.until = Date.now() + ms;
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(next));
  } catch {
    // Blocked storage keeps nothing, so there is nothing to extend.
  }
}
