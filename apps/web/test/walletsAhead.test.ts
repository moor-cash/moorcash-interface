import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Eip1193 } from '../src/lib/onchain';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('a release that connects Solana wallets before anything on Solana is open', () => {
  it('offers them, and says that no swap goes there yet', async () => {
    vi.stubEnv('VITE_MOOR_SOLANA_WALLETS', 'on');
    vi.resetModules();
    const { SOLANA_IN_USE, SWAPS_TO_SOLANA } = await import('../src/lib/poolChains');
    expect({ SOLANA_IN_USE, SWAPS_TO_SOLANA }).toEqual({
      SOLANA_IN_USE: true,
      SWAPS_TO_SOLANA: false,
    });
  });

  it('does not offer them without being told to', async () => {
    vi.resetModules();
    expect((await import('../src/lib/poolChains')).SOLANA_IN_USE).toBe(false);
  });

  it('can leave the deposit in two steps, and then asks the wallet nothing about it', async () => {
    vi.stubEnv('VITE_MOOR_ONE_CONFIRMATION', 'off');
    vi.resetModules();
    const { sendsTogether } = await import('../src/private/oneConfirmation');
    const request = vi.fn(() => Promise.resolve({ '0x1': { atomic: { status: 'supported' } } }));
    const wallet = { request } as unknown as Eip1193;
    expect(await sendsTogether(wallet, `0x${'11'.repeat(20)}`, 1)).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
});
