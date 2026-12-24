import { describe, expect, it } from 'vitest';
import { decodeAddress, deriveShieldedKeys, evmChain, isOwnAddress } from '@moor/shielded';
import { mainAddressOf } from '../src/private/mainAddress';

const chain = evmChain(4663n);
const keysOf = (seed: number) => deriveShieldedKeys(new Uint8Array(64).fill(seed), chain);

describe('main Moor address', () => {
  it('is the same every time for the same keys', () => {
    expect(mainAddressOf(keysOf(7))).toBe(mainAddressOf(keysOf(7)));
  });

  it('belongs to the keys it came from', () => {
    const keys = keysOf(7);
    expect(isOwnAddress(keys, decodeAddress(mainAddressOf(keys)))).toBe(true);
  });

  it('differs between wallets', () => {
    expect(mainAddressOf(keysOf(7))).not.toBe(mainAddressOf(keysOf(8)));
  });
});
