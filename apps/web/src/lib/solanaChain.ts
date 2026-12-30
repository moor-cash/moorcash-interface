import { LISTED_TOKENS, type ListedToken } from '@moor/shielded/solana-tokens';
import type { SolanaAddress } from '@moor/shielded/solana';

/**
 * Dev only: a Moor Pool on Solana (ADR-0068), set up on this computer by the script that starts the trial, which writes
 * these values to .env.development.local. Always null in a production build, so Solana never shows there.
 *
 * Solana addresses are their 32 bytes in hex throughout the app, like every other address; base58 is for what a person or
 * a wallet sees.
 */
export type SolanaChain = {
  /** The first is asked, the others when it refuses or stays silent. */
  rpcs: readonly string[];
  /** 104 on this computer: Moor's own number, since Solana has none. */
  chainId: number;
  program: SolanaAddress;
  pool: SolanaAddress;
  relayerUrl: string;
  /** What can be held and swapped here besides SOL, USDC first. Swaps go through the pools each one names. */
  tokens: readonly ListedToken[];
  /**
   * The table on the chain with the addresses swaps name again and again. A swap through two pools that a wallet sends
   * itself only has room with it.
   */
  table: SolanaAddress | null;
  /** With play money: the exchange swaps go through instead, and what it always pays for one SOL. */
  exchange: { program: SolanaAddress; usdcPerSol: number } | null;
};

/** Moor's number for the real network. Every other one is play money. */
export const SOLANA_MAINNET = 101;

const env = import.meta.env;

type Key = SolanaAddress | null;
const key = (value: unknown): Key =>
  typeof value === 'string' && /^0x[0-9a-f]{64}$/.test(value) ? (value as SolanaAddress) : null;

/** A chain with play money has a USDC of its own, and none of the pools. */
function tokensWith(usdc: Key): readonly ListedToken[] {
  const real = LISTED_TOKENS[0]!;
  return !usdc || usdc === real.mint ? LISTED_TOKENS : [{ ...real, mint: usdc, pools: [] }];
}

function read(): SolanaChain | null {
  const [program, pool, usdc, exchange, table] = [
    env.VITE_MOOR_SOLANA_PROGRAM,
    env.VITE_MOOR_SOLANA_POOL,
    env.VITE_MOOR_SOLANA_USDC,
    env.VITE_MOOR_SOLANA_EXCHANGE,
    env.VITE_MOOR_SOLANA_TABLE,
  ].map(key) as [Key, Key, Key, Key, Key];
  if (!program || !pool) return null;
  return {
    rpcs: String(env.VITE_MOOR_SOLANA_RPC || 'http://127.0.0.1:8899').split(','),
    chainId: Number(env.VITE_MOOR_SOLANA_CHAIN_ID || 104),
    program,
    pool,
    relayerUrl: String(env.VITE_MOOR_SOLANA_RELAYER_URL || 'http://127.0.0.1:8790'),
    tokens: tokensWith(usdc),
    table,
    exchange: exchange && {
      program: exchange,
      usdcPerSol: Number(env.VITE_MOOR_SOLANA_USDC_PER_SOL || 60),
    },
  };
}

export const SOLANA_CHAIN: SolanaChain | null = import.meta.env.DEV ? read() : null;
