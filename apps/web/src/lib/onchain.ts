import { firstAnswer } from './keepAsking';
import type { ChainId, Symbol } from './market';
import { LOCAL_CHAIN } from './localChain';
import { SOLANA_CHAIN, SOLANA_MAINNET, type SolanaChain } from './solanaChain';
import { ROBINHOOD_TOKEN_MAP } from './robinhoodTokens';
import { customTokens } from './tokens';

const USDG = { address: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', decimals: 6 };

/**
 * Chain IDs, public RPCs and token contracts, checked against issuer docs, explorers and on-chain calls
 * on 2026-12-09. Robinhood Chain lists only Paxos USDG as a stablecoin. Only tokens Moor lists are here: the
 * wallet's balance of each is what it can move to private. Note the Binance-Peg stablecoins on BNB Chain use 18 decimals, not 6.
 */
export const NETWORKS: Record<
  ChainId,
  {
    chainId: number;
    rpc: string;
    /** Another operator's node, asked too when `rpc` refuses or stays silent. */
    spareRpc?: string;
    explorer: string;
    tokens: Partial<Record<Symbol, { address: string; decimals: number }>>;
  }
> = {
  ethereum: {
    chainId: 1,
    rpc: 'https://ethereum-rpc.publicnode.com',
    spareRpc: 'https://eth.api.pocket.network',
    explorer: 'https://etherscan.io',
    tokens: {
      USDC: { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
      USDT: { address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 },
      DAI: { address: '0x6B175474E89094C44Da98b954EedeAC495271d0F', decimals: 18 },
      WBTC: { address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', decimals: 8 },
    },
  },
  base: {
    chainId: 8453,
    rpc: 'https://base-rpc.publicnode.com',
    spareRpc: 'https://mainnet.base.org',
    explorer: 'https://basescan.org',
    tokens: {
      USDC: { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 },
      USDT: { address: '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2', decimals: 6 },
      DAI: { address: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', decimals: 18 },
    },
  },
  robinhood: {
    chainId: 4663,
    rpc: 'https://rpc.mainnet.chain.robinhood.com',
    spareRpc: 'https://robinhood-rpc.publicnode.com',
    explorer: 'https://robin.etherscan.io',
    tokens: {
      USDG,
      ...ROBINHOOD_TOKEN_MAP,
    },
  },
  bnb: {
    chainId: 56,
    rpc: 'https://bsc-dataseed.bnbchain.org',
    spareRpc: 'https://bsc-rpc.publicnode.com',
    explorer: 'https://bscscan.com',
    tokens: {
      USDC: { address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 },
      USDT: { address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 },
      DAI: { address: '0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3', decimals: 18 },
    },
  },
  // No Ethereum node answers for it: everything on Solana goes through solanaPool.ts and solanaBalances.ts.
  solana: {
    chainId: SOLANA_CHAIN?.chainId ?? 0,
    rpc: SOLANA_CHAIN?.rpcs[0] ?? '',
    explorer: '',
    tokens: Object.fromEntries(
      (SOLANA_CHAIN?.tokens ?? []).map(({ symbol, mint, decimals }) => [
        symbol,
        { address: mint, decimals },
      ]),
    ),
  },
  // Dev only, from `pnpm dev:chain`; unreachable unless LOCAL_CHAIN is set. The mock USDC has 6 decimals like the real one.
  local: {
    chainId: LOCAL_CHAIN?.chainId ?? 0,
    rpc: LOCAL_CHAIN?.rpc ?? '',
    explorer: '',
    tokens: LOCAL_CHAIN
      ? {
          USDC: { address: LOCAL_CHAIN.usdc, decimals: 6 },
          ...(LOCAL_CHAIN.dai ? { DAI: { address: LOCAL_CHAIN.dai, decimals: 18 } } : {}),
          ...(LOCAL_CHAIN.swap?.kind === 'uniswap' ? { USDG, ...ROBINHOOD_TOKEN_MAP } : {}),
        }
      : {},
  },
};

export type Eip1193 = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, handler: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, handler: (...args: unknown[]) => void) => void;
  isMetaMask?: boolean;
  isRabby?: boolean;
  isCoinbaseWallet?: boolean;
  isMoorTestWallet?: boolean;
};

let chosen: Eip1193 | null = null;

/** The wallet the user connected with, when it is not the browser's own (the dev-only local test wallet). */
export const setProvider = (p: Eip1193 | null) => {
  chosen = p;
};

export const injected = () => chosen ?? (window as unknown as { ethereum?: Eip1193 }).ethereum;

export function walletLabel(p: Eip1193) {
  if (import.meta.env.DEV && p.isMoorTestWallet) return 'Local test wallet';
  if (p.isRabby) return 'Rabby';
  if (p.isCoinbaseWallet) return 'Coinbase Wallet';
  if (p.isMetaMask) return 'MetaMask';
  return 'Browser wallet';
}

export async function requestAccount(p: Eip1193) {
  const accounts = (await p.request({ method: 'eth_requestAccounts' })) as string[];
  return accounts[0] ?? null;
}

/** A public RPC that hangs would otherwise leave the loading screen up for good. */
const RPC_TIMEOUT_MS = 6000;

/** The node answered, and its answer was an error: a call that reverted, mostly. */
export class RpcError extends Error {}

export async function rpc(url: string, method: string, params: unknown[]) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`RPC ${res.status}`);
  const body = (await res.json()) as { result?: string; error?: { message: string } };
  if (body.error || !body.result) throw new RpcError(body.error?.message ?? 'Empty RPC result');
  return body.result;
}

