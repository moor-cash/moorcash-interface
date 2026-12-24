import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  clearKeyRoot,
  hasKeyRoot,
  keepKeyRootFor,
  loadKeyRoot,
  saveKeyRoot,
  setSealKeyForTests,
} from '../src/private/keyRootSession';

const account = '0x00000000000000000000000000000000000000aA';
const root = Uint8Array.from({ length: 64 }, (_, i) => i);

beforeAll(async () => {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  setSealKeyForTests(() => Promise.resolve(key));
});

afterEach(() => {
  clearKeyRoot();
  sessionStorage.clear();
});

describe('key root kept through a reload', () => {
  it('opens the sealed root for the same chain and account', async () => {
    await saveKeyRoot(46630, account, root);
    expect(hasKeyRoot(46630, account.toLowerCase())).toBe(true);
    expect(await loadKeyRoot(46630, account)).toEqual(root);
  });

  it('never stores the root in the clear', async () => {
    await saveKeyRoot(46630, account, root);
    const stored = sessionStorage.getItem('moor.keyRootSession') ?? '';
    expect(stored).not.toContain(btoa(String.fromCharCode(...root)));
  });

  it('gives nothing for another account or chain', async () => {
    await saveKeyRoot(46630, account, root);
    expect(await loadKeyRoot(1, account)).toBeNull();
    await saveKeyRoot(46630, account, root);
    expect(await loadKeyRoot(46630, '0x00000000000000000000000000000000000000bb')).toBeNull();
  });

  it('lapses after the auto-lock delay', async () => {
    await saveKeyRoot(46630, account, root);
    keepKeyRootFor(-1);
    expect(hasKeyRoot(46630, account)).toBe(false);
    expect(await loadKeyRoot(46630, account)).toBeNull();
    expect(sessionStorage.getItem('moor.keyRootSession')).toBeNull();
  });

  it('drops an entry that was tampered with', async () => {
    await saveKeyRoot(46630, account, root);
    const saved = JSON.parse(sessionStorage.getItem('moor.keyRootSession')!) as { data: string };
    saved.data = btoa('x'.repeat(80));
    sessionStorage.setItem('moor.keyRootSession', JSON.stringify(saved));
    expect(await loadKeyRoot(46630, account)).toBeNull();
  });

  it('is gone after a lock', async () => {
    await saveKeyRoot(46630, account, root);
    clearKeyRoot();
    expect(await loadKeyRoot(46630, account)).toBeNull();
  });
});
