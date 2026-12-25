import { beforeEach, describe, expect, it, vi } from 'vitest';

const ROOT = new Uint8Array(64).fill(7);
const OTHER = new Uint8Array(64).fill(8);
const ACCOUNT = '0x00000000000000000000000000000000000000aA';

/** A page load: what an earlier one kept in memory is gone. */
const load = () => {
  vi.resetModules();
  return import('../src/private/keyRootCheck');
};

describe('key-root check', () => {
  beforeEach(() => localStorage.clear());

  it('is unchecked until the wallet gave the root twice, then stays checked on this device', async () => {
    const first = await load();
    const tag = first.keyRootTag(ROOT);
    expect(first.isRootChecked(4663, ACCOUNT, tag)).toBe(false);
    first.rememberRootChecked(4663, ACCOUNT, tag);
    expect(first.isRootChecked(4663, ACCOUNT, tag)).toBe(true);
    const later = await load();
    expect(later.isRootChecked(4663, ACCOUNT.toLowerCase(), tag)).toBe(true);
  });

  it('treats a different root, chain or account as unchecked', async () => {
    const m = await load();
    const tag = m.keyRootTag(ROOT);
    m.rememberRootChecked(4663, ACCOUNT, tag);
    expect(m.isRootChecked(4663, ACCOUNT, m.keyRootTag(OTHER))).toBe(false);
    expect(m.isRootChecked(1, ACCOUNT, tag)).toBe(false);
    expect(m.isRootChecked(4663, '0x00000000000000000000000000000000000000bb', tag)).toBe(false);
  });

  it('stores only a tag, never the root', async () => {
    const m = await load();
    m.rememberRootChecked(4663, ACCOUNT, m.keyRootTag(ROOT));
    const saved = localStorage.getItem('moor.keyRootChecks') ?? '';
    expect(saved).not.toContain('07'.repeat(8));
    expect(saved).toContain(m.keyRootTag(ROOT));
  });

  it('is unchecked when storage holds something unreadable', async () => {
    localStorage.setItem('moor.keyRootChecks', '{not json');
    const m = await load();
    expect(m.isRootChecked(4663, ACCOUNT, m.keyRootTag(ROOT))).toBe(false);
  });
});
