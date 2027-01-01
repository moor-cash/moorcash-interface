import type { SplitFile } from '@moor/shielded';

import bnbHistory from './bnb-history.bin?url&no-inline';
import { CHAINS, type ChainId, type LiveChainId } from './chains';
import type { Symbol } from './market';
import { LOCAL_CHAIN, type LocalChain } from './localChain';
import { NETWORKS } from './onchain';
import { DEV_PROVING, RELEASED_PROVING } from './proving';
import { SOLANA_CHAIN } from './solanaChain';
import { UNISWAP } from './uniswapVenues';

/**
 * Everything the private engine needs about one deployed Moor pool. A chain is live (its Deposit, Send, Withdraw and
 * Swap buttons work) exactly when it has one of these: the dev-only local chain from `pnpm dev:chain`, and every chain
 * whose pool address and deployment block, with the ceremony's proving files, are set at build time (ADR-0042).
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
      /** The wrapped coin's symbol where it is not WETH. */
      wrapped?: string;
      quoter: `0x${string}`;
      v2Router: `0x${string}`;
      v4Quoter: `0x${string}`;
      /** Uniswap's SwapRouter02, which trades the v3 leg of a swap that also pays the relayer (feeRoute.ts). */
      swapRouter: `0x${string}`;
      /** Launchpad routes (launchpads.ts): Pons V2, reached on its curve or, once graduated, through these two. */
      universalRouter: `0x${string}`;
      permit2: `0x${string}`;
      pons?: { factory: `0x${string}`; hook: `0x${string}` };
    };

/** How the pool's history is read on a chain whose free nodes do not search old logs (private/listedSource.ts). */
export interface ListedHistory {
  /** Where the list of the pool's transactions is, which saves the search for them. Null where there is none. */
  url: string | null;
  /** Nodes that return any transaction they are named. */
  nodes: string[];
  /** Two operators' nodes that do search the last `recentBlocks`. */
  recentNodes: [string, string];
  recentBlocks: bigint;
  /** Blocks in one request. All of them are asked for at once, so short ones come in sooner. */
  recentPage: bigint;
  /** Nodes that know how many leaves the pool had at any block, which is what the search goes by; the quick one first. */
  countNodes: string[];
}

/** The chain's MoorSolanaOrders, the bridge it gives orders to, and the stablecoin they are paid in. */
export type SolanaOrdersAt = {
  address: `0x${string}`;
  bridge: `0x${string}`;
  stable: `0x${string}`;
};
/** The bridge's contract has one address on every chain. */
const BRIDGE = '0xeF4fB24aD0916217251F553c0596F8Edc630EB66';
const solanaOrdersAt = (id: ChainId, contract: unknown): SolanaOrdersAt | null => {
  const at = address(contract);
  const stable = (NETWORKS[id].tokens.USDG ?? NETWORKS[id].tokens.USDC)?.address;
  return at && stable ? { address: at, bridge: BRIDGE, stable: stable as `0x${string}` } : null;
};

/** Swaps between this chain and the others (ADR-0072): MoorAccounts, which has one address on every EVM chain. */
export type CrossingsAt = {
  accounts: `0x${string}`;
  /** The coin every bridge takes here. */
  stable: `0x${string}`;
  /** Moor's server that asks the bridges for their prices. */
  prices: string;
};
const crossingsAt = (id: ChainId, contract: unknown, prices: string | null): CrossingsAt | null => {
  const accounts = address(contract);
  const stable = (NETWORKS[id].tokens.USDG ?? NETWORKS[id].tokens.USDC)?.address;
  return accounts && stable && prices
    ? { accounts, stable: stable as `0x${string}`, prices: prices.replace(/\/+$/, '') }
    : null;
};

