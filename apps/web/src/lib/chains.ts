import type { Symbol } from './market';

export type ChainId = 'base' | 'robinhood' | 'ethereum' | 'bnb' | 'local';

export type Chain = { id: ChainId; name: string; short: string; native: Symbol; color: string };

/**
 * Moor's four chains, each its own pool and its own anonymity set; the native coin pays gas there.
 * Robinhood Chain comes first because Moor launches there (ADR-0032 R2, ADR-0042). Naming a chain here is not a claim that Moor runs on it.
 */
export const CHAINS: Chain[] = [
  { id: 'robinhood', name: 'Robinhood Chain', short: 'RH', native: 'ETH', color: '#2a2f2c' },
  { id: 'base', name: 'Base', short: 'BASE', native: 'ETH', color: '#0052ff' },
  { id: 'ethereum', name: 'Ethereum', short: 'ETH', native: 'ETH', color: '#627eea' },
  { id: 'bnb', name: 'BNB Chain', short: 'BNB', native: 'BNB', color: '#f0b90b' },
];
