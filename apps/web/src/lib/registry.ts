import { useEffect, useSyncExternalStore } from 'react';
import {
  CHAINS,
  poolLive,
  setLocalRelayers,
  type Chain,
  type ChainId,
  setStakedRelayers,
  type StakedRelayer,
  type Symbol,
} from './market';
import {
  MULTICALL3,
  NETWORKS,
  decodeAggregate3,
  encodeAggregate3,
  gasPriceWei,
  hexWord,
  rpc,
} from './onchain';
import { LOCAL_CHAIN } from './localChain';
import { SOLANA_CHAIN } from './solanaChain';
import { commonPrice } from './relayPrice';
import { trimTrailingSlashes } from './text';

/**
 * Relayers staked in RelayerRegistry (moor-core `packages/contracts/src/RelayerRegistry.sol`), one registry on Robinhood
 * Chain for every chain Moor serves. The app reads who is active and the URL each one registered, then asks each relayer
 * for its fees. Nothing here sends the user's address anywhere: the registry calls and the fee requests are the same
 * for every visitor.
 *
 * Fee document, served by each relayer (there is no Moor fee API):
 *
 *   GET {url}/fees  ->  {"version":1,"fees":{"<chainId>":{"<tokenAddressLowercase>":"<fee in base units, decimal string>"}}}
 *
 * The fee is the least that relayer takes per transaction for that token on that chain; what it is paid is the common
 * price (relayPrice.ts), or its own fee where that is higher. The native coin uses
 * 0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee. A relayer whose document is missing, malformed or larger than
 * FEE_DOC_MAX_BYTES is skipped, and so is a token or chain it does not list. Relayers must serve /fees over https with
 * "Access-Control-Allow-Origin: *" (no cookies are sent), or browsers cannot read it.
 */

const isAddress = (v: unknown): v is string =>
  typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v.trim());

const env = (import.meta.env ?? {}) as Record<string, unknown>;

/** RelayerRegistry on Robinhood Chain, from VITE_MOOR_REGISTRY; null until it is deployed. */
export const MOOR_REGISTRY: string | null = (() => {
  const v = env.VITE_MOOR_REGISTRY;
  return isAddress(v) ? v.trim() : null;
})();

/** An active relayer: where it answers and what it has staked. */
type ActiveRelayer = { address: string; url: string; staked: bigint };

export type FirstRelayer = Pick<ActiveRelayer, 'address' | 'url'>;

/**
 * Moor's own relayer, named by the build. It is the one offered until the registry exists (ADR-0065); from then on
 * the registry alone says who relays, and Moor's relayer is in it on the same terms as every other.
 */
export function firstRelayer(
  registry: string | null,
  address: unknown,
  url: unknown,
): ActiveRelayer | null {
  if (registry || !isAddress(address) || typeof url !== 'string' || !url.trim()) return null;
  return { address: address.trim(), url: url.trim(), staked: 0n };
}

/** Set while Moor's own relayer is the only one there is. */
export const FIRST_RELAYER = firstRelayer(
  MOOR_REGISTRY,
  env.VITE_MOOR_RELAYER_ADDRESS,
  env.VITE_MOOR_RELAYER_URL,
);

/** Selectors checked with `cast sig`. */
const SEL = { relayerCount: '0xcf1a7a21', activeRelayers: '0x9c327b9a', relayerInfo: '6fa192ff' };

const NATIVE_FEE_KEY = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const PAGE_SIZE = 50;
/** The list is append-only and never pruned, so the scan stops somewhere; entries past this are not offered. */
const MAX_SCANNED = 500;
const MAX_URL_LENGTH = 256;
const FEE_TIMEOUT_MS = 4000;
const FEE_DOC_MAX_BYTES = 16_384;
const MAX_FEE_CHAINS = 64;
const MAX_FEE_TOKENS = 64;
/** A fee in base units. 2^128 has 39 digits; anything longer is not a fee. */
const FEE_AMOUNT = /^(0|[1-9]\d{0,38})$/;
const REFRESH_MS = 60_000;
/** A relayer that missed an answer is asked again this soon, and for this long goes by the fees it last published. */
const ASK_AGAIN_MS = 15_000;
const MISSED_FOR_MS = 5 * 60_000;

