import { describe, expect, it } from 'vitest';

import { tokenInfo, type ChainId } from '../src/lib/market';
import { groupTokens, type Listed } from '../src/lib/tokenGroups';

const row = (chain: ChainId, symbol: string): Listed => ({ chain, token: tokenInfo(symbol) });
const volumes: Record<string, number> = {
  'base:USDC': 500,
  'ethereum:USDC': 900,
  'robinhood:ETH': 100,
  'base:ETH': 1_000,
};
const traded = (r: Listed) => volumes[`${r.chain}:${r.token.symbol}`];

describe('one row per token', () => {
  const rows = [
    row('robinhood', 'ETH'),
    row('robinhood', 'USDG'),
    row('base', 'ETH'),
    row('base', 'USDC'),
    row('ethereum', 'USDC'),
  ];

  it('orders tokens by what they traded on every network together', () => {
    expect(groupTokens(rows, 'robinhood', traded).map((g) => g.token.symbol)).toEqual([
      'USDC',
      'ETH',
      'USDG',
    ]);
  });

  it('leads with the current network, however little it traded', () => {
    const eth = groupTokens(rows, 'robinhood', traded).find((g) => g.token.symbol === 'ETH')!;
    expect(eth.chain).toBe('robinhood');
    expect(eth.nets).toEqual(['robinhood', 'base']);
  });

  it('leads with the busiest network when the current one lacks the token', () => {
    const usdc = groupTokens(rows, 'robinhood', traded).find((g) => g.token.symbol === 'USDC')!;
    expect(usdc.chain).toBe('ethereum');
    expect(usdc.nets).toEqual(['ethereum', 'base']);
  });

  it('keeps the listed order while no volume is known', () => {
    const order = groupTokens(rows, 'base', () => undefined).map((g) => g.token.symbol);
    expect(order).toEqual(['ETH', 'USDG', 'USDC']);
  });
});
