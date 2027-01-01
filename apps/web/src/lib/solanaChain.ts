import { LISTED_TOKENS, type ListedToken } from '@moor/shielded/solana-tokens';
import type { SolanaAddress } from '@moor/shielded/solana';
import type { SplitFile } from '@moor/shielded';
import { crossingsAt, type CrossingsAt } from './crossingsAt';
import { DEV_PROVING, RELEASED_PROVING } from './proving';

/**
 * The Moor Pool on Solana (ADR-0068). A release has it once the build names the program and the pool (.env.example); on
 * this computer the script that starts the trial writes play-money values to .env.development.local.
 *
 * Solana addresses are their 32 bytes in hex throughout the app, like every other address; base58 is for what a person or
 * a wallet sees.
 */
export type SolanaChain = {
  /** The first is asked, the others when it refuses or stays silent. */
  rpcs: readonly string[];
  /** One that keeps every transaction, for those the others have thrown away. It is slow, so only for them. */
  archive: string | null;
  /** The user chose the node in Settings, so nobody else is asked, not even for the history. */
  isOwnNode?: boolean;
  /** 104 on this computer: Moor's own number, since Solana has none. */
  chainId: number;
  program: SolanaAddress;
  pool: SolanaAddress;
  /** Empty when there is none, and the wallet sends everything itself. */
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
  proving: { wasm: string | SplitFile; zkey: string | SplitFile };
  /** Null keeps every swap on this chain. */
  crossings: CrossingsAt<SolanaAddress> | null;
};

/** Moor's number for the real network. Every other one is play money. */
export const SOLANA_MAINNET = 101;

/**
 * Measured on 2026-12-31, from a page and without a key. All three answer in 0.1 to 0.25 seconds, but keep a day of
 * transactions at most (the first one 1.1 days). The archive has them from the first block on, takes up to two seconds
 * and answers about one a second.
 */
const NODES = [
  'https://solana-rpc.publicnode.com',
  'https://solana-rpc.blockreq.com/v1/rpc/public',
  'https://solana.api.pocket.network',
];
const ARCHIVE = 'https://xrpc.sh/rpc/solana';

const env = import.meta.env;

type Key = SolanaAddress | null;
const key = (value: unknown): Key =>
  typeof value === 'string' && /^0x[0-9a-f]{64}$/.test(value) ? (value as SolanaAddress) : null;

/** A chain with play money has a USDC of its own, and none of the pools. */
function tokensWith(usdc: Key): readonly ListedToken[] {
  const real = LISTED_TOKENS[0]!;
  return !usdc || usdc === real.mint ? LISTED_TOKENS : [{ ...real, mint: usdc, pools: [] }];
}

function released(): SolanaChain | null {
  const program = key(env.VITE_MOOR_SOLANA_PROGRAM);
  const pool = key(env.VITE_MOOR_SOLANA_POOL);
  if (!program || !pool || !RELEASED_PROVING) return null;
  const relayer = String(env.VITE_MOOR_SOLANA_RELAYER_URL ?? '').replace(/\/+$/, '');
  return {
    ...{ rpcs: NODES, archive: ARCHIVE, chainId: SOLANA_MAINNET, program, pool },
    relayerUrl: relayer.startsWith('https://') ? relayer : '',
    tokens: LISTED_TOKENS,
    table: key(env.VITE_MOOR_SOLANA_TABLE),
    exchange: null,
    proving: RELEASED_PROVING,
    crossings: crossingsAt(LISTED_TOKENS[0]!.mint),
  };
}

function onThisComputer(): SolanaChain | null {
  const [program, pool, usdc, exchange, table] = [
    env.VITE_MOOR_SOLANA_PROGRAM,
    env.VITE_MOOR_SOLANA_POOL,
    env.VITE_MOOR_SOLANA_USDC,
    env.VITE_MOOR_SOLANA_EXCHANGE,
    env.VITE_MOOR_SOLANA_TABLE,
  ].map(key) as [Key, Key, Key, Key, Key];
  if (!program || !pool) return null;
  const tokens = tokensWith(usdc);
  return {
    rpcs: String(env.VITE_MOOR_SOLANA_RPC || 'http://127.0.0.1:8899').split(','),
    archive: null,
    chainId: Number(env.VITE_MOOR_SOLANA_CHAIN_ID || 104),
    program,
    pool,
    relayerUrl: String(env.VITE_MOOR_SOLANA_RELAYER_URL || 'http://127.0.0.1:8790'),
    tokens,
    table,
    exchange: exchange && {
      program: exchange,
      usdcPerSol: Number(env.VITE_MOOR_SOLANA_USDC_PER_SOL || 60),
    },
    proving: DEV_PROVING,
    crossings: crossingsAt(tokens[0]!.mint),
  };
}

export const SOLANA_CHAIN: SolanaChain | null = import.meta.env.DEV ? onThisComputer() : released();
