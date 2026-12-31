import { describe, expect, it } from 'vitest';

import { tokenInfo } from '../src/lib/market';
import { buttonSymbol, matchOf, rowName } from '../src/lib/tokenRows';

describe('what a token row is called', () => {
  it('names the network when the token is on several', () => {
    expect(rowName('base', tokenInfo('USDC'), true)).toBe('Base USDC');
    expect(rowName('bnb', tokenInfo('USDT'), true)).toBe('BNB USDT');
    expect(rowName('robinhood', tokenInfo('ETH'), true)).toBe('Robinhood ETH');
  });

  it('keeps the plain name where nothing else shares it', () => {
    expect(rowName('ethereum', tokenInfo('ETH'), true)).toBe('Ethereum');
    expect(rowName('base', tokenInfo('USDC'), false)).toBe('USD Coin');
    expect(rowName('base', tokenInfo('ETH'), false)).toBe('Base ETH');
  });
});

describe('how close a token is to a search', () => {
  it('puts the symbol first, then its start, then the name, then the rest', () => {
    expect(matchOf(tokenInfo('AMD'), 'amd')).toBe(0);
    expect(matchOf(tokenInfo('AAPL'), 'a')).toBe(1);
    expect(matchOf(tokenInfo('GOOGL'), 'a')).toBe(2);
    expect(matchOf(tokenInfo('NVDA'), 'a')).toBe(3);
    expect(matchOf(tokenInfo('NVDA'), 'xyz')).toBeNull();
    expect(matchOf(tokenInfo('NVDA'), '')).toBe(0);
  });

  it('finds a token by the name its row shows', () => {
    expect(matchOf(tokenInfo('USDC'), 'base usdc', 'Base USDC')).toBe(2);
    expect(matchOf(tokenInfo('USDC'), 'base')).toBeNull();
  });
});

describe('token button', () => {
  it('shows a short symbol whole and trims a long one', () => {
    expect(buttonSymbol('GOOGL')).toBe('GOOGL');
    expect(buttonSymbol('FARTCOIN')).toBe('FARTCOIN');
    expect(buttonSymbol('AVERYLONGS')).toBe('AVERYLO…');
  });
});
