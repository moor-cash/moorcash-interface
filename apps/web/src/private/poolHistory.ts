import {
  GROUP_LEAVES,
  KEPT_LEAVES,
  inTurns,
  readAheadSource,
  readPoolContext,
  receiptWitness,
  rpcEventSource,
  witnessedSource,
} from '@moor/shielded';
import type {
  NodeLimits,
  PackedPart,
  PoolContext,
  PoolEvent,
  ReadAheadSource,
} from '@moor/shielded';
import { createPublicClient, defineChain, getAddress, http, isAddressEqual, withRetry } from 'viem';
import type { Chain, Hex, PublicClient } from 'viem';

import { nodes, patiently } from '../lib/nodes';
import { nodesOf } from '../lib/onchain';
import type { PoolChain } from '../lib/poolChains';
import { PACKED } from './history';
import type { PackedFile } from './history';
import { listedSource } from './listedSource';
import { logFetch } from './logFetch';
import { steadySource } from './scanSource';

/** Blocks per request the spare history nodes serve; they refuse more. */
const SPARE_PAGE = 10_000n;

/** What a node gets before another one takes over: when it is up, a page of the scan takes well under a second. */
const BEFORE_SPARE = { timeout: 5_000, retryCount: 3, retryDelay: 300 };

/** For logs: the time goes to an answer that is still coming in, and a node that sends nothing is given up long before. */
const LOGS = { fetchFn: logFetch(10_000), timeout: 120_000 };
const LOGS_BEFORE_SPARE = { ...BEFORE_SPARE, ...LOGS, fetchFn: logFetch(BEFORE_SPARE.timeout) };

/** A free node turns away a long first scan now and then, so it waits longer between tries. */
const PATIENTLY = { ...LOGS, retryCount: 6, retryDelay: 500 };
/** The scan itself waits for the spare one, and looks after the main node meanwhile (scanSource.ts). */
const ON_SPARE = { ...LOGS, retryCount: 1, retryDelay: 500 };

/** Block headers in one request, and in all under way: what Robinhood Chain's spare node kept up with (2026-12-25). */
const HEADERS_PER_REQUEST = 50;
const HEADERS_AT_ONCE = 100;
/** Requests for logs under way at the main node. It answered 16 at once as fast as 4 (2026-12-30). */
const LOGS_AT_ONCE = 8;

/**
 * For the node that confirms what the first one tells: it only has to look transactions up. The numbers are receipts a
 * request; the spare history nodes turn more than that away (2026-12-30).
 */
const TO_CONFIRM = { timeout: 3_000, retryCount: 0 };
const RECEIPTS_PER_REQUEST = 50;
const RECEIPTS_FROM_SPARE = 20;

/** Parts of the packed history on their way in at once. With more, a slow line leaves some of them waiting too long. */
const oneOfSix = inTurns(6);
const fetchPart = logFetch(10_000);
const PART_TRIES = 3;

/**
 * The hash is compared here and not by `fetch`, which would say nothing until the whole part is in: a slow line could
 * not be told from a dead one.
 */
async function loadPart({ url, integrity }: PackedFile): Promise<Uint8Array> {
  const answer = await fetchPart(url);
  const bytes = await answer.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-384', bytes));
  if (`sha384-${btoa(String.fromCharCode(...hash))}` !== integrity)
    throw new Error('A part of the packed history is not what it was.');
  return new Uint8Array(bytes);
}

const comingIn = new Map<string, Promise<Uint8Array>>();

/** A balance can open while the history read ahead of it still waits for the node: both then get the part that is on its way. */
async function partOf(file: PackedFile): Promise<Uint8Array> {
  let loading = comingIn.get(file.url);
  if (!loading) {
    loading = oneOfSix(() =>
      withRetry(() => loadPart(file), { retryCount: PART_TRIES - 1, delay: 500 }),
    ).finally(() => comingIn.delete(file.url));
    comingIn.set(file.url, loading);
  }
  // Its own copy, for the worker that takes it away.
  return (await loading).slice();
}

/** The history of this very pool that came with the app, if any. When a part does not load, the node is asked for it. */
function packedFor(chain: PoolChain): readonly PackedPart[] {
  const packed = chain.id === 'local' ? undefined : PACKED[chain.id];
  if (!packed || !isAddressEqual(getAddress(packed.pool), getAddress(chain.pool))) return [];
  return packed.parts.map((file) => ({
    to: file.to,
    leaves: file.leaves,
    root: file.root,
    load: () => partOf(file),
  }));
}

