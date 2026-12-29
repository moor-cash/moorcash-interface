import { ed25519 } from '@noble/curves/ed25519';
import { hexToBytes, stringToBytes, toHex } from 'viem';
import { describe, expect, it } from 'vitest';

import { KEY_ROOT_MESSAGE, keyRootFromSignature, keyRootFromSolanaSignature } from '../src';

/** Made with Node's crypto and Python's hashlib, so this does not only agree with itself. */
const SEED = hexToBytes('0x9f6f7a3ac7b0a0ac0f8ba2fd3a2a5f0d0c9d4c2a0b3c1a9f8e7d6c5b4a392817');
const WALLET = hexToBytes('0xd4efed324fb13be5bd68d5a0bcaf00315a09a014e746cee137403cbe629a76d8');
const SIGNATURE = hexToBytes(
  '0x6a0be12a8e1fbb02512977f6a826798603cf0d0f8e8941c48369eb0c671d483c251a6dee6433c5cf2722a569684bc9cce30537f00d4fe5318b04a8238d6bc808',
);
const ROOT =
  '0x7d48258e978b4d0632f48359e4d0f5eceece42249f8bc6b72af090f6f87c4ce1ec11b526d2259084c6679f8f13a3406fe54e12b9efff84db4bea0164b22ddfbe';

const text = stringToBytes(KEY_ROOT_MESSAGE);
const root = (over: Partial<Parameters<typeof keyRootFromSolanaSignature>[0]> = {}) =>
  keyRootFromSolanaSignature({ wallet: WALLET, signature: SIGNATURE, ...over });

/** The group order, little-endian added to s: the same signature written another way. */
const ORDER = 2n ** 252n + 27742317777372353535851937790883648493n;
const withOrderAdded = (signature: Uint8Array) => {
  let s = 0n;
  for (let i = 63; i >= 32; i--) s = (s << 8n) | BigInt(signature[i]!);
  s += ORDER;
  const twin = signature.slice();
  for (let i = 32; i < 64; i++, s >>= 8n) twin[i] = Number(s & 0xffn);
  return twin;
};

describe('the key root of a wallet with only a Solana account', () => {
  it('is the hash of its signature, apart from the roots of the other wallets', () => {
    expect(toHex(root())).toBe(ROOT);
  });

  it('never equals the root the same 64 bytes would give as an EVM signature', () => {
    const asEvm = new Uint8Array(65);
    asEvm.set(SIGNATURE);
    asEvm[64] = 27;
    expect(toHex(keyRootFromSignature(asEvm))).not.toBe(toHex(root()));
  });

  it('is refused for another account or another text', () => {
    const other = ed25519.utils.randomPrivateKey();
    expect(() => root({ wallet: ed25519.getPublicKey(other) })).toThrow(/not from the connected/);
    expect(() =>
      root({
        wallet: ed25519.getPublicKey(SEED),
        signature: ed25519.sign(stringToBytes(`${KEY_ROOT_MESSAGE} `), SEED),
      }),
    ).toThrow(/not from the connected/);
  });

  it('is refused when the same signature is written another way', () => {
    expect(() => root({ signature: withOrderAdded(SIGNATURE) })).toThrow(/not from the connected/);
  });

  it('is refused for a key anyone can sign with, or a signature of another length', () => {
    // The neutral point as the key, with R neutral and s zero: it fits every message.
    const neutral = new Uint8Array(32);
    neutral[0] = 1;
    const empty = new Uint8Array(64);
    empty[0] = 1;
    expect(() => root({ wallet: neutral, signature: empty })).toThrow(/not from the connected/);
    expect(() => root({ signature: SIGNATURE.slice(0, 63) })).toThrow(/64 bytes/);
    expect(() => root({ wallet: WALLET.slice(0, 31) })).toThrow(/not from the connected/);
  });

  it('is what a wallet that signs the text gives', () => {
    const signature = ed25519.sign(text, SEED);
    expect(root({ wallet: ed25519.getPublicKey(SEED), signature })).toHaveLength(64);
  });
});
