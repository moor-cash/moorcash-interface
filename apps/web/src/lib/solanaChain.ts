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
  usdc: SolanaAddress;
  /** The fixed-price exchange swaps go through, and what it pays for one SOL. Null: no Private Swap. */
  exchange: { program: SolanaAddress; usdcPerSol: number } | null;
};

/** Moor's number for the real network. Every other one is play money. */
export const SOLANA_MAINNET = 101;

const env = import.meta.env;

const key = (value: unknown): SolanaAddress | null =>
  typeof value === 'string' && /^0x[0-9a-f]{64}$/.test(value) ? (value as SolanaAddress) : null;

function read(): SolanaChain | null {
  const [program, pool, usdc] = [
    env.VITE_MOOR_SOLANA_PROGRAM,
    env.VITE_MOOR_SOLANA_POOL,
    env.VITE_MOOR_SOLANA_USDC,
  ].map(key);
  if (!program || !pool || !usdc) return null;
  const exchange = key(env.VITE_MOOR_SOLANA_EXCHANGE);
  return {
    rpcs: String(env.VITE_MOOR_SOLANA_RPC || 'http://127.0.0.1:8899').split(','),
    chainId: Number(env.VITE_MOOR_SOLANA_CHAIN_ID || 104),
    program,
    pool,
    relayerUrl: String(env.VITE_MOOR_SOLANA_RELAYER_URL || 'http://127.0.0.1:8790'),
    usdc,
    exchange: exchange && {
      program: exchange,
      usdcPerSol: Number(env.VITE_MOOR_SOLANA_USDC_PER_SOL || 60),
    },
  };
}

export const SOLANA_CHAIN: SolanaChain | null = import.meta.env.DEV ? read() : null;
