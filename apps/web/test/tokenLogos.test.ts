import { LISTED_TOKENS } from '@moor/shielded/solana-tokens';
import { describe, expect, it } from 'vitest';

import { TOKENS } from '../src/lib/market';
import { tokenTone } from '../src/lib/tokenTone';

const files = Object.keys(import.meta.glob('../public/logos/tokens/*.webp', { query: '?url' }));

/** SOL is drawn in the app from the mark in Solana's brand kit. */
const listed = [...new Set([...TOKENS, ...LISTED_TOKENS].map((t) => t.symbol))].filter(
  (symbol) => symbol !== 'SOL',
);

describe('every token Moor lists', () => {
  it.each(listed)('%s has its logo in the app, and its colour in the ring', (symbol) => {
    expect(files).toContain(`../public/logos/tokens/${symbol.toLowerCase()}.webp`);
    expect(tokenTone(symbol)).toMatch(/^#[0-9a-f]{6}$/);
  });
});
