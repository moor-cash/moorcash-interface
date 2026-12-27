import { moorRelayersAbi, moorRelayAbi } from '@moor/contracts';
import { erc20Abi, getAddress, zeroAddress, type Address, type PublicClient } from 'viem';

import { isBypassing } from './bypass';
import { chainClient, readMany, type ChainTarget } from './chainClient';
import { LOCAL_CHAIN } from './localChain';
import type { ChainId } from './market';
import { MOOR_REGISTRY } from './registry';

/**
 * RelayerRegistry (packages/contracts/src/RelayerRegistry.sol), read straight from the chain for the relayer pages.
 * The ABI is the one exported from the Foundry build, so a renamed function breaks the type check rather than a
 * read in production. Every relayer, stake and rule these pages show comes from here; nothing is assumed.
 */

export { moorRelayersAbi, moorRelayAbi };

export type RegistryConfig = ChainTarget & {
  chain: ChainId;
  address: Address;
  /** Where the relay log scan starts; null leaves the log off (no "Last relay" anywhere). */
  fromBlock: bigint | null;
  /** Blocks per eth_getLogs request. */
  pageSize: bigint;
  /** Relayers on this chain that Moor runs, from MOOR_RELAYERS; only ever used for the "Run by Moor" label. */
  moorRun: readonly Address[];
};

/**
 * The relayers Moor runs, per chain (ADR-0048). They register, stake and burn like any other relayer, and the app draws
 * them no more often than another, so this list only labels them; selection never reads it.
 */
export const MOOR_RELAYERS: Record<ChainId, readonly Address[]> = {
  // Filled in when Moor's relayer registers on that chain.
  robinhood: [],
  base: [],
  ethereum: [],
  arbitrum: [],
  optimism: [],
  bnb: [],
  local: [],
};

/** Whether `address` is one of the relayers Moor runs on the registry's chain. */
export const runByMoor = (config: Pick<RegistryConfig, 'moorRun'>, address: string) =>
  config.moorRun.some((a) => a.toLowerCase() === address.toLowerCase());

const block = (v: unknown) =>
  typeof v === 'string' && /^\d+$/.test(v.trim()) ? BigInt(v.trim()) : null;

function readConfig(): RegistryConfig | null {
  if (LOCAL_CHAIN?.registry) {
    return {
      chain: 'local',
      address: getAddress(LOCAL_CHAIN.registry),
      multicall: false,
      fromBlock: 0n,
      pageSize: 2_000n,
      moorRun: MOOR_RELAYERS.local,
    };
  }
  if (!MOOR_REGISTRY) return null;
  return {
    chain: 'robinhood',
    address: getAddress(MOOR_REGISTRY),
    multicall: true,
    fromBlock: block(import.meta.env.VITE_MOOR_REGISTRY_BLOCK),
    pageSize: 100_000n,
    moorRun: MOOR_RELAYERS.robinhood,
  };
}

/** Null until the registry is deployed and its address is set at build time: the pre-launch state. */
export const RELAYER_REGISTRY: RegistryConfig | null = readConfig();

/** The list is append-only and never pruned; the app reads this many entries, as the swap engine does. */
export const MAX_SCANNED = 500;

// ---------- Types ----------

export type StakeToken = { address: Address; symbol: string; decimals: number };

export type RegistryRules = {
  token: StakeToken;
  /** One seat: what it takes to become active. More brings no more work (ADR-0067). */
  minStake: bigint;
  /** How far burns can take the stake of an active relayer before it stops being offered. */
  keepStake: bigint;
  /** Seconds. */
  unstakeDelay: number;
  /** Null when no burn is configured. */
  router: Address | null;
  /** `router.burnBps()`; null without a router. */
  burnBps: number | null;
};

export type RelayerStatus = 'active' | 'below' | 'leaving';

export type RelayerRow = {
  address: Address;
  url: string;
  /** Null when the URL does not parse. */
  host: string | null;
  https: boolean;
  staked: bigint;
  pending: bigint;
  /** Seconds; 0 when nothing is pending. */
  unlockAt: number;
  /** Registration order, from 0. */
  index: number;
  status: RelayerStatus;
  /** Seen sending around the relay router on this device, so the app skips it here. */
  bypassing: boolean;
};