export type PoolChain = {
  id: ChainId;
  name: string;
  /** The coin that pays gas and that relayers are paid in: ETH, or BNB on BNB Chain. */
  native: Symbol;
  chainId: number;
  /** The default RPC; Settings may replace it for the same chain. */
  rpc: string;
  /**
   * Where the scan reads the pool's logs while the default RPC is in use, on a chain whose default keeps only recent
   * blocks. Null reads them from the RPC itself, as a user's own RPC always does.
   */
  historyRpc: string | null;
  /** Another operator's node with the pool's whole history, for scans the first one does not answer. Null has none. */
  spareHistoryRpc: string | null;
  /** More nodes that confirm what those tell, and tell nothing themselves. */
  confirmNodes: readonly ConfirmNode[];
  /** Set where no free node serves the history, so it is searched while the default RPC is in use. */
  listed: ListedHistory | null;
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
  /** Swaps to a wallet on Solana (ADR-0058); null keeps every swap on this chain. Fixed at build time too. */
  solanaOrders: SolanaOrdersAt | null;
  /** Null keeps every swap on this chain. Fixed at build time too. */
  crossings: CrossingsAt | null;
  swap: SwapVenue | null;
  /** The circuit's witness generator and the ceremony's final proving key. */
  proving: { wasm: string | SplitFile; zkey: string | SplitFile };
  /** Blocks the scan stays behind the head: how long new money takes before it can be spent. */
  confirmations: bigint;
  /** Blocks behind the head from which the scan saves what it read; newer ones it can still take back. */
  settledAfter: bigint;
  blocksPerSecond: number;
  /** Blocks per eth_getLogs request. */
  pageSize: bigint;
  /** The same for the logs of several contracts at once, where the default node takes fewer of those. */
  severalUpTo?: bigint;
  /** Blocks with nothing in them that the scan may leave unsaved. */
  saveEvery: bigint;
  /** Moor's server for a large pool (ADR-0071). Null reads everything from the chain. */
  sync: SyncServer | null;
};

/** A node that returns any transaction of the chain, however old, and how many of them in one request. */
export type ConfirmNode = { url: string; receipts: number };

/** Where the pool's short list and the accounts' sealed saves lie, and whose word makes the list count. */
export type SyncServer = {
  url: string;
  signers: readonly `0x${string}`[];
  /** Leaves missing from which on the list is of use, where reading the chain takes longer than elsewhere. */
  worthFrom?: number;
};

const env = import.meta.env;
const address = (v: unknown) =>
  typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v.trim())
    ? (v.trim() as `0x${string}`)
    : null;
const block = (v: unknown) =>
  typeof v === 'string' && /^\d+$/.test(v.trim()) ? BigInt(v.trim()) : null;

const httpsUrl = (v: unknown) =>
  typeof v === 'string' && /^https:\/\/\S+$/.test(v.trim()) ? v.trim() : null;

/** On this computer it runs without a certificate. */
const pricesUrl =
  httpsUrl(env.VITE_MOOR_QUOTES_URL) ||
  (env.DEV && typeof env.VITE_MOOR_QUOTES_URL === 'string' && env.VITE_MOOR_QUOTES_URL) ||
  null;

const addresses = (v: unknown) =>
  typeof v === 'string' ? v.split(',').flatMap((one) => address(one) ?? []) : [];

/** A list nobody but the server speaks for would be its word alone, so without a signer there is none. */
const syncServer = (
  url: string | null,
  signers: readonly `0x${string}`[],
  worthFrom?: number,
): SyncServer | null =>
  url && signers.length > 0
    ? {
        ...{ url: url.replace(/\/+$/, ''), signers },
        ...(worthFrom !== undefined && { worthFrom }),
      }
    : null;

/**
 * How each chain's blocks are read. `blocksPerSecond` was measured on 2026-12-24 (Robinhood Chain on 2026-12-15) and
 * `pageSize` is what the node read answers every time, several requests at once (2026-12-25), not its best, but for
 * Robinhood Chain's: 10,000,000 is all it allows, and it serves four such pages at once (2026-12-30). Ethereum's refuses
 * one page in four, and reading those in halves is still several times quicker than short pages (2026-12-29). The
 * default RPCs of Ethereum and BNB Chain do not serve logs back to the pool's deployment, so those two read them
 * elsewhere. The spare ones were checked on 2026-12-24, Ethereum's on 2026-12-29, to serve every pool's first blocks, at
 * most 10,000 of them a request. No free node does it for BNB Chain at a usable pace (500 blocks a request, and few
 * requests), so its history comes from a list (`BNB_HISTORY`).
 *
 * `confirmations` is what a person waits for, so it is as short as the chain allows: about two seconds where one
 * sequencer orders the blocks or, on BNB Chain, validators make a block final after one more (seen on 2026-12-26), and
 * one block more on Ethereum, where about one in a thousand is replaced. A block undone after that is read again
 * (`settledAfter`).
 *
 * `confirmNodes` returned 150 receipts, up to two months old, in one to four seconds (2026-12-30). On these three chains
 * the other free nodes drop old ones, or turn an address away that asks for that many.
 */