const strip = (hex: string) => hex.replace(/^0x/, '');
const wordAt = (data: string, byte: number) =>
  BigInt(`0x${data.slice(byte * 2, byte * 2 + 64) || '0'}`);
const offsetAt = (data: string, byte: number) => {
  const v = wordAt(data, byte);
  if (v > BigInt(data.length / 2)) throw new Error('Bad ABI offset');
  return Number(v);
};

export function decodeCount(hex: string) {
  return wordAt(strip(hex), 0);
}

/** activeRelayers returns address[]: offset, length, then one address per word. */
export function decodeAddresses(hex: string) {
  const data = strip(hex);
  const start = offsetAt(data, 0);
  const length = offsetAt(data, start);
  if (data.length < (start + 32 + length * 32) * 2) throw new Error('Short address array');
  return Array.from(
    { length },
    (_, i) => `0x${data.slice((start + 32 + i * 32) * 2 + 24, (start + 64 + i * 32) * 2)}`,
  );
}

/** relayerInfo returns the Relayer struct (string url, uint256 staked, uint256 pending, uint64 unlockAt, bool registered). */
export function decodeRelayerInfo(hex: string) {
  const data = strip(hex);
  const tuple = offsetAt(data, 0);
  const urlStart = tuple + offsetAt(data, tuple);
  const length = offsetAt(data, urlStart);
  if (length === 0 || length > MAX_URL_LENGTH) throw new Error('Bad URL length');
  const bytes = data.slice((urlStart + 32) * 2, (urlStart + 32 + length) * 2);
  if (bytes.length !== length * 2) throw new Error('Short URL');
  const codes = bytes.match(/../g)!.map((b) => parseInt(b, 16));
  // The registry only accepts printable ASCII without spaces; anything else means the bytes were not read right.
  if (codes.some((c) => c < 0x21 || c > 0x7e)) throw new Error('Bad URL bytes');
  return {
    url: String.fromCharCode(...codes),
    staked: wordAt(data, tuple + 32),
    pending: wordAt(data, tuple + 64),
    unlockAt: wordAt(data, tuple + 96),
    registered: wordAt(data, tuple + 128) === 1n,
  };
}

export type FeeDoc = Record<string, Record<string, bigint>>;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Strict check of a relayer's fee document; null when anything about it is off. */
export function parseFees(text: string): FeeDoc | null {
  if (text.length > FEE_DOC_MAX_BYTES) return null;
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isPlainObject(doc) || doc.version !== 1 || !isPlainObject(doc.fees)) return null;
  const chains = Object.entries(doc.fees);
  if (chains.length > MAX_FEE_CHAINS) return null;
  const out: FeeDoc = {};
  for (const [chainId, tokens] of chains) {
    if (!/^[1-9]\d{0,9}$/.test(chainId) || !isPlainObject(tokens)) return null;
    const entries = Object.entries(tokens);
    if (entries.length > MAX_FEE_TOKENS) return null;
    const fees: Record<string, bigint> = {};
    for (const [token, amount] of entries) {
      if (!/^0x[0-9a-f]{40}$/.test(token)) return null;
      if (typeof amount !== 'string' || !FEE_AMOUNT.test(amount)) return null;
      fees[token] = BigInt(amount);
    }
    out[chainId] = fees;
  }
  return out;
}

/**
 * Only https, no credentials in the URL. `allowHttp` lets plain http through to a loopback host, for the dev-only local
 * relayer; a production build drops that branch.
 */
const relayerUrl = (url: string, path: `/${string}`, allowHttp: boolean) => {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const local =
    import.meta.env.DEV &&
    allowHttp &&
    u.protocol === 'http:' &&
    (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  if ((u.protocol !== 'https:' && !local) || u.username || u.password) return null;
  u.search = '';
  u.hash = '';
  u.pathname = `${trimTrailingSlashes(u.pathname)}${path}`;
  return u.toString();
};

export const feeUrl = (url: string, allowHttp = false) => relayerUrl(url, '/fees', allowHttp);

/** Reads at most `max` bytes, so a relayer cannot stall the page with a huge reply. */
async function readCapped(res: Response, max: number) {
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > max || !res.body) return null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(all);
}

