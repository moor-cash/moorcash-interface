import { LISTED_TOKENS } from '@moor/shielded/solana-tokens';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const key = (digit: string) => `0x${digit.repeat(64)}`;
const usdc = LISTED_TOKENS[0]!;

/** The app as it is on a build that knows this pool. */
async function appWith(usdcOfChain?: string) {
  vi.stubEnv('VITE_MOOR_SOLANA_PROGRAM', key('1'));
  vi.stubEnv('VITE_MOOR_SOLANA_POOL', key('2'));
  vi.stubEnv('VITE_MOOR_SOLANA_USDC', usdcOfChain ?? '');
  const { SOLANA_CHAIN } = await import('../src/lib/solanaChain');
  const { tokensFor, tokenInfo } = await import('../src/lib/market');
  const { NETWORKS } = await import('../src/lib/onchain');
  const { PRICE_IDS } = await import('../src/lib/prices');
  return { SOLANA_CHAIN, tokensFor, tokenInfo, NETWORKS, PRICE_IDS };
}

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
});

describe('the tokens of a Solana chain', () => {
  it('are the listed ones, SOL first, where the real USDC is', async () => {
    for (const named of [undefined, usdc.mint]) {
      vi.resetModules();
      const { SOLANA_CHAIN, tokensFor, NETWORKS } = await appWith(named);
      expect(SOLANA_CHAIN!.tokens).toEqual(LISTED_TOKENS);
      expect(tokensFor('solana').map((t) => t.symbol)).toEqual([
        'SOL',
        ...LISTED_TOKENS.map((t) => t.symbol),
      ]);
      expect(NETWORKS.solana.tokens.WIF).toMatchObject({ decimals: 6 });
    }
  });

  it('are only its own USDC, without a pool, on a chain with play money', async () => {
    const { SOLANA_CHAIN, tokensFor } = await appWith(key('3'));
    expect(SOLANA_CHAIN!.tokens).toEqual([{ ...usdc, mint: key('3'), pools: [] }]);
    expect(tokensFor('solana').map((t) => t.symbol)).toEqual(['SOL', 'USDC']);
  });

  it('each have a name, a tag and a price of their own', async () => {
    const { tokenInfo, PRICE_IDS } = await appWith();
    for (const { symbol, base58 } of LISTED_TOKENS) {
      expect(tokenInfo(symbol)).toMatchObject({
        name: expect.stringMatching(/../) as string,
        category: expect.any(String) as string,
      });
      // A coin that is on other networks too has one price for all of them.
      const id = (PRICE_IDS as Record<string, string>)[symbol];
      if (['USDC', 'USDT', 'WBTC'].includes(symbol)) expect(id).toMatch(/^ethereum:/);
      else expect(id).toBe(`solana:${base58}`);
    }
  });
});