const SCAN: Record<
  LiveChainId,
  {
    blocksPerSecond: number;
    pageSize: bigint;
    severalUpTo?: bigint;
    confirmations: bigint;
    historyRpc?: string | null;
    spareHistoryRpc?: string;
    confirmNodes?: readonly ConfirmNode[];
    worthFrom?: number;
  }
> = {
  robinhood: {
    blocksPerSecond: 9.3,
    pageSize: 10_000_000n,
    severalUpTo: 100_000n,
    confirmations: 10n,
    spareHistoryRpc: 'https://robinhood.api.pocket.network',
  },
  ethereum: {
    blocksPerSecond: 1 / 12,
    pageSize: 10_000n,
    confirmations: 1n,
    historyRpc: 'https://eth.api.pocket.network',
    spareHistoryRpc: 'https://rpc.mevblocker.io',
    confirmNodes: [{ url: 'https://rpc.sentio.xyz/mainnet', receipts: 5 }],
  },
  base: {
    blocksPerSecond: 5,
    pageSize: 50_000n,
    confirmations: 10n,
    spareHistoryRpc: 'https://base.api.pocket.network',
    confirmNodes: [{ url: 'https://rpc.sentio.xyz/base', receipts: 5 }],
  },
  bnb: {
    blocksPerSecond: 2.2,
    pageSize: 10_000n,
    confirmations: 4n,
    confirmNodes: [
      { url: 'https://rpc.sentio.xyz/bsc', receipts: 5 },
      { url: 'https://56.rpc.thirdweb.com', receipts: 10 },
    ],
    // Twenty transactions take about four seconds to search for, and as long by the list and all that belongs to it.
    worthFrom: 100,
  },
};

/**
 * Every release carries the list of the pool's transactions up to it (`pnpm history:bnb`), and those since are searched:
 * six of them in two seconds, about 140 in 17, then 125 a minute, which is all that the nodes that know old counts take
 * from one address. The quick one answers in 50 ms, but only about 500 times in half a minute.
 *
 * Measured on 2026-12-29, like the rest: BNB Chain's own nodes return any transaction by its hash, a year old and older,
 * a thousand in one or two seconds between them. The recent ones serve the last 9,000 blocks, more than an hour: the
 * first returns 8,000 of them in 0.2 seconds, the second in 1.7, and in 4.4 when it gets 4,000 a request.
 */
export const BNB_HISTORY: ListedHistory = {
  url: bnbHistory,
  nodes: [
    'https://bsc-dataseed.bnbchain.org',
    'https://bsc-dataseed1.defibit.io',
    'https://bsc-dataseed1.ninicoin.io',
    'https://bsc-dataseed2.bnbchain.org',
    'https://bsc-dataseed2.defibit.io',
    'https://bsc-dataseed2.ninicoin.io',
  ],
  recentNodes: ['https://bsc-rpc.blockreq.com', 'https://bsc-rpc.publicnode.com'],
  recentBlocks: 8_000n,
  recentPage: 1_000n,
  countNodes: [
    'https://bnb-mainnet.g.alchemy.com/public',
    'https://rpc.sentio.xyz/bsc',
    'https://56.rpc.thirdweb.com',
  ],
};

/** What the scan saves is about a minute old. A wallet closed before that reads the minute again. */
const SETTLED_SECONDS = 64;

/** A reload reads the blocks since the last save again; three hours of them are one request to most nodes. */
const SAVE_SECONDS = 3 * 3600;