/** What a relayer answers at `target`; null when it does not, or answers with an error or too much. */
async function askRelayer(target: string | null): Promise<string | null> {
  if (!target) return null;
  try {
    const res = await fetch(target, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(FEE_TIMEOUT_MS),
    });
    return res.ok ? await readCapped(res, FEE_DOC_MAX_BYTES) : null;
  } catch {
    return null;
  }
}

export async function fetchFees(url: string, allowHttp = false): Promise<FeeDoc | null> {
  const text = await askRelayer(feeUrl(url, allowHttp));
  return text === null ? null : parseFees(text);
}

/**
 * Whether a relayer would send a transaction on one chain right now, the fee it asks for in the native coin, and the
 * address it says it sends from, in lowercase.
 */
export type RelayerHealth = { ready: boolean; fee: bigint; relayer: string | null };

/** Strict check of a relayer's /health answer for one chain; null when anything about it is off. */
export function parseHealth(text: string, chainId: number): RelayerHealth | null {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isPlainObject(doc) || !Array.isArray(doc.chains)) return null;
  const chain: unknown = doc.chains.find((c) => isPlainObject(c) && c.chainId === chainId);
  if (!isPlainObject(chain) || typeof chain.fee !== 'string' || !FEE_AMOUNT.test(chain.fee))
    return null;
  return {
    ready: chain.ready === true && doc.paused !== true,
    fee: BigInt(chain.fee),
    relayer: isAddress(doc.relayer) ? doc.relayer.trim().toLowerCase() : null,
  };
}

export async function fetchHealth(url: string, chainId: number): Promise<RelayerHealth | null> {
  const text = await askRelayer(relayerUrl(url, '/health', false));
  return text === null ? null : parseHealth(text, chainId);
}

/** Fees in token units per app chain and symbol, for the chains and tokens the app knows. */
export function feesBySymbol(
  doc: FeeDoc,
  chains: readonly Chain[] = CHAINS,
): StakedRelayer['fees'] {
  const out: StakedRelayer['fees'] = {};
  for (const chain of chains) {
    const quoted = doc[String(NETWORKS[chain.id].chainId)];
    if (!quoted) continue;
    const bySymbol: Partial<Record<Symbol, number>> = {};
    const native = quoted[NATIVE_FEE_KEY];
    if (native !== undefined) bySymbol[chain.native] = Number(native) / 1e18;
    for (const [symbol, t] of Object.entries(NETWORKS[chain.id].tokens) as [
      Symbol,
      { address: string; decimals: number },
    ][]) {
      const fee = quoted[t.address.toLowerCase()];
      if (fee !== undefined) bySymbol[symbol] = Number(fee) / 10 ** t.decimals;
    }
    out[chain.id] = bySymbol;
  }
  return out;
}

const call = (url: string, to: string, data: string) =>
  rpc(url, 'eth_call', [{ to, data }, 'latest']);

/** `router()`, checked with `cast sig`. */
const SEL_ROUTER = '0xf887ea40';

/**
 * The relay router the relayers offered on `chain` send through: the one the registry deployed (ADR-0043 F3), or the
 * one the build names. The registry is on Robinhood Chain and so is its router, so the other chains go by the build
 * alone. Null without a router.
 */
export async function readRelayRouter(chain: string): Promise<string | null> {
  const [url, registry, named] =
    chain === 'local'
      ? [LOCAL_CHAIN?.rpc, LOCAL_CHAIN?.registry, LOCAL_CHAIN?.relayRouter]
      : [
          NETWORKS.robinhood.rpc,
          chain === 'robinhood' ? MOOR_REGISTRY : null,
          env[`VITE_MOOR_RELAY_ROUTER_${chain.toUpperCase()}`],
        ];
  if (!registry) return isAddress(named) ? named.trim() : null;
  if (!url) return null;
  const word = String(await call(url, registry, SEL_ROUTER));
  const address = `0x${word.slice(-40)}`;
  return /^0x0{40}$/.test(address) ? null : address;
}

