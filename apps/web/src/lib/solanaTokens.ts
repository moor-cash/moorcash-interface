import type { TokenCategory } from './robinhoodTokens';

/** What each token Moor lists on Solana is, for its tag in the token picker. The list itself is the library's. */
export const SOLANA_CATEGORIES: Readonly<Record<string, TokenCategory>> = {
  USDC: 'Stablecoins',
  USDT: 'Stablecoins',
  USD1: 'Stablecoins',
  EURC: 'Stablecoins',
  WBTC: 'Majors',
  JitoSOL: 'DeFi',
  JUP: 'DeFi',
  RAY: 'DeFi',
  PUMP: 'DeFi',
  PYTH: 'DeFi',
  WIF: 'Memes',
  TRUMP: 'Memes',
};
