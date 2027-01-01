import { describe, expect, it } from 'vitest';

import {
  NONCE_BYTES,
  SYSTEM_PROGRAM,
  advanceNonce,
  nonceAddress,
  openNonce,
  readNonce,
  toBase58,
} from '../src/solana';
import { toHex } from '../src/bytes';

const OWNER = toHex(new Uint8Array(32).fill(9));
const AT = nonceAddress(OWNER, 'moor:0');

describe('an account that keeps a transaction good until it is sent', () => {
  it('has an address anybody can work out from its owner and its name', () => {
    expect(AT).not.toBe(nonceAddress(OWNER, 'moor:1'));
    expect(AT).not.toBe(nonceAddress(toHex(new Uint8Array(32).fill(8)), 'moor:0'));
    expect(AT).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it('is made and given its owner in one transaction', () => {
    const [create, start] = openNonce({ owner: OWNER, name: 'moor:0', rent: 1_447_680n });
    expect([create!.program, start!.program]).toEqual([SYSTEM_PROGRAM, SYSTEM_PROGRAM]);
    expect(create!.accounts.map(({ address }) => address)).toEqual([OWNER, AT]);
    const data = new DataView(create!.data.buffer);
    expect(data.getUint32(0, true)).toBe(3);
    expect(toHex(create!.data.slice(4, 36))).toBe(OWNER);
    expect(data.getBigUint64(36, true)).toBe(6n);
    expect(new TextDecoder().decode(create!.data.slice(44, 50))).toBe('moor:0');
    expect(data.getBigUint64(50, true)).toBe(1_447_680n);
    expect(data.getBigUint64(58, true)).toBe(BigInt(NONCE_BYTES));
    expect(create!.data).toHaveLength(66 + 32);
    expect(start!.data[0]).toBe(6);
    expect(toHex(start!.data.slice(4))).toBe(OWNER);
    expect(start!.accounts[0]!.address).toBe(AT);
  });

  it('moves on with the first instruction of the transaction it is for', () => {
    const { program, accounts, data } = advanceNonce(AT, OWNER);
    expect(program).toBe(SYSTEM_PROGRAM);
    expect([...data]).toEqual([4, 0, 0, 0]);
    expect(accounts).toEqual([
      { address: AT, writable: true },
      { address: expect.any(String) as string },
      { address: OWNER, signer: true },
    ]);
    expect(toBase58(accounts[1]!.address)).toBe('SysvarRecentB1ockHashes11111111111111111111');
  });

  it('is read only when it has an owner', () => {
    const data = new Uint8Array(NONCE_BYTES);
    data.set([1, 0, 0, 0, 1, 0, 0, 0]);
    data.fill(9, 8, 40);
    data.fill(5, 40, 72);
    expect(readNonce(data)).toEqual({ owner: OWNER, value: new Uint8Array(32).fill(5) });
    expect(readNonce(new Uint8Array(NONCE_BYTES))).toBeNull();
    expect(readNonce(data.slice(1))).toBeNull();
  });
});
