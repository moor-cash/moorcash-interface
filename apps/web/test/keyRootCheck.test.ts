import { beforeEach, describe, expect, it } from 'vitest';

import { keyRootTag, rememberChecked, signedBefore } from '../src/private/keyRootCheck';

const SIG = `0x${'ab'.repeat(65)}` as const;
const OTHER = `0x${'cd'.repeat(65)}` as const;
const ACCOUNT = '0x00000000000000000000000000000000000000aA';

describe('key-root check', () => {
  beforeEach(() => localStorage.clear());

  it('asks twice until a signature has passed the check on this device', () => {
    expect(signedBefore(46630, ACCOUNT, SIG)).toBe(false);
    rememberChecked(46630, ACCOUNT, SIG);
    expect(signedBefore(46630, ACCOUNT, SIG)).toBe(true);
  });

  it('treats a different signature, chain or account as unchecked', () => {
    rememberChecked(46630, ACCOUNT, SIG);
    expect(signedBefore(46630, ACCOUNT, OTHER)).toBe(false);
    expect(signedBefore(1, ACCOUNT, SIG)).toBe(false);
    expect(signedBefore(46630, '0x00000000000000000000000000000000000000bb', SIG)).toBe(false);
  });

  it('matches the account in any letter case', () => {
    rememberChecked(46630, ACCOUNT, SIG);
    expect(signedBefore(46630, ACCOUNT.toLowerCase(), SIG)).toBe(true);
  });

  it('stores only a tag, never the signature', () => {
    rememberChecked(46630, ACCOUNT, SIG);
    const saved = localStorage.getItem('moor.keyRootChecks') ?? '';
    expect(saved).not.toContain(SIG.slice(2));
    expect(saved).toContain(keyRootTag(SIG));
  });

  it('falls back to asking twice when storage holds something unreadable', () => {
    localStorage.setItem('moor.keyRootChecks', '{not json');
    expect(signedBefore(46630, ACCOUNT, SIG)).toBe(false);
  });
});
