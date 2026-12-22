import { useEffect, useSyncExternalStore } from 'react';
import { chainOf, type ChainId, type Symbol } from './market';
import { NETWORKS } from './onchain';
import { ROBINHOOD_UNISWAP } from './robinhoodVenues';

/**
 * How much each listed token traded in the last day, which orders the token picker, and how much sits in its pools. Read from GeckoTerminal (public,
 * no key) when a picker opens. Every reader asks for the same whole list, so a request never says which tokens a
 * wallet holds, what is being searched or what gets picked.
 */
const API = 'https://api.geckoterminal.com/api/v2/networks';

type Listed = Exclude<ChainId, 'local'>;

const NETWORK_ID: Record<Listed, string> = {
  robinhood: 'robinhood',
  ethereum: 'eth',
  base: 'base',
  arbitrum: 'arbitrum',
  optimism: 'optimism',
  bnb: 'bsc',
};

const LISTED = Object.keys(NETWORK_ID) as Listed[];

/** A native coin trades through its wrapped token. */
const WRAPPED: Record<Listed, string> = {
  robinhood: ROBINHOOD_UNISWAP.weth,
  ethereum: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  base: '0x4200000000000000000000000000000000000006',
  arbitrum: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
  optimism: '0x4200000000000000000000000000000000000006',
  bnb: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
};

const TTL_MS = 5 * 60_000;
/** Saved figures this old still order the list while newer ones are read. */
const KEEP_MS = 60 * 60_000;
/** The list waits this long for its order at most, then shows without it. */
const TIMEOUT_MS = 2_500;
const KEY = 'moor:volumes:v1';

/** Dollars traded in the last 24 hours, and held in the token's pools now. */
export type Traded = { volume: number; tvl: number | null };
export type ChainVolumes = Partial<Record<Symbol, Traded>>;
export type Volumes = Partial<Record<ChainId, ChainVolumes>>;
type ReadAt = Partial<Record<Listed, number>>;
/** `pending` until the first read settles; a network that never answered is missing from `by`. */
type State = { pending: boolean; by: Volumes };

// The service answers only a handful of requests a minute, so each network's figures are kept between visits and only
// the ones that are missing or stale are asked for again.
let readAt: ReadAt = {};
let state: State = { pending: true, by: {} };
try {
  const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as {
    by: Volumes;
    readAt: ReadAt;
  } | null;
  const fresh = LISTED.filter(
    (c) => kept?.by?.[c] && Date.now() - (kept.readAt?.[c] ?? 0) < KEEP_MS,
  );
  if (kept && fresh.length) {
    readAt = Object.fromEntries(fresh.map((c) => [c, kept.readAt[c]]));
    state = {
      pending: false,
      by: withLocal(Object.fromEntries(fresh.map((c) => [c, kept.by[c]]))),
    };
  }
} catch {
  // Unreadable: it is read afresh.
}

/** The dev chain forks Robinhood Chain, so its tokens trade there. */
function withLocal(by: Volumes): Volumes {
  return by.robinhood ? { ...by, local: by.robinhood } : by;
}

let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

const addresses = (chain: Listed): [Symbol, string][] => [
  [chainOf(chain).native, WRAPPED[chain]],
  ...Object.entries(NETWORKS[chain].tokens).map(([s, t]): [Symbol, string] => [s, t!.address]),
];

export const volumeUrl = (chain: Listed) =>
  `${API}/${NETWORK_ID[chain]}/tokens/multi/${addresses(chain)
    .map(([, a]) => a.toLowerCase())
    .join(',')}`;

type Body = {
  data?: {
    attributes?: {
      address?: string;
      volume_usd?: { h24?: string | null };
      total_reserve_in_usd?: string | null;
    };
  }[];
};

const dollars = (v: unknown) => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Each listed token's figures out of an answer; one with no readable volume is left out. */
export function parseVolumes(chain: Listed, body: Body): ChainVolumes {
  const byAddress = new Map(
    (Array.isArray(body.data) ? body.data : []).map((t) => [
      t.attributes?.address?.toLowerCase(),
      {
        volume: dollars(t.attributes?.volume_usd?.h24),
        tvl: dollars(t.attributes?.total_reserve_in_usd),
      },
    ]),
  );
  const out: ChainVolumes = {};
  for (const [symbol, address] of addresses(chain)) {
    const read = byAddress.get(address.toLowerCase());
    if (read && read.volume !== null) out[symbol] = { volume: read.volume, tvl: read.tvl };
  }
  return out;
}

async function read(chain: Listed): Promise<ChainVolumes> {
  const res = await fetch(volumeUrl(chain), {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Volumes ${res.status}`);
  const volumes = parseVolumes(chain, (await res.json()) as Body);
  if (!Object.keys(volumes).length) throw new Error('No volumes in response');
  return volumes;
}

const stale = () => LISTED.filter((c) => Date.now() - (readAt[c] ?? 0) >= TTL_MS);

/** Reads the networks whose figures are missing or stale; one that fails keeps its last good ones, if any. */
export function refreshVolumes(): Promise<void> {
  inflight ??= (async () => {
    const chains = stale();
    const answers = await Promise.allSettled(chains.map(read));
    const by = { ...state.by };
    answers.forEach((a, i) => {
      if (a.status !== 'fulfilled') return;
      by[chains[i]!] = a.value;
      readAt[chains[i]!] = Date.now();
    });
    state = { pending: false, by: withLocal(by) };
    inflight = null;
    try {
      localStorage.setItem(KEY, JSON.stringify({ by, readAt }));
    } catch {
      // Storage full or blocked: the figures are only read again sooner.
    }
    listeners.forEach((l) => l());
  })();
  return inflight;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** The volumes as last read. */
export const useVolumes = (): State => useSyncExternalStore(subscribe, () => state);

/** The volumes, with whatever is missing or stale read again once, when a picker opens. */
export function useFreshVolumes(): State {
  useEffect(() => {
    if (stale().length) void refreshVolumes();
  }, []);
  return useVolumes();
}