/** The chain's pool as the build names it, or null: a chain opens by setting its pool address and block (.env.example). */
function deployed(id: LiveChainId): PoolChain | null {
  const key = id.toUpperCase();
  const pool = address(env[`VITE_MOOR_POOL_${key}`]);
  const fromBlock = block(env[`VITE_MOOR_POOL_${key}_BLOCK`]);
  if (!pool || fromBlock === null || !RELEASED_PROVING) return null;
  const { name, native } = CHAINS.find((c) => c.id === id)!;
  const {
    blocksPerSecond,
    pageSize,
    severalUpTo,
    confirmations,
    historyRpc = null,
    spareHistoryRpc = null,
    confirmNodes = [],
    worthFrom,
  } = SCAN[id];
  return {
    id,
    name,
    native,
    chainId: NETWORKS[id].chainId,
    rpc: NETWORKS[id].rpc,
    historyRpc,
    spareHistoryRpc,
    confirmNodes,
    listed: id === 'bnb' ? BNB_HISTORY : null,
    pool,
    fromBlock,
    tokens: tokensOn(id),
    registry: null,
    feeForwarder: address(env[`VITE_MOOR_FEE_FORWARDER_${key}`]),
    solanaOrders: solanaOrdersAt(id, env[`VITE_MOOR_SOLANA_ORDERS_${key}`]),
    crossings: crossingsAt(id, env.VITE_MOOR_ACCOUNTS, pricesUrl),
    swap: { kind: 'uniswap', ...UNISWAP[id] },
    proving: RELEASED_PROVING,
    confirmations,
    settledAfter: BigInt(Math.ceil(SETTLED_SECONDS * blocksPerSecond)),
    blocksPerSecond,
    pageSize,
    ...(severalUpTo !== undefined && { severalUpTo }),
    saveEvery: BigInt(Math.ceil(SAVE_SECONDS * blocksPerSecond)),
    sync: syncServer(
      httpsUrl(env.VITE_MOOR_SYNC_URL),
      addresses(env[`VITE_MOOR_LIST_SIGNERS_${key}`]),
      worthFrom,
    ),
  };
}

/** The chain's listed tokens, as its pool knows them. */
const tokensOn = (id: ChainId) =>
  Object.entries(NETWORKS[id].tokens).map(([symbol, t]) => ({
    symbol,
    address: t!.address as `0x${string}`,
    decimals: t!.decimals,
  }));

function local(chain: LocalChain): PoolChain {
  return {
    id: 'local',
    name: 'Localhost',
    native: 'ETH',
    chainId: chain.chainId,
    rpc: chain.rpc,
    historyRpc: null,
    spareHistoryRpc: null,
    confirmNodes: [],
    listed: null,
    pool: chain.pool,
    fromBlock: chain.fromBlock,
    tokens: tokensOn('local'),
    registry: chain.registry,
    feeForwarder: chain.feeForwarder,
    solanaOrders: solanaOrdersAt('local', env.VITE_MOOR_SOLANA_ORDERS_LOCAL),
    crossings: crossingsAt('local', env.VITE_MOOR_ACCOUNTS, pricesUrl),
    swap: chain.swap,
    proving: DEV_PROVING,
    // A local node does not reorg.
    confirmations: 0n,
    settledAfter: 0n,
    blocksPerSecond: 1,
    pageSize: 100_000n,
    saveEvery: 100_000n,
    sync: chain.sync,
  };
}

const POOL_CHAINS: Partial<Record<ChainId, PoolChain | null>> = {
  ...(LOCAL_CHAIN ? { local: local(LOCAL_CHAIN) } : {}),
  ...Object.fromEntries(CHAINS.map(({ id }) => [id, deployed(id as LiveChainId)])),
};

/** From another chain to a Solana wallet, over the bridge. */
export const SWAPS_TO_SOLANA = Object.values(POOL_CHAINS).some((c) => !!c?.solanaOrders);

/** True where a Solana wallet can connect: with a pool there or swaps to it, or ahead of both when the build says so. */
export const SOLANA_IN_USE =
  !!SOLANA_CHAIN || SWAPS_TO_SOLANA || env.VITE_MOOR_SOLANA_WALLETS === 'on';

export const poolChain = (id: ChainId): PoolChain | null => POOL_CHAINS[id] ?? null;

/** Every chain this build has a pool for. */
export const poolChainIds = (Object.keys(POOL_CHAINS) as ChainId[]).filter((id) => POOL_CHAINS[id]);
