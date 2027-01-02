import { beforeEach, describe, expect, it, vi } from 'vitest';

const POOL = '0x00000000333a85a114daE0eC29c4A626caEcd1bd';
vi.mock('../src/lib/poolChains', async (original) => ({
  ...(await original<object>()),
  poolChain: (id: string) => (id === 'robinhood' ? { id, pool: POOL } : null),
}));

import { NETWORKS } from '../src/lib/onchain';
import { addCustomToken } from '../src/lib/tokens';
import { walletWriting } from '../src/lib/walletAddress';

const WALLET = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const USDG = NETWORKS.robinhood.tokens.USDG!.address;
const ADDED = '0x5cc5e64ab764a0f1e97f23984e20fd4528826c79';

describe('a wallet to be paid', () => {
  const { problem, problems } = walletWriting('robinhood');
  beforeEach(() => localStorage.clear());

  it('takes any wallet', () => {
    expect(problem(WALLET)).toBeNull();
    expect(problem(WALLET.toLowerCase())).toBeNull();
  });

  it('refuses a token of the network, since what is sent to its contract is lost', () => {
    for (const address of [USDG, USDG.toLowerCase()]) {
      expect(problem(address)).toMatch(/address of a token/);
      expect(problems).toContain(problem(address));
    }
    // On a network where nothing is known to be at that address it is a wallet like any other.
    expect(walletWriting('base').problem(USDG)).toBeNull();
  });

  it('refuses a token added by its address', () => {
    expect(problem(ADDED)).toBeNull();
    addCustomToken('robinhood', {
      ...{ address: ADDED, label: 'CAT', symbol: 'CAT', name: 'Cat', decimals: 18 },
    });
    expect(problem(ADDED)).toMatch(/address of a token/);
  });

  it('refuses the Pool itself', () => {
    expect(problem(POOL)).toMatch(/a Moor contract/);
    expect(problems).toContain(problem(POOL));
  });
});