/** The nodes to ask on a chain: its default with the spare one behind it, or only the node the user chose in Settings. */
export function nodesOf(chain: ChainId, url: string): string[] {
  const { rpc: main, spareRpc } = NETWORKS[chain];
  return url === main && spareRpc ? [url, spareRpc] : [url];
}

const SOLANA_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';

/** Moor's number for the network of a Solana node, which has none of its own; 0 for one Moor has no pool on. */
async function solanaChainId({ chainId }: SolanaChain, url: string) {
  const isMainnet = (await rpc(url, 'getGenesisHash', [])) === SOLANA_GENESIS;
  return isMainnet === (chainId === SOLANA_MAINNET) ? chainId : 0;
}

const rpcChains = new Map<string, Promise<number>>();

/** The chain a custom RPC serves, asked once per URL; a failed ask is retried next time. */
export function rpcChainId(url: string) {
  let id = rpcChains.get(url);
  if (!id) {
    id = rpc(url, 'eth_chainId', []).then(
      (hex) => parseInt(hex, 16),
      (error: unknown) =>
        SOLANA_CHAIN
          ? solanaChainId(SOLANA_CHAIN, url).catch(() => {
              throw error;
            })
          : Promise.reject(error as Error),
    );
    id.catch(() => rpcChains.delete(url));
    rpcChains.set(url, id);
  }
  return id;
}

const SERVES_KEY = 'moor.nodeServes';

const remembered = (url: string) => {
  try {
    const kept = JSON.parse(localStorage.getItem(SERVES_KEY) ?? 'null') as {
      url: string;
      id: number;
    } | null;
    return kept?.url === url ? kept.id : null;
  } catch {
    return null;
  }
};

/** The chain of the user's own node, which is known from an earlier visit while the node is out of reach. */
async function servedBy(url: string) {
  try {
    const id = await rpcChainId(url);
    try {
      localStorage.setItem(SERVES_KEY, JSON.stringify({ url, id }));
    } catch {
      // Without storage only a node that answers is known.
    }
    return id;
  } catch (error) {
    const id = remembered(url);
    if (id === null) throw error;
    return id;
  }
}

/**
 * The RPC to use for a chain. A custom RPC serves only the chain it reports, so a Base node never answers
 * for Ethereum. If it was never reached it is still used: the call then fails openly instead of quietly
 * going to a public RPC the user chose to avoid.
 */
export async function rpcFor(chain: ChainId, override?: string) {
  const net = NETWORKS[chain];
  if (!override) return net.rpc;
  const served = await servedBy(override).catch(() => net.chainId);
  return served === net.chainId ? override : net.rpc;
}

/**
 * Solana as it is read: through the public nodes, or through the user's own alone when that is one of Solana's. It
 * fails for a node that was never reached, to be asked again: most nodes serve another chain, and one of those would
 * leave Solana without any.
 */
export async function solanaFor(override?: string): Promise<SolanaChain | null> {
  if (!SOLANA_CHAIN || !override || (await servedBy(override)) !== SOLANA_CHAIN.chainId)
    return SOLANA_CHAIN;
  return { ...SOLANA_CHAIN, rpcs: [override], archive: null, isOwnNode: true };
}

/** Hex base units to a display number; precise enough for showing balances, not for accounting. */
const toAmount = (hex: string, decimals: number) => {
  const v = BigInt(hex === '0x' ? '0x0' : hex);
  const scale = 10n ** BigInt(decimals);
  return Number(v / scale) + Number(v % scale) / Number(scale);
};

