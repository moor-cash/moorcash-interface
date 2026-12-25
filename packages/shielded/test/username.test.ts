import { describe, expect, it } from 'vitest';

import { encodeAddress } from '../src/address';
import { evmChain } from '../src/chain';
import { deriveShieldedKeys, newPaymentAddress } from '../src/keys';
import {
  checkUsernameWork,
  signUsername,
  usernameOf,
  usernameTag,
  usernameWork,
  usernameWorkHour,
  verifyUsername,
} from '../src/username';
import type { UsernameStatement } from '../src/username';
import {
  cleanUsername,
  isReservedUsername,
  usernameLook,
  usernameProblem,
} from '../src/username-rules';

const account = (seed: number, chainId = 4663) => {
  const keys = deriveShieldedKeys(new Uint8Array(64).fill(seed), evmChain(chainId));
  const at = (d: number) => encodeAddress(newPaymentAddress(keys, new Uint8Array(11).fill(d)));
  return { keys, at, address: at(1) };
};
const claim = (name: string): UsernameStatement => ({ action: 'claim', name });
const me = account(7);
const other = account(8);

describe('names', () => {
  it('cleans what is typed', () => {
    expect(cleanUsername('  @Linh.Tran ')).toBe('linh.tran');
  });

  it.each([
    ['linh.tran', null],
    ['abc', null],
    ['a1.b2.c3', null],
    ['a'.repeat(20), null],
    ['', 'short'],
    ['ab', 'short'],
    ['a'.repeat(21), 'long'],
    ['1linh', 'start'],
    ['.linh', 'start'],
    ['linh.', 'dots'],
    ['li..nh', 'dots'],
    ['linh_tran', 'characters'],
    ['linh tran', 'characters'],
    ['Linh', 'characters'],
    ['lịnh', 'characters'],
    ['lіnh', 'characters'], // a Cyrillic i
    ['linh\n', 'characters'],
  ])('%j: %s', (name, problem) => {
    expect(usernameProblem(name)).toBe(problem);
  });

  it('sees names that read alike as one', () => {
    for (const twin of ['iinh.tran', 'l1nh.tran', 'linhtran', 'l.i.n.h.tran'])
      expect(usernameLook(twin)).toBe(usernameLook('linh.tran'));
    expect(usernameLook('car.no')).toBe(usernameLook('camo'));
    expect(usernameLook('vvill50')).toBe(usernameLook('willso'));
    expect(usernameLook('vw.fan')).toBe(usernameLook('vvv.fan'));
    expect(usernameLook('linh')).not.toBe(usernameLook('minh'));
  });

  it('keeps names that could pass for Moor', () => {
    for (const name of [
      'moor',
      'rnoor',
      'm00r.team',
      'the.moor',
      'moor.network',
      'moornews',
      'rnoor.nft',
      'supp0rt.vn',
      'adm1n',
      'relayer',
    ])
      expect(isReservedUsername(name)).toBe(true);
    for (const name of ['linh.tran', 'teamwork', 'adminton', 'moritz'])
      expect(isReservedUsername(name)).toBe(false);
  });
});