/** `burnBps()`, checked with `cast sig`. */
const SEL_BURN_BPS = '0x53deb3d6';

/** The share of a relayer's fee that is burned on `chain`; it can only change with a vote, so it is read once. */
const burnShares = new Map<string, Promise<number>>();
function burnShare(chain: ChainId): Promise<number> {
  const read = async () => {
    const hasRegistry = chain === 'local' ? LOCAL_CHAIN?.registry : MOOR_REGISTRY;
    // The router of the time before the registry burns nothing.
    const router = hasRegistry ? await readRelayRouter(chain) : null;
    return router ? Number(decodeCount(await call(NETWORKS[chain].rpc, router, SEL_BURN_BPS))) : 0;
  };
  let share = burnShares.get(chain);
  if (!share) {
    share = read();
    share.catch(() => burnShares.delete(chain));
    burnShares.set(chain, share);
  }
  return share;
}

/** What the common price is worked out from; null when the chain does not say, and relayers are paid their own fee. */
const gasTerms = (chain: ChainId) =>
  Promise.all([gasPriceWei(chain), burnShare(chain)]).catch(() => null);

/** `docs` with every fee below the common price of `chain` raised to it, and whether there is such a price. */
export function atCommonPrice(
  docs: (FeeDoc | null)[],
  chain: ChainId,
  terms: readonly [gasPrice: bigint, burnBps: number] | null,
): { docs: (FeeDoc | null)[]; hasPrice: boolean } {
  const id = String(NETWORKS[chain].chainId);
  const quotes = docs.flatMap((doc) => doc?.[id]?.[NATIVE_FEE_KEY] ?? []);
  const price = terms ? commonPrice(...terms, quotes) : undefined;
  if (price === undefined) return { docs, hasPrice: false };
  const raised = docs.map((doc) => {
    const quote = doc?.[id]?.[NATIVE_FEE_KEY];
    if (!doc || quote === undefined || quote >= price) return doc;
    return { ...doc, [id]: { ...doc[id], [NATIVE_FEE_KEY]: price } };
  });
  return { docs: raised, hasPrice: true };
}

/**
 * Every active relayer with its URL and stake, read from the registry. Throws when the registry cannot be read.
 * `multicall` false reads each relayer with its own call, for a chain without Multicall3 (the local test chain).
 */
export async function readActiveRelayers(
  registry: string,
  rpcUrl: string,
  multicall = true,
): Promise<ActiveRelayer[]> {
  const count = decodeCount(await call(rpcUrl, registry, SEL.relayerCount));
  const scanned = Number(count < BigInt(MAX_SCANNED) ? count : BigInt(MAX_SCANNED));
  const pages = await Promise.all(
    Array.from({ length: Math.ceil(scanned / PAGE_SIZE) }, (_, i) =>
      call(
        rpcUrl,
        registry,
        SEL.activeRelayers +
          hexWord(i * PAGE_SIZE) +
          hexWord(Math.min(PAGE_SIZE, scanned - i * PAGE_SIZE)),
      ).then(decodeAddresses),
    ),
  );
  const addresses = pages.flat();
  if (addresses.length === 0) return [];
  const infoCalls = addresses.map((a) => ({
    target: registry,
    data: SEL.relayerInfo + hexWord(a),
  }));
  const infos: (string | null)[] = multicall
    ? decodeAggregate3(await call(rpcUrl, MULTICALL3, encodeAggregate3(infoCalls)))
    : await Promise.all(infoCalls.map((c) => call(rpcUrl, c.target, c.data).catch(() => null)));
  return addresses.flatMap((address, i) => {
    const raw = infos[i];
    if (!raw) return [];
    try {
      const info = decodeRelayerInfo(raw);
      return info.registered ? [{ address, url: info.url, staked: info.staked }] : [];
    } catch {
      return [];
    }
  });
}

/** The relayers every chain is offered, with their fee documents, as the engine takes them. */
let stakedListings: LocalRelayer[] = [];
export const registryRelayers = () => stakedListings;