/** Multicall3, deployed at the same address on every one of these networks (checked with eth_getCode). */
export const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11';
const SEL_AGGREGATE3 = '82ad56cb';
const SEL_GET_ETH_BALANCE = '4d2301cc';
const SEL_BALANCE_OF = '70a08231';

export const hexWord = (n: number | string) =>
  (typeof n === 'number' ? n.toString(16) : n.toLowerCase().replace(/^0x/, '')).padStart(64, '0');

/** aggregate3 with allowFailure on every call; each call is a selector plus one address argument. */
export function encodeAggregate3(calls: { target: string; data: string }[]) {
  // Each Call3 tuple: target, allowFailure, offset to bytes, bytes length, 36 bytes padded to 64.
  const tupleSize = 32 * 6;
  const offsets = calls.map((_, i) => hexWord(calls.length * 32 + i * tupleSize));
  const tuples = calls.map(
    (c) => hexWord(c.target) + hexWord(1) + hexWord(0x60) + hexWord(36) + c.data.padEnd(128, '0'),
  );
  return `0x${SEL_AGGREGATE3}${hexWord(0x20)}${hexWord(calls.length)}${offsets.join('')}${tuples.join('')}`;
}

/** Decodes aggregate3's (bool success, bytes returnData)[]; a failed call comes back as null. */
export function decodeAggregate3(hex: string) {
  const data = hex.replace(/^0x/, '');
  const at = (byte: number) => parseInt(data.slice(byte * 2, byte * 2 + 64), 16);
  const arrayStart = at(0);
  const count = at(arrayStart);
  const base = arrayStart + 32;
  return Array.from({ length: count }, (_, i) => {
    const tuple = base + at(base + i * 32);
    if (!at(tuple)) return null;
    const bytesStart = tuple + at(tuple + 32);
    const length = at(bytesStart);
    return length ? `0x${data.slice((bytesStart + 32) * 2, (bytesStart + 32 + length) * 2)}` : null;
  });
}

/** Reads the native coin and the listed tokens for one address on one chain, in a single RPC call. */
export async function readBalances(
  chain: ChainId,
  native: Symbol,
  address: string,
  rpcOverride?: string,
) {
  if (chain === 'solana') {
    const [{ readSolanaBalances }, solana] = await Promise.all([
      import('./solanaBalances'),
      solanaFor(rpcOverride),
    ]);
    return readSolanaBalances(solana!, address);
  }
  const net = NETWORKS[chain];
  const url = await rpcFor(chain, rpcOverride);
  const owner = hexWord(address);
  const tokens = withCustom(chain, Object.entries(net.tokens) as TokenEntry[]);
  const calls = [
    { target: MULTICALL3, data: SEL_GET_ETH_BALANCE + owner },
    ...tokens.map(([, t]) => ({ target: t.address, data: SEL_BALANCE_OF + owner })),
  ];
  if (chain === 'local') return readLocalBalances(url, native, address, tokens);
  const ask = (node: string) =>
    rpc(node, 'eth_call', [{ to: MULTICALL3, data: encodeAggregate3(calls) }, 'latest']);
  const results = decodeAggregate3(
    await firstAnswer(nodesOf(chain, url).map((node) => () => ask(node))),
  );
  if (!results[0]) throw new Error('Native balance read failed');
  const out: Partial<Record<Symbol, number>> = { [native]: toAmount(results[0], 18) };
  // A token whose call failed is left out; one broken token must not block the rest.
  tokens.forEach(([symbol, t], i) => {
    const r = results[i + 1];
    if (r) out[symbol] = toAmount(r, t.decimals);
  });
  return out;
}

type TokenEntry = [Symbol, { address: string; decimals: number }];

/** The listed tokens, then those added by address or found in the pool (tokens.ts), each read like a listed one. */
const withCustom = (chain: ChainId, listed: TokenEntry[]): TokenEntry[] => [
  ...listed,
  ...customTokens(chain)
    .filter((c) => !listed.some(([, t]) => t.address.toLowerCase() === c.address.toLowerCase()))
    .map((c): TokenEntry => [c.label, { address: c.address, decimals: c.decimals }]),
];

/** The local chain has no Multicall3, so its balances are read one call each. */
async function readLocalBalances(
  url: string,
  native: Symbol,
  address: string,
  tokens: TokenEntry[],
) {
  const [coin, ...held] = await Promise.all([
    rpc(url, 'eth_getBalance', [address, 'latest']),
    ...tokens.map(([, t]) =>
      rpc(url, 'eth_call', [{ to: t.address, data: SEL_BALANCE_OF + hexWord(address) }, 'latest']),
    ),
  ]);
  const out: Partial<Record<Symbol, number>> = { [native]: toAmount(coin, 18) };
  tokens.forEach(([symbol, t], i) => {
    out[symbol] = toAmount(held[i] ?? '0x0', t.decimals);
  });
  return out;
}