/** Per relayer, from the router's Relayed events; keys are lowercase addresses. */
export type RelayStats = { count: number; last: number | null; burned: bigint };
export type RelayLog = Map<string, RelayStats>;

export type LiveRegistry = {
  config: RegistryConfig;
  rules: RegistryRules;
  relayers: RelayerRow[];
  /** Every registered entry, read or not. */
  total: number;
  scanned: number;
  totalActiveStake: bigint;
  relays: RelayLog | null;
};

export type RegistryState =
  | { kind: 'off' }
  | { kind: 'loading' }
  | { kind: 'error'; customRpc: boolean }
  | ({ kind: 'live' } & LiveRegistry);

export type RelayerAccount = {
  address: Address;
  registered: boolean;
  url: string;
  /** The registry offers it now. */
  active: boolean;
  staked: bigint;
  pending: bigint;
  unlockAt: number;
  wallet: bigint;
  allowance: bigint;
};

// ---------- Pure rules (unit-tested) ----------

/** The registry says who is active: the stake alone does not, since burns may take it a little under the minimum. */
export function relayerStatus(r: { active: boolean; pending: bigint }): RelayerStatus {
  if (r.active) return 'active';
  return r.pending > 0n ? 'leaving' : 'below';
}

/** Where pending stake stands: nothing pending, still waiting, or ready to withdraw. */
export function unstakeState(
  r: { pending: bigint; unlockAt: number },
  now: number,
): 'none' | 'waiting' | 'ready' {
  if (r.pending === 0n) return 'none';
  return now >= r.unlockAt ? 'ready' : 'waiting';
}

export function hostOf(url: string): string | null {
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

export function isHttps(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

export type RawRelayer = {
  address: Address;
  url: string;
  active: boolean;
  staked: bigint;
  pending: bigint;
  unlockAt: number;
  index: number;
};

/** Rows with the status worked out; `bypassing` is this device's own list. */
export function toRows(
  raw: readonly RawRelayer[],
  bypassing: (a: string) => boolean = isBypassing,
): { rows: RelayerRow[]; totalActiveStake: bigint } {
  const totalActiveStake = raw.reduce((sum, r) => (r.active ? sum + r.staked : sum), 0n);
  const rows = raw.map(({ active, ...r }): RelayerRow => ({
    ...r,
    status: relayerStatus({ active, pending: r.pending }),
    host: hostOf(r.url),
    https: isHttps(r.url),
    bypassing: bypassing(r.address),
  }));
  return { rows, totalActiveStake };
}

export type RelayerFilter = 'active' | 'all';
export type RelayerSort = 'random' | 'fee' | 'stake' | 'newest' | 'oldest' | 'host';

export const SORTS: { id: RelayerSort; label: string }[] = [
  { id: 'random', label: 'Random order' },
  { id: 'fee', label: 'Lowest fee' },
  { id: 'stake', label: 'Most stake' },
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'host', label: 'Host A–Z' },
];

const byIndex = (a: RelayerRow, b: RelayerRow) => a.index - b.index;

/** A random place for every relayer, kept for as long as the caller keeps the function, so nobody is always on top. */
export function randomPlaces(random: () => number = Math.random): (address: string) => number {
  const places = new Map<string, number>();
  return (address) => {
    const place = places.get(address) ?? random();
    places.set(address, place);
    return place;
  };
}

/**
 * `feeOf` gives a relayer's fee, or null when it names none: those sort after every one that does. `placeOf` is the
 * random order.
 */
export function sortRows(
  rows: readonly RelayerRow[],
  sort: RelayerSort,
  feeOf: (address: string) => number | null = () => null,
  placeOf: (address: string) => number = () => 0,
): RelayerRow[] {
  const out = [...rows];
  switch (sort) {
    case 'random':
      return out.sort((a, b) => placeOf(a.address) - placeOf(b.address) || byIndex(a, b));
    case 'stake':
      return out.sort((a, b) =>
        a.staked === b.staked ? byIndex(a, b) : a.staked > b.staked ? -1 : 1,
      );
    case 'fee':
      return out.sort((a, b) => {
        const [x, y] = [feeOf(a.address) ?? Infinity, feeOf(b.address) ?? Infinity];
        return x === y ? byIndex(a, b) : x - y;
      });
    case 'newest':
      return out.sort((a, b) => b.index - a.index);
    case 'oldest':
      return out.sort(byIndex);
    case 'host':
      // Relayers whose URL does not parse sort after the named ones.
      return out.sort((a, b) => {
        if (a.host && b.host) return a.host.localeCompare(b.host) || byIndex(a, b);
        if (a.host || b.host) return a.host ? -1 : 1;
        return byIndex(a, b);
      });
  }
}

/** Active / All, then a case-insensitive search over host, URL and address. */
export function filterRows(
  rows: readonly RelayerRow[],
  filter: RelayerFilter,
  query: string,
): RelayerRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (filter === 'all' || r.status === 'active') &&
      (!q || r.url.toLowerCase().includes(q) || r.address.toLowerCase().includes(q)),
  );
}