const asideUntil = new Map<string, number>();

/** Leaves a relayer out for a while, so the next try goes to another one or to the user's own wallet. */
export function setRelayerAside(address: string, seconds: number) {
  asideUntil.set(address.toLowerCase(), Date.now() + seconds * 1000);
}

const lastFees = new Map<string, { at: number; doc: FeeDoc }>();
const isMissing = (address: string) => (lastFees.get(address.toLowerCase())?.at ?? 0) < lastAttempt;

/**
 * The fees `relayer` publishes; null when it is set aside, or none of its answers could be read for minutes. One lost
 * answer is not enough to leave it out: with no relayer, a payment goes out from the user's own wallet for all to see.
 */
export async function offeredFees(
  { address, url }: Pick<ActiveRelayer, 'address' | 'url'>,
  allowHttp = false,
): Promise<FeeDoc | null> {
  const key = address.toLowerCase();
  if (Date.now() < (asideUntil.get(key) ?? 0)) return null;
  const doc = await fetchFees(url, allowHttp);
  if (doc) {
    lastFees.set(key, { at: Date.now(), doc });
    return doc;
  }
  const known = lastFees.get(key);
  return known && Date.now() - known.at < MISSED_FOR_MS ? known.doc : null;
}

/** `active` with what each one is paid; one without any fee to offer is left out. `priced` names the chains with a common price. */
async function withFees(
  active: ActiveRelayer[],
): Promise<{ relayers: StakedRelayer[]; priced: ChainId[] }> {
  const chains = CHAINS.map((c) => c.id).filter((id) => id !== 'local' && poolLive(id));
  const [quoted, terms] = await Promise.all([
    Promise.all(active.map((r) => offeredFees(r))),
    Promise.all(chains.map(gasTerms)),
  ]);
  const priced: ChainId[] = [];
  const docs = chains.reduce((before, chain, i) => {
    const { docs: raised, hasPrice } = atCommonPrice(before, chain, terms[i] ?? null);
    if (hasPrice) priced.push(chain);
    return raised;
  }, quoted);
  stakedListings = active.flatMap((r, i) => {
    const doc = docs[i];
    return doc ? [{ address: r.address as `0x${string}`, url: r.url, feeByChain: doc }] : [];
  });
  const relayers = active.flatMap((r, i) => {
    const doc = docs[i];
    if (!doc) return [];
    return [
      {
        ...r,
        short: `${r.address.slice(0, 6)}…${r.address.slice(-4)}`,
        host: new URL(r.url).host,
        fees: feesBySymbol(doc),
      },
    ];
  });
  return { relayers, priced };
}

/**
 * Dev only: the relayers in the local test chain's own registry, or the one its settings name, with their fee
 * documents as the engine's RelayClient takes them. Plain http is allowed here because the URLs are on localhost.
 */
export type LocalRelayer = {
  address: `0x${string}`;
  url: string;
  feeByChain: FeeDoc;
};

let localListings: LocalRelayer[] = [];
export const localRelayers = () => localListings;

async function loadLocalRelayers() {
  if (!LOCAL_CHAIN) return;
  const { registry, relayer, rpc: rpcUrl } = LOCAL_CHAIN;
  const active = registry
    ? await readActiveRelayers(registry, rpcUrl, false)
    : relayer
      ? [{ ...relayer, staked: 0n }]
      : [];
  const [quoted, terms] = await Promise.all([
    Promise.all(active.map((r) => offeredFees(r, true))),
    gasTerms('local'),
  ]);
  const { docs, hasPrice } = atCommonPrice(quoted, 'local', terms);
  const chainKey = String(LOCAL_CHAIN.chainId);
  const stakes = new Map(active.map((r) => [r.address, r.staked]));
  localListings = active.flatMap((r, i) => {
    const doc = docs[i];
    if (!doc?.[chainKey]?.[NATIVE_FEE_KEY]) return [];
    return [{ address: r.address as `0x${string}`, url: r.url, feeByChain: doc }];
  });
  setLocalRelayers(
    localListings.map((r) => ({
      address: r.address,
      short: `${r.address.slice(0, 6)}…${r.address.slice(-4)}`,
      url: r.url,
      host: new URL(r.url).host,
      staked: stakes.get(r.address) ?? 0n,
      fees: { local: { ETH: Number(r.feeByChain[chainKey]?.[NATIVE_FEE_KEY] ?? 0n) / 1e18 } },
    })),
    hasPrice,
  );
}

