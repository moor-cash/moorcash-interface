import { describe, expect, it } from 'vitest';
import { keyRootChainOf } from '../src/private/keyRootChain';

describe('key-root chain', () => {
  it('signs the Robinhood Chain message for every live chain', () => {
    for (const chain of [
      { id: 'bnb', chainId: 56, name: 'BNB Chain', native: 'BNB' },
      { id: 'base', chainId: 8453, name: 'Base', native: 'ETH' },
      { id: 'robinhood', chainId: 4663, name: 'Robinhood Chain', native: 'ETH' },
    ] as const) {
      expect(keyRootChainOf(chain)).toMatchObject({ id: 'robinhood', chainId: 4663 });
    }
  });

  it('keeps the local dev chain on its own message', () => {
    const local = { id: 'local', chainId: 31337, name: 'Local', native: 'ETH' } as const;
    expect(keyRootChainOf(local)).toEqual(local);
  });
});
