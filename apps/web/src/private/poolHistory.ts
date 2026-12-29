import { readAheadSource, readPoolContext, rpcEventSource } from '@moor/shielded';
import type { PoolContext, PoolEventSource, ReadAheadSource } from '@moor/shielded';
import { createPublicClient, defineChain, getAddress, http } from 'viem';
import type { Chain, PublicClient } from 'viem';

import { nodes, patiently } from '../lib/nodes';
import { nodesOf } from '../lib/onchain';
import type { PoolChain } from '../lib/poolChains';
import { listedSource } from './listedSource';
import { steadySource } from './scanSource';

/** Blocks per request the spare history nodes serve; they refuse more. */
const SPARE_PAGE = 10_000n;

/** What a node gets before another one takes over: when it is up, a page of the scan takes well under a second. */
const BEFORE_SPARE = { timeout: 5_000, retryCount: 3, retryDelay: 300 };

/** A free node turns away a long first scan now and then, so it waits longer between tries. */
const PATIENTLY = { retryCount: 6, retryDelay: 500 };

/** Block headers in one request, and in all under way: what Robinhood Chain's spare node kept up with (2026-12-25). */
const HEADERS_PER_REQUEST = 50;
const HEADERS_AT_ONCE = 100;

/** Who waits for the answers. Until someone does, a question no node answers is given up. */
interface Waiting {
  wanted: () => boolean;
  /** No node answered, and it is asked again. */
  onMiss: () => void;
  /** A node said where the chain is, or answered after a miss. */
  onAnswer: () => void;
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
  const [logNode, spare] =
    listed?.recentNodes ??
    (byDefault ? [chain.historyRpc ?? rpcUrl, chain.spareHistoryRpc] : [rpcUrl, null]);
  const logClient = createPublicClient({
    chain: network,
    transport: http(logNode, spare === null ? {} : BEFORE_SPARE),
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
  // The configured forwarder, not this session's router: a payout missed by the scan would look unpaid for good.
  const forwarder = chain.feeForwarder ?? undefined;
  const eventsFrom = (node: PublicClient, pageSize: bigint) => ({
    ...rpcEventSource(node, pool, forwarder, headers),
    pageSize,
  });
  // What a user's own node serves is not known, and a refused page is read in halves from the start, so it gets less.
  const { pageSize, saveEvery, settledAfter, fromBlock: startBlock } = chain;
  const steady = steadySource(
    eventsFrom(logClient, byDefault || pageSize < saveEvery ? pageSize : saveEvery),
    spare === null
      ? null
      : eventsFrom(
          createPublicClient({ chain: network, transport: http(spare, PATIENTLY) }),
          SPARE_PAGE,
        ),
    () => {
      reached = true;
      waiting.onAnswer();
    },
  );
  const events: Required<PoolEventSource> = listed
    ? listedSource(listed, steady, { chain: network, client: patient, pool, forwarder, startBlock })
    : steady;
  const source = readAheadSource(events, { startBlock, saveEvery, settledAfter });
  const readContext = () => readPoolContext(patient, chain.pool);
  let early: Promise<PoolContext> | undefined;

  return {
    patient,
    source,
    onSpare: steady.onSpare,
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
      return ahead === 'reading' && !steady.onSpare();
    },
  };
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
