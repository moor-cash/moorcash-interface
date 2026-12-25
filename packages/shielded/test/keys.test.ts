import { describe, expect, it } from 'vitest';
import { hexToBytes, toHex as viemHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { toHex } from '../src/bytes';
import {
  KEY_ROOT_MESSAGE,
  deriveShieldedKeys,
  encodeAddress,
  evmChain,
  isOwnAddress,
  keyRootFromSignature,
  newPaymentAddress,
  parseKeyRootSignature,
  verifyKeyRootSignature,
} from '../src/index';
import { TEST_SIGNER } from './vectors';

const SEPOLIA = evmChain(84532n);
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

// Known answers for TEST_SIGNER on Base Sepolia. They pin the signed text, the key-root personalisation and the
// derivation chain; any change to them is a change of every user's keys and must show up here.
const VECTOR = {
  signature:
    '0x04a91927f3e21bcd76fcefbf0c96d424ee41a7df20423cc579b1eceed584f6eb4e0363b8c5046ecd6f353c034c30ac94ab485ad90b773cbebd80e09ae82639911c',
  m: '0xb0a243c0ac41c045c4931869f5ca8f694a5d7b07e140023d74249df23894ccac2eea5263208c79fe775a36ecffceffd3bd2a3daa3d096ad669fa14db1c297e2e',
  ask: 0x5481aa53af3b175396dc06920da7b2bf37280e83d7e7a69cc413df7f21e4e82n,
  nk: 0x591269a1ceee1c66e8a65c087411c70036d243e5e5ec071c9e209a932c24824an,
  ok: 0x40e202979d8b4fff8d17084ca0d65455f9d7c226e2752deb5da64eb2ce81b09dn,
  ivk: 0x9e55c1e6d5b6e3f4c36a726791859c985030d4b62b0842c292ec6eb527d4340n,
  ovk: '0xd3b921794170472e865cb9dd99574cccd0cd2c8c6ced1021a60608acf1f2dc61',
  // Diversifier 07 x 11.
  pkD: '0x76194fd98d2af53cd9f7478443437bb5bc018d5dfdd688ecf72ab626bbf82c35',
  ownerD: 0x64ac9581c14f65b7b5ea005c2a3f80fcd45815758b0620b6b27cf2b972a2b8fan,
  address:
    'moort14wepr32n5gw2pur3wjmgmfswy6m0um2l8585lg5kgmptcl8t80gu7xx992pw60rpyk6lv3k4ffdamdde05negs5amhahk8nzhgnljx2du8cfv6yahau7lvwfqxxwj6cwtv6ryq86',
} as const;

describe('key root', () => {
  it('signs the text deterministically and derives the pinned keys', async () => {
    const signature = await TEST_SIGNER.signMessage({ message: KEY_ROOT_MESSAGE });
    expect(signature).toBe(VECTOR.signature);
    const m = keyRootFromSignature(signature);
    expect(toHex(m)).toBe(VECTOR.m);
    const keys = deriveShieldedKeys(m, SEPOLIA);
    expect(keys.spending.ask).toBe(VECTOR.ask);
    expect(keys.spending.nk).toBe(VECTOR.nk);
    expect(keys.nk).toBe(VECTOR.nk);
    expect(keys.ownerKey).toBe(VECTOR.ok);
    expect(keys.ivk).toBe(VECTOR.ivk);
    expect(toHex(keys.ovk)).toBe(VECTOR.ovk);

    const address = newPaymentAddress(keys, new Uint8Array(11).fill(7));
    expect(toHex(address.pkD)).toBe(VECTOR.pkD);
    expect(address.ownerD).toBe(VECTOR.ownerD);
    expect(encodeAddress(address)).toBe(VECTOR.address);
  });

  it('asks for one fixed text that names no chain and says what the signature opens', () => {
    expect(KEY_ROOT_MESSAGE).toBe(
      [
        'Moor account key v2',
        '',
        'Signing this opens your private balance in Moor. It is not a transaction: it moves no funds and costs no gas.',
        '',
        'Only sign it in the Moor app. Anyone who gets this signature can see and spend your private balance on every chain.',
      ].join('\n'),
    );
  });

  it('accepts only r || s of a canonical 65-byte signature', () => {
    const bytes = hexToBytes(VECTOR.signature);
    expect(parseKeyRootSignature(bytes)).toEqual(bytes.slice(0, 64));
    expect(() => parseKeyRootSignature(bytes.slice(0, 64))).toThrow(/65 bytes/);

    const s = BigInt(viemHex(bytes.slice(32, 64)));
    const twin = Uint8Array.from(bytes);
    twin.set(hexToBytes(`0x${(N - s).toString(16).padStart(64, '0')}`), 32);
    twin[64] = twin[64] === 27 ? 28 : 27;
    expect(() => parseKeyRootSignature(twin)).toThrow(/malleable/);

    const zeroR = Uint8Array.from(bytes);
    zeroR.fill(0, 0, 32);
    expect(() => parseKeyRootSignature(zeroR)).toThrow(/r out of range/);

    const badV = Uint8Array.from(bytes);
    badV[64] = 2;
    expect(() => parseKeyRootSignature(badV)).toThrow(/v must be/);
  });

  it('takes only the connected account’s signature of that text', async () => {
    const check = (address: `0x${string}`, signature: `0x${string}`) =>
      verifyKeyRootSignature({ address, signature });
    await expect(check(TEST_SIGNER.address, VECTOR.signature)).resolves.toBeUndefined();

    const other = privateKeyToAccount(`0x${'22'.repeat(32)}`);
    await expect(check(other.address, VECTOR.signature)).rejects.toThrow(
      /not from the connected account/,
    );
    const ofAnotherText = await TEST_SIGNER.signMessage({ message: `${KEY_ROOT_MESSAGE} ` });
    await expect(check(TEST_SIGNER.address, ofAnotherText)).rejects.toThrow(
      /not from the connected account/,
    );
  });

  it('gives another root for another signature, so a wallet that signs differently is noticed', async () => {
    const other = privateKeyToAccount(`0x${'22'.repeat(32)}`);
    const signature = await other.signMessage({ message: KEY_ROOT_MESSAGE });
    expect(keyRootFromSignature(signature)).not.toEqual(keyRootFromSignature(VECTOR.signature));
  });
});

describe('keys and addresses', () => {
  const m = keyRootFromSignature(VECTOR.signature);
  const keys = deriveShieldedKeys(m, SEPOLIA);

  it('gives unrelated keys per chain and per account', () => {
    const base = deriveShieldedKeys(m, evmChain(8453n));
    const second = deriveShieldedKeys(m, SEPOLIA, 1);
    for (const other of [base, second]) {
      expect(other.spending.ask).not.toBe(keys.spending.ask);
      expect(other.nk).not.toBe(keys.nk);
      expect(other.ivk).not.toBe(keys.ivk);
      expect(other.ownerKey).not.toBe(keys.ownerKey);
    }
  });

  it('makes a fresh address each time, every one recognised as the account own', () => {
    const a = newPaymentAddress(keys);
    const b = newPaymentAddress(keys);
    expect(a.diversifier).not.toEqual(b.diversifier);
    expect(a.pkD).not.toEqual(b.pkD);
    expect(a.ownerD).not.toBe(b.ownerD);
    expect(isOwnAddress(keys, a)).toBe(true);
    expect(isOwnAddress(keys, b)).toBe(true);
  });

  it('refuses an address that mixes fields of two addresses or belongs to another account', () => {
    const a = newPaymentAddress(keys);
    const b = newPaymentAddress(keys);
    expect(isOwnAddress(keys, { ...a, pkD: b.pkD })).toBe(false);
    expect(isOwnAddress(keys, { ...a, ownerD: b.ownerD })).toBe(false);
    const stranger = deriveShieldedKeys(m, SEPOLIA, 7);
    expect(isOwnAddress(stranger, a)).toBe(false);
    expect(isOwnAddress(keys, { ...a, chain: evmChain(8453n) })).toBe(false);
  });

  it('rejects a diversifier of the wrong size', () => {
    expect(() => newPaymentAddress(keys, new Uint8Array(10))).toThrow(/11 bytes/);
  });
});