/** Who waits for the answers. Until someone does, a question no node answers is given up. */
interface Waiting {
  wanted: () => boolean;
  /** No node answered, and it is asked again. */
  onMiss: () => void;
  /** A node said where the chain is, or answered after a miss. */
  onAnswer: () => void;
  /** Two nodes tell different things, so both are asked again before anything counts. */
  onDispute: () => void;
}

/** What a private balance is opened from that is the same for every wallet. */
export interface PoolHistory {
  /** Reads an action cannot go on without: a lost connection makes them wait, not fail. */
  patient: PublicClient;
  source: ReadAheadSource;
  /** The scan reads from the spare node now. */
  onSpare: () => boolean;
  context: () => Promise<PoolContext>;
  follow: (by: Waiting) => void;
}

export const networkOf = (chain: PoolChain, rpcUrl: string): Chain =>
  defineChain({
    id: chain.chainId,
    name: chain.name,
    nativeCurrency: { name: chain.native, symbol: chain.native, decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });

function poolHistory(chain: PoolChain, rpcUrl: string) {
  let waiting: Waiting = {
    wanted: () => false,
    onMiss: () => undefined,
    onAnswer: () => undefined,
    onDispute: () => undefined,
  };
  let reached = false;
  let ahead: 'reading' | 'read' | 'failed' = 'reading';
  const network = networkOf(chain, rpcUrl);
  const asked = nodesOf(chain.id, rpcUrl);
  const patient = createPublicClient({
    chain: network,
    transport: patiently(nodes(asked), {
      wanted: () => waiting.wanted(),
      onMiss: () => waiting.onMiss(),
      onAnswer: () => waiting.onAnswer(),
    }),
  });
  const byDefault = rpcUrl === chain.rpc;
  const listed = byDefault ? chain.listed : null;
  const [logUrl, spare] =
    listed?.recentNodes ??
    (byDefault ? [chain.historyRpc ?? rpcUrl, chain.spareHistoryRpc] : [rpcUrl, null]);
  const logClient = createPublicClient({
    chain: network,
    transport: http(
      logUrl,
      logUrl === chain.historyRpc ? PATIENTLY : spare === null ? LOGS : LOGS_BEFORE_SPARE,
    ),
  });
  const [, otherNode] = asked;
  const headers = otherNode
    ? {
        client: createPublicClient({
          chain: network,
          transport: http(otherNode, {
            ...BEFORE_SPARE,
            batch: { batchSize: HEADERS_PER_REQUEST },
          }),
        }),
        atOnce: HEADERS_AT_ONCE,
      }
    : undefined;
  const pool = getAddress(chain.pool);
  /** The node each page of events came from. */
  const tellers = new WeakMap<readonly PoolEvent[], string>();
  // The configured forwarder, not this session's router: a payout missed by the scan would look unpaid for good.
  const forwarder = chain.feeForwarder ?? undefined;
  const eventsFrom = (url: string, node: PublicClient, pageSize: bigint, limits?: NodeLimits) => {
    const told = rpcEventSource(node, pool, forwarder, headers, limits);
    return {
      ...told,
      async events(fromBlock: bigint, toBlock: bigint) {
        const events = await told.events(fromBlock, toBlock);
        tellers.set(events, url);
        return events;
      },
      pageSize,
    };
  };
  // What a user's own node serves is not known, and a refused page is read in halves from the start, so it gets less.
  const { pageSize, severalUpTo, saveEvery, settledAfter, fromBlock: startBlock } = chain;
  const worthFrom = chain.sync?.worthFrom;
  const recent = steadySource(
    byDefault
      ? eventsFrom(logUrl, logClient, pageSize, {
          logsAtOnce: LOGS_AT_ONCE,
          ...(severalUpTo !== undefined && { severalUpTo }),
        })
      : eventsFrom(logUrl, logClient, pageSize < saveEvery ? pageSize : saveEvery),
    spare === null
      ? null
      : eventsFrom(
          spare,
          createPublicClient({ chain: network, transport: http(spare, ON_SPARE) }),
          SPARE_PAGE,
          { reservesLater: true },
        ),
    () => {
      reached = true;
      waiting.onAnswer();
    },
  );
  const steady = listed
    ? listedSource(listed, recent, {
        ...{ chain: network, client: patient, pool, forwarder },
        startBlock: chain.fromBlock,
      })
    : recent;
  // Someone who picked their own node trusts it alone, and no other hears of them.
  const others = byDefault
    ? new Set([...asked.slice(1), ...(spare ? [spare] : []), logUrl, ...asked])
    : [];
  const witnesses = [
    ...(byDefault ? chain.confirmNodes : []),
    ...[...others].map((url) => ({
      url,
      receipts:
        url === spare || url === chain.historyRpc ? RECEIPTS_FROM_SPARE : RECEIPTS_PER_REQUEST,
    })),
  ].map(({ url, receipts }) => ({
    url,
    tells: [...others].includes(url),
    ask: receiptWitness(
      createPublicClient({
        chain: network,
        transport: http(url, { ...TO_CONFIRM, batch: { batchSize: receipts } }),
      }),
      pool,
      forwarder,
    ),
  }));
  const confirmed = witnessedSource(
    steady,
    (teller) =>
      witnesses
        // Old blocks of a pool that is searched are told by several nodes together, so by none of them again.
        .filter(({ url, tells }) => (listed && teller === undefined ? !tells : url !== teller))
        .map(({ ask }) => ask),
    {
      tellerOf: (events) => tellers.get(events),
      onDispute: () => waiting.onDispute(),
      disputed: disputedOn(place(chain, rpcUrl)),
    },
  );
  const source = readAheadSource(confirmed, {
    startBlock,
    saveEvery,
    settledAfter,
    packed: packedFor(chain),
    // With a list there is nothing to gain from searching for more than it would be asked about.
    ...(byDefault &&
      worthFrom !== undefined && {
        keep: (leaves: number) => (leaves < GROUP_LEAVES ? KEPT_LEAVES : worthFrom),
      }),
  });
  const readContext = () => readPoolContext(patient, chain.pool);
  let early: Promise<PoolContext> | undefined;

  return {
    patient,
    source,
    onSpare: recent.onSpare,
    context: () => early?.catch(readContext) ?? readContext(),
    follow(by: Waiting) {
      waiting = by;
    },
    async readAhead() {
      ahead = 'reading';
      early = readContext();
      try {
        await Promise.all([early, source.readAhead()]);
        ahead = 'read';
      } catch (e) {
        ahead = 'failed';
        throw e;
      }
    },
    /** Whether a scan does better with this one, finished or not, than with a new one that asks the main node first. */
    isWorthKeeping() {
      if (ahead === 'read') return true;
      // It may have met an outage that is over by now.
      if (!reached) return false;
      // A search for old transactions goes on where it was cut off, and both nodes for the newest are quick.
      if (listed) return true;
      return ahead === 'reading' && !recent.onSpare();
    },
  };
}

const disputes = new Map<string, Set<Hex>>();
/** What nodes told differently in this visit: a balance that is closed and opened again must not forget it. */
function disputedOn(here: string) {
  const known = disputes.get(here) ?? new Set<Hex>();
  disputes.set(here, known);
  return known;
}

/** Histories read before their balances open, one for each chain. */
const early = new Map<string, { rpcUrl: string; history: ReturnType<typeof poolHistory> }>();
/** Chains and nodes that need no more reading ahead: it is done or under way, or the scan is on it. */
const begun = new Set<string>();
const place = (chain: PoolChain, rpcUrl: string) => `${chain.id} ${rpcUrl}`;

function historyOf(chain: PoolChain, rpcUrl: string) {
  const ready = early.get(chain.id);
  const fits = ready?.rpcUrl === rpcUrl && ready.history.isWorthKeeping();
  return fits ? ready.history : poolHistory(chain, rpcUrl);
}

/**
 * Reads a pool's history before its private balance is asked for, once in a visit: after the signature, only what is
 * new since then is left to read, and to find the account's notes in it.
 */
export function readHistoryAhead(chain: PoolChain, rpcUrl: string): void {
  const here = place(chain, rpcUrl);
  if (begun.has(here)) return;
  begun.add(here);
  const history = historyOf(chain, rpcUrl);
  early.set(chain.id, { rpcUrl, history });
  history.readAhead().catch(() => {
    if (early.get(chain.id)?.history === history) begun.delete(here);
  });
}

/** The pool's history for a balance that opens now, with what was read ahead of it. */
export function takeHistory(chain: PoolChain, rpcUrl: string): PoolHistory {
  begun.add(place(chain, rpcUrl));
  const history = historyOf(chain, rpcUrl);
  early.delete(chain.id);
  return history;
}