export const scannedOf = (count: bigint) =>
  Number(count < BigInt(MAX_SCANNED) ? count : BigInt(MAX_SCANNED));

// ---------- Reads ----------

export const registryClient = (config: RegistryConfig, rpcUrl: string): PublicClient =>
  chainClient(config, rpcUrl);

type RawInfo = {
  url: string;
  staked: bigint;
  pending: bigint;
  unlockAt: bigint;
  registered: boolean;
};

/**
 * The stake token's symbol and decimals. The local test chain stakes a bare mock ERC-20 without either; it is minted
 * in 18-decimal units, so that chain alone falls back to those. Anywhere else a token without them is an error.
 */
async function readStakeMeta(
  client: PublicClient,
  config: RegistryConfig,
  token: Address,
): Promise<[string, number]> {
  try {
    const [symbol, decimals] = (await readMany(client, config, [
      { address: token, abi: erc20Abi, functionName: 'symbol' },
      { address: token, abi: erc20Abi, functionName: 'decimals' },
    ])) as [string, number];
    return [symbol, Number(decimals)];
  } catch (e) {
    if (config.chain === 'local') return ['TEST', 18];
    throw e;
  }
}

export async function readRegistry(config: RegistryConfig, rpcUrl: string): Promise<LiveRegistry> {
  const client = registryClient(config, rpcUrl);
  const reg = { address: config.address, abi: moorRelayersAbi };
  const [token, minStake, keepStake, unstakeDelay, router, count, listed] = (await readMany(
    client,
    config,
    [
      { ...reg, functionName: 'stakeToken' },
      { ...reg, functionName: 'minStake' },
      { ...reg, functionName: 'keepStake' },
      { ...reg, functionName: 'unstakeDelay' },
      { ...reg, functionName: 'router' },
      { ...reg, functionName: 'relayerCount' },
      { ...reg, functionName: 'activeRelayers', args: [0n, BigInt(MAX_SCANNED)] },
    ],
  )) as [Address, bigint, bigint, bigint, Address, bigint, readonly Address[]];
  const active = new Set(listed.map((a) => getAddress(a)));
  const scanned = scannedOf(count);
  const hasRouter = router !== zeroAddress;
  const [[symbol, decimals], second] = await Promise.all([
    readStakeMeta(client, config, token),
    readMany(client, config, [
      ...(hasRouter ? [{ address: router, abi: moorRelayAbi, functionName: 'burnBps' }] : []),
      ...Array.from({ length: scanned }, (_, i) => ({
        ...reg,
        functionName: 'relayerAt',
        args: [BigInt(i)],
      })),
    ]),
  ]);
  const burnBps = hasRouter ? Number(second[0]) : null;
  const addresses = second.slice(hasRouter ? 1 : 0) as Address[];
  const rules: RegistryRules = {
    token: { address: token, symbol, decimals },
    minStake,
    keepStake,
    unstakeDelay: Number(unstakeDelay),
    router: hasRouter ? router : null,
    burnBps,
  };
  const [infos, relays] = await Promise.all([
    readMany(
      client,
      config,
      addresses.map((a) => ({ ...reg, functionName: 'relayerInfo', args: [a] })),
    ) as Promise<RawInfo[]>,
    hasRouter && config.fromBlock !== null
      ? scanRelays(client, config, router).catch(() => null)
      : Promise.resolve(null),
  ]);
  const { rows, totalActiveStake } = toRows(
    addresses.map((raw, index) => {
      const info = infos[index]!;
      const address = getAddress(raw);
      return {
        address,
        url: info.url,
        active: active.has(address),
        staked: info.staked,
        pending: info.pending,
        unlockAt: Number(info.unlockAt),
        index,
      };
    }),
  );
  return {
    config,
    rules,
    relayers: rows,
    total: Number(count),
    scanned,
    totalActiveStake,
    relays,
  };
}

