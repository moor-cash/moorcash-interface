/** What a token is, shown as a tag on its row in the token picker. */
export type TokenCategory = 'Majors' | 'Stablecoins' | 'Stocks' | 'ETFs' | 'DeFi' | 'Memes';

/**
 * The tokens Moor lists on Robinhood Chain besides ETH and USDG, most traded first. Each one is on Uniswap's default
 * token list, traded over $600,000 in the day it was picked, and lost under 5% on a $500 round trip (2026-12-22).
 * Every address was checked onchain: symbol, decimals and, for stocks and funds, Robinhood's own token code. Any other
 * token is added by pasting its address.
 */
export const ROBINHOOD_TOKENS = [
  {
    symbol: 'NVDA',
    name: 'NVIDIA',
    category: 'Stocks',
    address: '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC',
    decimals: 18,
  },
  {
    symbol: 'SPY',
    name: 'SPDR S&P 500 ETF',
    category: 'ETFs',
    address: '0x117cc2133c37B721F49dE2A7a74833232B3B4C0C',
    decimals: 18,
  },
  {
    symbol: 'SPCX',
    name: 'SpaceX',
    category: 'Stocks',
    address: '0x4a0E65A3EcceC6dBe60AE065F2e7bb85Fae35eEa',
    decimals: 18,
  },
  {
    symbol: 'PONS',
    name: 'Pons',
    category: 'DeFi',
    address: '0x39dBED3a2bd333467115dE45665cC57F813C4571',
    decimals: 18,
  },
  {
    symbol: 'GOOGL',
    name: 'Alphabet Class A',
    category: 'Stocks',
    address: '0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3',
    decimals: 18,
  },
  {
    symbol: 'META',
    name: 'Meta Platforms',
    category: 'Stocks',
    address: '0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35',
    decimals: 18,
  },
  {
    symbol: 'AAPL',
    name: 'Apple',
    category: 'Stocks',
    address: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',
    decimals: 18,
  },
  {
    symbol: 'QQQ',
    name: 'Invesco QQQ',
    category: 'ETFs',
    address: '0xD5f3879160bc7c32ebb4dC785F8a4F505888de68',
    decimals: 18,
  },
  {
    symbol: 'TSLA',
    name: 'Tesla',
    category: 'Stocks',
    address: '0x322F0929c4625eD5bAd873c95208D54E1c003b2d',
    decimals: 18,
  },
  {
    symbol: 'CASHCAT',
    name: 'Cash Cat',
    category: 'Memes',
    address: '0x020bfC650A365f8BB26819deAAbF3E21291018b4',
    decimals: 18,
  },
  {
    symbol: 'cbBTC',
    name: 'Coinbase Wrapped BTC',
    category: 'Majors',
    address: '0xCEC185eB182c47d1bA1EFc84e6959e18cd620Be4',
    decimals: 8,
  },
  {
    symbol: 'CRCL',
    name: 'Circle Internet Group',
    category: 'Stocks',
    address: '0xdF0992E440dD0be65BD8439b609d6D4366bf1CB5',
    decimals: 18,
  },
  {
    symbol: 'GLD',
    name: 'SPDR Gold Shares',
    category: 'ETFs',
    address: '0xC9a981FEE1F9DEc688bb123ccDeCc63D0deBFC4e',
    decimals: 18,
  },
  {
    symbol: 'MSTR',
    name: 'Strategy',
    category: 'Stocks',
    address: '0xec262a75e413fAfD0dF80480274532C79D42da09',
    decimals: 18,
  },
  {
    symbol: 'AMD',
    name: 'AMD',
    category: 'Stocks',
    address: '0x86923f96303D656E4aa86D9d42D1e57ad2023fdC',
    decimals: 18,
  },
  {
    symbol: 'COIN',
    name: 'Coinbase',
    category: 'Stocks',
    address: '0x6330D8C3178a418788dF01a47479c0ce7CCF450b',
    decimals: 18,
  },
  {
    symbol: 'AMC',
    name: 'AMC Entertainment',
    category: 'Stocks',
    address: '0x05a3d1Cd21d0C88145E82600E62e7E496e0F222B',
    decimals: 18,
  },
] as const satisfies readonly {
  symbol: string;
  name: string;
  category: TokenCategory;
  address: `0x${string}`;
  decimals: number;
}[];

export type RobinhoodSymbol = (typeof ROBINHOOD_TOKENS)[number]['symbol'];

/** The same tokens keyed by symbol, as NETWORKS lists a chain's tokens. */
export const ROBINHOOD_TOKEN_MAP = Object.fromEntries(
  ROBINHOOD_TOKENS.map(({ symbol, address, decimals }) => [symbol, { address, decimals }]),
);
