import type { SplitFile } from '@moor/shielded';

import type { ChainId, Symbol } from './market';
import { LOCAL_CHAIN, type LocalChain } from './localChain';
import { NETWORKS } from './onchain';
import { provingFiles } from './provingFiles';
import { ROBINHOOD_TOKENS } from './robinhoodTokens';
import { ROBINHOOD_UNISWAP } from './robinhoodVenues';

/**
 * Everything the private engine needs about one deployed Moor pool. A chain is live (its Deposit, Send, Withdraw and
 * Swap buttons work) exactly when it has one of these: the dev-only local chain from `pnpm dev:chain`, and Robinhood
 * Chain once its pool address, deployment block and the ceremony's proving files are set at build time (ADR-0042).
 */
export type PoolToken = { symbol: Symbol; address: `0x${string}`; decimals: number };

export type SwapVenue =
  /** The local chain's TEST-ONLY fixed-price router, which quotes through its own `quote`. */
  | { kind: 'test'; router: `0x${string}`; weth: `0x${string}` }
  /**
   * The pool's SwapAdapter over Uniswap v2, v3 and hook-less v4 (ADR-0047), quoted on chain through v2's Router02,
   * v3's QuoterV2 and v4's V4Quoter (route.ts).
   */
  | {
      kind: 'uniswap';
      weth: `0x${string}`;
      quoter: `0x${string}`;
      v2Router: `0x${string}`;
      v4Quoter: `0x${string}`;
      /** Uniswap's SwapRouter02, which trades the leg of a swap that also pays the relayer (feeRoute.ts). */
      swapRouter: `0x${string}`;
      /** Launchpad routes (launchpads.ts): Pons V2, reached on its curve or, once graduated, through these two. */
      universalRouter: `0x${string}`;
      permit2: `0x${string}`;
      pons: { factory: `0x${string}`; hook: `0x${string}` };
    };

export type PoolChain = {
  id: ChainId;
  name: string;
  chainId: number;
  /** The default RPC; Settings may replace it for the same chain. */
  rpc: string;
  pool: `0x${string}`;
  /** The pool's deployment block: the scan starts there. */
  fromBlock: bigint;
  /** ERC-20 assets the pool holds; the native coin is always there too. */
  tokens: PoolToken[];
  /** This chain's own RelayerRegistry; null reads relayers from the shared one on Robinhood Chain. */
  registry: `0x${string}` | null;
  /**
   * The relay router's FeeForwarder, which lets a relayer be paid out of the amount (ADR-0049). Fixed at build time like
   * the pool: withdrawals go to addresses worked out from it, so an RPC must not be the one to name it. Null keeps
   * relayer fees on private ETH notes.
   */
  feeForwarder: `0x${string}` | null;
  swap: SwapVenue | null;
  /** The circuit's witness generator and the ceremony's final proving key. */
  proving: { wasm: string | SplitFile; zkey: string | SplitFile };
  /** Blocks the scan stays behind the head, so a reorg cannot undo a page it saved. */
  confirmations: bigint;
  /** Blocks per eth_getLogs request. */
  pageSize: bigint;
};

const env = import.meta.env;
const address = (v: unknown) =>
  typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v.trim())
    ? (v.trim() as `0x${string}`)
    : null;
const block = (v: unknown) =>
  typeof v === 'string' && /^\d+$/.test(v.trim()) ? BigInt(v.trim()) : null;

/** Where the proving files are served, without a trailing slash: a folder of this site or another https host. */
const provingBase = (() => {
  const v = env.VITE_MOOR_PROVING_URL;
  return typeof v === 'string' && /^(https:\/\/|\/(?![\\/]))\S+$/.test(v.trim())
    ? v.trim().replace(/\/+$/, '')
    : null;
})();

/**
 * About 9.3 blocks a second (measured on 2026-12-15), so 600 blocks keep the scan about a minute behind the head.
 * Robinhood Chain is an Arbitrum Orbit rollup: its sequencer does not reorg in normal operation, and a minute covers a
 * sequencer hiccup without making new payments slow to show.
 */
const ROBINHOOD_CONFIRMATIONS = 600n;
/** About three hours of blocks per request; the public node answers ranges this wide when few logs match. */
const ROBINHOOD_PAGE = 100_000n;

function robinhood(): PoolChain | null {
  const pool = address(env.VITE_MOOR_POOL_ROBINHOOD);
  const fromBlock = block(env.VITE_MOOR_POOL_ROBINHOOD_BLOCK);
  if (!pool || fromBlock === null || !provingBase) return null;
  const net = NETWORKS.robinhood;
  return {
    id: 'robinhood',
    name: 'Robinhood Chain',
    chainId: net.chainId,
    rpc: net.rpc,
    pool,
    fromBlock,
    tokens: [
      { symbol: 'USDG', address: net.tokens.USDG!.address as `0x${string}`, decimals: 6 },
      ...ROBINHOOD_TOKENS,
    ],
    registry: null,
    feeForwarder: address(env.VITE_MOOR_FEE_FORWARDER_ROBINHOOD),
    swap: { kind: 'uniswap', ...ROBINHOOD_UNISWAP },
    proving: provingFiles(provingBase),
    confirmations: ROBINHOOD_CONFIRMATIONS,
    pageSize: ROBINHOOD_PAGE,
  };
}

function local(chain: LocalChain): PoolChain {
  return {
    id: 'local',
    name: 'Localhost',
    chainId: chain.chainId,
    rpc: chain.rpc,
    pool: chain.pool,
    fromBlock: chain.fromBlock,
    tokens: [
      { symbol: 'USDC', address: chain.usdc, decimals: 6 },
      ...(chain.dai ? [{ symbol: 'DAI' as const, address: chain.dai, decimals: 18 }] : []),
      ...(chain.swap?.kind === 'uniswap' ? ROBINHOOD_TOKENS : []),
    ],
    registry: chain.registry,
    feeForwarder: chain.feeForwarder,
    swap: chain.swap,
    // Served by the dev server from the circuit build, with the UNSAFE test key.
    proving: { wasm: '/__moor/proving/joinsplit.wasm', zkey: '/__moor/proving/joinsplit.zkey' },
    // A local node does not reorg.
    confirmations: 0n,
    pageSize: 2_000n,
  };
}

const POOL_CHAINS: Partial<Record<ChainId, PoolChain>> = {
  ...(LOCAL_CHAIN ? { local: local(LOCAL_CHAIN) } : {}),
  ...(() => {
    const rh = robinhood();
    return rh ? { robinhood: rh } : {};
  })(),
};

export const poolChain = (id: ChainId): PoolChain | null => POOL_CHAINS[id] ?? null;