export type RegistryStatus = 'off' | 'loading' | 'ready' | 'failed';

let state: { status: RegistryStatus; relayers: StakedRelayer[] } = {
  status: MOOR_REGISTRY || FIRST_RELAYER ? 'loading' : 'off',
  relayers: [],
};
let lastAttempt = 0;
let localAttempt = 0;
let solanaAttempt = 0;
let inFlight = false;
const listeners = new Set<() => void>();
/** Fees follow the gas price and relayers come and go, so a page in front of someone keeps up with both. */
const keepUp = () => {
  if (document.visibilityState === 'visible') void refreshRegistry();
};
let ticking: ReturnType<typeof setInterval> | undefined;
const subscribe = (l: () => void) => {
  if (listeners.size === 0) {
    ticking = setInterval(keepUp, REFRESH_MS / 4);
    document.addEventListener('visibilitychange', keepUp);
  }
  listeners.add(l);
  return () => {
    listeners.delete(l);
    if (listeners.size > 0) return;
    clearInterval(ticking);
    document.removeEventListener('visibilitychange', keepUp);
  };
};
const publish = (next: typeof state) => {
  state = next;
  listeners.forEach((l) => l());
};

/**
 * Reads the relayers and their fees again, at most once a minute unless one of them just proved the last list wrong.
 * A failed refresh keeps the last list it read.
 */
export async function refreshRegistry({ now = false } = {}) {
  if (now) lastAttempt = localAttempt = solanaAttempt = 0;
  if (
    import.meta.env.DEV &&
    (LOCAL_CHAIN?.registry || LOCAL_CHAIN?.relayer) &&
    !(localAttempt && Date.now() - localAttempt < REFRESH_MS)
  ) {
    localAttempt = Date.now();
    // A failed read (the relayer still starting) is tried again on the next call rather than a minute later.
    void loadLocalRelayers().then(
      () => publish({ ...state }),
      () => {
        localAttempt = 0;
      },
    );
  }
  if (SOLANA_CHAIN && !(solanaAttempt && Date.now() - solanaAttempt < REFRESH_MS)) {
    solanaAttempt = Date.now();
    void import('./solanaRelayers')
      .then(({ loadSolanaRelayers }) => loadSolanaRelayers())
      .then(
        () => publish({ ...state }),
        () => {
          solanaAttempt = 0;
        },
      );
  }
  if (state.status === 'off' || inFlight) return;
  if (lastAttempt && Date.now() - lastAttempt < REFRESH_MS) return;
  inFlight = true;
  lastAttempt = Date.now();
  try {
    const active = MOOR_REGISTRY
      ? await readActiveRelayers(MOOR_REGISTRY, NETWORKS.robinhood.rpc)
      : FIRST_RELAYER
        ? [FIRST_RELAYER]
        : [];
    const { relayers, priced } = await withFees(active);
    if (active.some(({ address }) => isMissing(address))) {
      lastAttempt += ASK_AGAIN_MS - REFRESH_MS;
    }
    setStakedRelayers(relayers, priced);
    publish({ status: 'ready', relayers });
  } catch {
    // Unreadable before any success: no relayer is offered, as when no registry is set. Until one is, the wallet pays
    // and is seen, so the next try does not wait a minute.
    if (state.status !== 'ready') {
      lastAttempt += ASK_AGAIN_MS - REFRESH_MS;
      publish({ status: 'failed', relayers: [] });
    }
  } finally {
    inFlight = false;
  }
}

/** The relayers as last read; the first caller starts the read. */
export function useRegistry() {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  useEffect(() => {
    if (!lastAttempt) void refreshRegistry();
  }, []);
  return snapshot;
}
