import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  browserSealKey,
  clearKeyRoot,
  hasKeyRoot,
  keepKeyRootFor,
  keyRootTimeLeft,
  loadKeyRoot,
  onKeyRootForgotten,
  saveKeyRoot,
  setSealKeyForTests,
} from '../src/private/keyRootSession';

const STORE = 'moor.keyRoots.v2';
const account = '0x00000000000000000000000000000000000000aA';
const other = '0x00000000000000000000000000000000000000bb';
const root = Uint8Array.from({ length: 64 }, (_, i) => i);
let held: () => Promise<CryptoKey>;

beforeAll(async () => {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  held = () => Promise.resolve(key);
  setSealKeyForTests(held);
});

afterEach(() => {
  localStorage.clear();
  setSealKeyForTests(held);
  vi.unstubAllGlobals();
});

describe('key root kept between visits', () => {
  it('opens the sealed root for the same chain and account', async () => {
    await saveKeyRoot(46630, account, root);
    expect(hasKeyRoot(46630, account.toLowerCase())).toBe(true);
    expect(await loadKeyRoot(46630, account)).toEqual(root);
  });

  it('never stores the root in the clear', async () => {
    await saveKeyRoot(46630, account, root);
    const stored = localStorage.getItem(STORE) ?? '';
    expect(stored).toContain('46630:');
    expect(stored).not.toContain(btoa(String.fromCharCode(...root)));
  });

  it('keeps one root per wallet and gives none to another account or chain', async () => {
    const second = root.map((b) => b ^ 0xff);
    await saveKeyRoot(46630, account, root);
    expect(await loadKeyRoot(1, account)).toBeNull();
    expect(await loadKeyRoot(46630, other)).toBeNull();
    await saveKeyRoot(46630, other, second);
    expect(await loadKeyRoot(46630, account)).toEqual(root);
    expect(await loadKeyRoot(46630, other)).toEqual(second);
  });

  it('cannot be moved to another account', async () => {
    await saveKeyRoot(46630, account, root);
    const saved = localStorage.getItem(STORE)!;
    localStorage.setItem(STORE, saved.replace(account.toLowerCase(), other));
    expect(await loadKeyRoot(46630, other)).toBeNull();
  });

  it('lapses after the auto-lock delay, for that wallet only', async () => {
    await saveKeyRoot(46630, account, root);
    await saveKeyRoot(46630, other, root);
    keepKeyRootFor(account, 60_000);
    expect(keyRootTimeLeft(account)).toBeGreaterThan(50_000);
    expect(keyRootTimeLeft(other)).toBe(0);
    keepKeyRootFor(account, -1);
    expect(hasKeyRoot(46630, account)).toBe(false);
    expect(await loadKeyRoot(46630, account)).toBeNull();
    expect(localStorage.getItem(STORE)).not.toContain(account.toLowerCase());
    expect(await loadKeyRoot(46630, other)).toEqual(root);
  });

  it('drops an entry that was tampered with', async () => {
    await saveKeyRoot(46630, account, root);
    const saved = JSON.parse(localStorage.getItem(STORE)!) as Record<string, { data: string }>;
    for (const entry of Object.values(saved)) entry.data = btoa('x'.repeat(80));
    localStorage.setItem(STORE, JSON.stringify(saved));
    expect(await loadKeyRoot(46630, account)).toBeNull();
    expect(hasKeyRoot(46630, account)).toBe(false);
  });

  it('keeps the entry when the browser cannot give its key right now', async () => {
    await saveKeyRoot(46630, account, root);
    setSealKeyForTests(() => Promise.reject(new Error('keychain busy')));
    expect(await loadKeyRoot(46630, account)).toBeNull();
    setSealKeyForTests(held);
    expect(await loadKeyRoot(46630, account)).toEqual(root);
  });

  it('drops the roots of the message used before', async () => {
    localStorage.setItem('moor.keyRoots', '{"4663:0xaa":{"iv":"","data":""}}');
    vi.resetModules();
    await import('../src/private/keyRootSession');
    expect(localStorage.getItem('moor.keyRoots')).toBeNull();
  });

  it('is gone after a lock, for that wallet only', async () => {
    await saveKeyRoot(46630, account, root);
    await saveKeyRoot(46630, other, root);
    clearKeyRoot(account);
    expect(await loadKeyRoot(46630, account)).toBeNull();
    expect(await loadKeyRoot(46630, other)).toEqual(root);
  });

  it('tells this tab when another one locks', async () => {
    await saveKeyRoot(46630, account, root);
    const forgotten = vi.fn();
    const stop = onKeyRootForgotten(account, forgotten);
    window.dispatchEvent(new StorageEvent('storage', { key: STORE }));
    expect(forgotten).not.toHaveBeenCalled();
    clearKeyRoot(account);
    window.dispatchEvent(new StorageEvent('storage', { key: STORE }));
    expect(forgotten).toHaveBeenCalledTimes(1);
    stop();
  });
});

/** Just enough IndexedDB for one store, refusing CryptoKeys the way WebKit does inside some iPhone apps. */
function fakeIndexedDB(refuse: 'write' | 'read' | 'never') {
  const store = new Map<string, unknown>();
  const answer = (run: () => unknown) => {
    const req: Record<string, unknown> = {};
    queueMicrotask(() => {
      try {
        req.result = run();
        (req.onsuccess as () => void)();
      } catch (e) {
        req.error = e;
        (req.onerror as () => void)();
      }
    });
    return req;
  };
  const refused = () => {
    throw new DOMException('The object can not be cloned.', 'DataCloneError');
  };
  const isKey = (v: unknown) => !!v && !(v instanceof Uint8Array);
  const objectStore = () => ({
    get: (id: string) =>
      answer(() => (refuse === 'read' && isKey(store.get(id)) ? refused() : store.get(id))),
    put: (value: unknown, id: string) => {
      // WebKit throws from the call itself, not through the request.
      if (refuse === 'write' && isKey(value)) refused();
      return answer(() => store.set(id, value));
    },
  });
  const db = { transaction: () => ({ objectStore }), close: () => {} };
  return { open: () => answer(() => db) };
}

describe('the browser key that seals it', () => {
  for (const refuse of ['never', 'write', 'read'] as const) {
    it(`opens the root on the next visit (CryptoKey refused: ${refuse})`, async () => {
      vi.stubGlobal('indexedDB', fakeIndexedDB(refuse));
      setSealKeyForTests(browserSealKey);
      await saveKeyRoot(46630, account, root);
      expect(hasKeyRoot(46630, account)).toBe(true);
      expect(await loadKeyRoot(46630, account)).toEqual(root);
      expect((await browserSealKey()).extractable).toBe(false);
    });
  }
});
