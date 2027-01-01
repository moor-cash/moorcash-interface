import { getAddress, isAddress, type Address, type Hex } from 'viem';

/** What a chain needs for swaps between it and the others (ADR-0072). Fixed at build time. */
export type CrossingsAt<Token extends Hex = Address> = {
  /** MoorAccounts, which has one address on every EVM chain. */
  accounts: Address;
  /** The coin every bridge takes on this chain. */
  stable: Token;
  /** Moor's server that asks the bridges for their prices. */
  prices: string;
};

const { DEV, VITE_MOOR_ACCOUNTS, VITE_MOOR_QUOTES_URL } = import.meta.env;
/** On this computer it runs without a certificate. */
const ADDRESS = DEV ? /^https?:\/\/\S+$/ : /^https:\/\/\S+$/;

export const crossingsAt = <Token extends Hex>(stable: Token | null): CrossingsAt<Token> | null => {
  const accounts = VITE_MOOR_ACCOUNTS?.trim() ?? '';
  const prices = VITE_MOOR_QUOTES_URL?.trim() ?? '';
  return stable && isAddress(accounts) && ADDRESS.test(prices)
    ? { accounts: getAddress(accounts), stable, prices: prices.replace(/\/+$/, '') }
    : null;
};

/** Whether this build has swaps between chains at all. */
export const SWAPS_BETWEEN_CHAINS = crossingsAt('0x') !== null;