export async function readRelayerAccount(
  live: Pick<LiveRegistry, 'config' | 'rules'>,
  rpcUrl: string,
  me: Address,
): Promise<RelayerAccount> {
  const { config, rules } = live;
  const client = registryClient(config, rpcUrl);
  const [info, active, wallet, allowance] = (await readMany(client, config, [
    { address: config.address, abi: moorRelayersAbi, functionName: 'relayerInfo', args: [me] },
    { address: config.address, abi: moorRelayersAbi, functionName: 'isActive', args: [me] },
    { address: rules.token.address, abi: erc20Abi, functionName: 'balanceOf', args: [me] },
    {
      address: rules.token.address,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [me, config.address],
    },
  ])) as [RawInfo, boolean, bigint, bigint];
  return {
    address: me,
    registered: info.registered,
    url: info.url,
    active,
    staked: info.staked,
    pending: info.pending,
    unlockAt: Number(info.unlockAt),
    wallet,
    allowance,
  };
}

// ---------- Relay log (optional: needs VITE_MOOR_REGISTRY_BLOCK and a router) ----------

type LogCache = { scannedTo: bigint; stats: Map<string, RelayStats & { lastBlock: bigint }> };
const logCaches = new Map<string, LogCache>();
const blockTimes = new Map<bigint, number>();

const relayedEvent = moorRelayAbi.find((e) => e.type === 'event' && e.name === 'Relayed')!;

/** Counts each relayer's relays through the router since the configured block; a refresh scans only new blocks. */
async function scanRelays(
  client: PublicClient,
  config: RegistryConfig,
  router: Address,
): Promise<RelayLog> {
  const key = `${config.chain}:${router}`;
  const cache: LogCache = logCaches.get(key) ?? {
    scannedTo: (config.fromBlock ?? 0n) - 1n,
    stats: new Map(),
  };
  const head = await client.getBlockNumber();
  for (let from = cache.scannedTo + 1n; from <= head; from += config.pageSize) {
    const to = from + config.pageSize - 1n > head ? head : from + config.pageSize - 1n;
    const logs = await client.getLogs({
      address: router,
      event: relayedEvent,
      fromBlock: from,
      toBlock: to,
      strict: true,
    });
    for (const log of logs) {
      const k = log.args.relayer.toLowerCase();
      const s = cache.stats.get(k) ?? { count: 0, last: null, burned: 0n, lastBlock: 0n };
      cache.stats.set(k, {
        count: s.count + 1,
        last: null,
        burned: s.burned + log.args.burned,
        lastBlock: log.blockNumber > s.lastBlock ? log.blockNumber : s.lastBlock,
      });
    }
    cache.scannedTo = to;
  }
  // Only a fully scanned range is kept, so a failed page is read again next time.
  logCaches.set(key, cache);
  const missing = [...new Set([...cache.stats.values()].map((s) => s.lastBlock))].filter(
    (b) => !blockTimes.has(b),
  );
  await Promise.all(
    missing.map(async (b) => {
      const blk = await client.getBlock({ blockNumber: b });
      blockTimes.set(b, Number(blk.timestamp));
    }),
  );
  return new Map(
    [...cache.stats].map(([k, s]) => [
      k,
      { count: s.count, burned: s.burned, last: blockTimes.get(s.lastBlock) ?? null },
    ]),
  );
}