describe('signatures', () => {
  const signature = signUsername(me.keys, me.address, claim('linh.tran'));

  it('holds for the address and name it was made for, and nothing else', () => {
    expect(verifyUsername(me.address, claim('linh.tran'), signature)).toBe(true);
    expect(verifyUsername(me.address, claim('linh.trin'), signature)).toBe(false);
    expect(verifyUsername(other.address, claim('linh.tran'), signature)).toBe(false);
    expect(verifyUsername(me.at(2), claim('linh.tran'), signature)).toBe(false);
    expect(verifyUsername(account(7, 8453).address, claim('linh.tran'), signature)).toBe(false);
    expect(
      verifyUsername(
        me.address,
        { action: 'add', name: 'linh.tran', newAddress: me.address },
        signature,
      ),
    ).toBe(false);
  });

  it('binds the second address when a name is added to another chain', () => {
    const base = account(7, 8453).address;
    const add = { action: 'add', name: 'linh.tran', newAddress: base } as const;
    const signed = signUsername(me.keys, me.address, add);
    expect(verifyUsername(me.address, add, signed)).toBe(true);
    expect(verifyUsername(me.address, { ...add, newAddress: other.address }, signed)).toBe(false);
    expect(verifyUsername(me.address, { ...add, newAddress: 'x' }, signed)).toBe(false);
  });

  it('is only made for an address of the account', () => {
    expect(() => signUsername(other.keys, me.address, claim('linh.tran'))).toThrow(RangeError);
    expect(() => signUsername(account(7, 8453).keys, me.address, claim('linh.tran'))).toThrow();
    expect(() => signUsername(me.keys, me.address, claim('Linh'))).toThrow(RangeError);
  });

  it('refuses every single changed byte, and malformed text', () => {
    const bytes = Buffer.from(signature, 'base64url');
    for (let i = 0; i < bytes.length; i++) {
      const bent = Buffer.from(bytes);
      bent[i]! ^= 1;
      expect(verifyUsername(me.address, claim('linh.tran'), bent.toString('base64url'))).toBe(
        false,
      );
    }
    for (const bad of ['', 'x', signature.slice(1), `${signature}AA`, `${signature}==`])
      expect(verifyUsername(me.address, claim('linh.tran'), bad)).toBe(false);
    expect(verifyUsername('moor1nope', claim('linh.tran'), signature)).toBe(false);
  });

  it('refuses a response written past the group order', () => {
    const bytes = Buffer.from(signature, 'base64url');
    const order = 2n ** 252n + 27742317777372353535851937790883648493n;
    let s = order;
    for (let i = 0; i < 32; i++) s += BigInt(bytes[32 + i]!) << BigInt(8 * i);
    for (let i = 0; i < 32; i++) bytes[32 + i] = Number((s >> BigInt(8 * i)) & 0xffn);
    expect(verifyUsername(me.address, claim('linh.tran'), bytes.toString('base64url'))).toBe(false);
  });

  it('never repeats a nonce, even when the random source does', () => {
    const fixed = new Uint8Array(32);
    const nonce = (name: string) =>
      signUsername(me.keys, me.address, claim(name), fixed).slice(0, 42);
    expect(nonce('linh.tran')).not.toBe(nonce('linh.tram'));
    expect(signUsername(me.keys, me.address, claim('linh.tran'))).not.toBe(signature);
  });

  // Fixed so a change of format cannot pass unnoticed: every saved signature would stop working.
  it('matches the fixed vectors', () => {
    expect(me.address).toMatchInlineSnapshot(
      `"moor1e27pq9j3q6axmyjnf0rnqn43hkywrq7akt0gz9cg5y8pkeehkdfyz9kccs2mkdcyle45fk5048n9ur0p2c6tjj7mrjupn57uy90pef8rg06w9qm46nnyu4uws7t2fsw2guas3kxt"`,
    );
    expect(usernameTag(me.address)).toMatchInlineSnapshot(`"ZFhteBovXlbRwM0i_5oYjw"`);
    expect(
      signUsername(me.keys, me.address, claim('linh.tran'), new Uint8Array(32)),
    ).toMatchInlineSnapshot(
      `"vOovlCXmBi9fnaxO403p-botfMT79keAT3mlgmNNeD_VnkKbnXShBDvA3zs7NVnf_L9rvdowk9QFEa8Hr2qIAQ"`,
    );
  });
});

describe('lookup', () => {
  const record = (who: typeof me, name: string, signer = who) => ({
    name,
    tag: usernameTag(who.address),
    signature: signUsername(signer.keys, signer.address, claim(name)),
  });
  const chain = me.keys.chain;

  it('finds the name of an address, and none for an address without one', () => {
    const list = [record(other, 'minh'), record(me, 'linh.tran')];
    expect(usernameOf(list, me.address, chain)).toBe('linh.tran');
    expect(usernameOf(list, account(9).address, chain)).toBeNull();
    expect(usernameOf(list, account(7, 8453).address, chain)).toBeNull();
    expect(usernameOf(list, 'moor1nope', chain)).toBeNull();
  });

  it('ignores a name the owner of the address never signed', () => {
    const forged = record(me, 'scam', other);
    expect(usernameOf([forged], me.address, chain)).toBeNull();
    expect(usernameOf([forged, record(me, 'linh.tran')], me.address, chain)).toBe('linh.tran');
  });
});

describe('work', () => {
  const job = { name: 'linh.tran', tag: usernameTag(me.address), hour: 10, bits: 10 };

  it('is found in steps, and holds only for its own sign-up', () => {
    let nonce: string | null = null;
    for (let from = 0; !nonce; from += 100) nonce = usernameWork(job, from, 100);
    expect(checkUsernameWork(job, nonce)).toBe(true);
    // Any one of these could pass by luck; all of them together cannot.
    const others = [11, 12, 13, 14, 15, 16].map((hour) => ({ ...job, hour }));
    expect(others.every((o) => checkUsernameWork(o, nonce))).toBe(false);
    expect(checkUsernameWork({ ...job, bits: 64 }, nonce)).toBe(false);
    for (const bad of ['', '*', 'AAAA']) expect(checkUsernameWork(job, bad)).toBe(false);
  });

  it('counts whole hours', () => {
    expect(usernameWorkHour(3_600_000 * 5 + 1)).toBe(5);
  });
});
