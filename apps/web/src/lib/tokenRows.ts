import { tokenAddressText } from './addressText';
import { chainOf, type ChainId, type Token } from './market';

/**
 * How close a token is to what was typed, 0 the closest: its symbol, a symbol starting with it, a word of its name
 * starting with it, then anywhere in either. The name its row shows ("Base USDC") counts too. Null when it does not
 * match.
 */
export function matchOf(token: Token, query: string, shown = token.name): number | null {
  if (!query) return 0;
  const symbol = token.symbol.toLowerCase();
  const names = [token.name.toLowerCase(), shown.toLowerCase()];
  if (symbol === query) return 0;
  if (symbol.startsWith(query)) return 1;
  if (names.some((name) => name.startsWith(query) || name.includes(` ${query}`))) return 2;
  return [symbol, ...names].some((text) => text.includes(query)) ? 3 : null;
}

/**
 * What a row is called. A token that is on several networks at once goes by its network ("Base USDC"), so no two rows
 * read the same, and ETH does everywhere but on its own chain.
 */
export function rowName(chain: ChainId, token: Token, repeated: boolean): string {
  if (token.custom) return token.custom.name;
  const home = token.symbol === 'ETH' && chain === 'ethereum';
  if (home || !(repeated || token.symbol === 'ETH')) return token.name;
  return `${chainOf(chain).name.replace(/ Chain$/, '')} ${token.symbol}`;
}

/** The contract as a row shows it: enough of both ends to tell a copy from the real one. */
export const shortAddress = (address: string) => {
  const a = tokenAddressText(address);
  return `${a.slice(0, 6)}...${a.slice(-4)}`;
};

/** A symbol for the token button, which has room for eight characters beside the amount on a phone. */
export const buttonSymbol = (symbol: string) =>
  symbol.length > 8 ? `${symbol.slice(0, 7)}…` : symbol;
