import { describe, expect, it } from 'vitest';

import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM, WRAPPED_SOL } from '../src/solana/address';
import { LISTED_TOKENS } from '../src/solana/listed';

const usdc = LISTED_TOKENS[0]!;

describe('the tokens listed on Solana', () => {
  it('starts with USDC, the other token most pools are against', () => {
    expect(usdc.symbol).toBe('USDC');
  });

  it('names every token and every pool once', () => {
    const symbols = LISTED_TOKENS.map((t) => t.symbol);
    const mints = LISTED_TOKENS.map((t) => t.mint);
    const pools = LISTED_TOKENS.flatMap((t) => t.pools.map((p) => p.address));
    for (const list of [symbols, mints, pools]) expect(new Set(list).size).toBe(list.length);
    expect(mints).not.toContain(WRAPPED_SOL);
  });

  it('has whole addresses, and one of the two token programs', () => {
    for (const { mint, pools, tokenProgram } of LISTED_TOKENS) {
      for (const address of [mint, ...pools.map((p) => p.address)])
        expect(address).toMatch(/^0x[0-9a-f]{64}$/);
      expect([TOKEN_PROGRAM, TOKEN_2022_PROGRAM]).toContain(tokenProgram);
      expect(pools.length).toBeGreaterThan(0);
    }
  });
});