export async function walletChainId(p: Eip1193) {
  return parseInt((await p.request({ method: 'eth_chainId' })) as string, 16);
}

/** The wallet does not know the chain. MetaMask's mobile app wraps the code in an internal error. */
const isUnknownChain = (e: unknown) => {
  const error = e as { code?: number; data?: { originalError?: { code?: number } } };
  return error?.code === 4902 || error?.data?.originalError?.code === 4902;
};

/** Asks the wallet to move to a chain, adding it first if the wallet does not know it (error 4902). */
export async function switchWalletChain(p: Eip1193, chain: ChainId, name: string, native: Symbol) {
  const net = NETWORKS[chain];
  const chainId = `0x${net.chainId.toString(16)}`;
  try {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
  } catch (e) {
    if (!isUnknownChain(e)) throw e;
    await p.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId,
          chainName: name,
          rpcUrls: [net.rpc],
          blockExplorerUrls: [net.explorer],
          nativeCurrency: { name: native, symbol: native, decimals: 18 },
        },
      ],
    });
  }
}

/** The wallet stayed on another network; the message is for the user. */
export class WalletNetworkError extends Error {}

/** The wallet gave another signature for the same message, so it cannot rebuild its keys; the message is for the user. */
export class WalletSignsDifferentlyError extends Error {}

/**
 * Puts the wallet on a chain before it is asked to sign or send there: wallets refuse a message or transaction for a
 * network they are not on. Some answer the switch a moment before they report the new network, so it is read again.
 */
export async function matchWalletChain(p: Eip1193, chain: ChainId, name: string, native: Symbol) {
  const wanted = NETWORKS[chain].chainId;
  if ((await walletChainId(p)) === wanted) return;
  try {
    await switchWalletChain(p, chain, name, native);
    for (let i = 0; i < 10; i++) {
      if ((await walletChainId(p)) === wanted) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  } catch (e) {
    if (isUserRejection(e))
      throw new WalletNetworkError(`Your wallet has to be on ${name}. Switch to it and try again.`);
  }
  throw new WalletNetworkError(
    `Your wallet couldn’t switch to ${name}. Turn that network on in the wallet’s settings, then try again.`,
  );
}

/** The chain's gas price in wei, from its default node or the spare one behind it. */
export async function gasPriceWei(chain: ChainId): Promise<bigint> {
  let failed: unknown;
  for (const url of nodesOf(chain, NETWORKS[chain].rpc)) {
    try {
      return BigInt(await rpc(url, 'eth_gasPrice', []));
    } catch (e) {
      failed = e;
    }
  }
  throw failed;
}

/** Current gas price in native units per gas, for rough cost estimates. */
export async function gasPrice(chain: ChainId, rpcOverride?: string) {
  return toAmount(await rpc(await rpcFor(chain, rpcOverride), 'eth_gasPrice', []), 18);
}

/** The wallet's own word for an account or a method this site may not use (EIP-1193). */
export const isUnauthorized = (e: unknown): boolean =>
  e instanceof Object &&
  ((e as { code?: unknown }).code === 4100 || isUnauthorized((e as { cause?: unknown }).cause));

/**
 * The words of a wallet's or node's error. The library calls some refusals invalid parameters whatever the wallet said,
 * so there the wallet's own words are taken.
 */
export function errorWords(e: unknown): string {
  if (isUnauthorized(e))
    return 'Your wallet won’t let this site use that account. Disconnect this site in the wallet, connect again, then try once more.';
  const err = e as { shortMessage?: string; details?: string; message?: string } | null;
  const text = err?.shortMessage || err?.message || '';
  return /^(Missing or i|I)nvalid parameters/.test(text) ? err?.details || text : text;
}

/** True when the account cannot pay for the transaction: its amount, its gas, or both. */
export const isShortOfFunds = (e: unknown) =>
  /insufficient funds|exceeds the balance of the account/i.test(
    `${errorWords(e)} ${(e as { details?: string } | null)?.details ?? ''}`,
  );

/** True when the wallet says the user turned the request down, as opposed to it failing. */
export const isUserRejection = (e: unknown) =>
  (e as { code?: number })?.code === 4001 ||
  /user (rejected|denied)/i.test(String((e as Error)?.message));
