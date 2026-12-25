import { describe, expect, it } from 'vitest';
import { keyRootChainId } from '../src/private/keyRootChain';

describe('where a chain keeps its key root', () => {
  it('is one place for every live chain, so one signature opens them all', () => {
    for (const chain of [
      { id: 'bnb', chainId: 56 },
      { id: 'base', chainId: 8453 },
      { id: 'robinhood', chainId: 4663 },
    ] as const) {
      expect(keyRootChainId(chain)).toBe(4663);
    }
  });

  it('is a place of its own for the local dev chain', () => {
    expect(keyRootChainId({ id: 'local', chainId: 31337 })).toBe(31337);
  });
});
