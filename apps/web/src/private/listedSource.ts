import { decodePoolList, listedEventSource } from '@moor/shielded';
import type { ListedEventSource, PoolEventSource, PoolList } from '@moor/shielded';
import { createPublicClient, fallback, http } from 'viem';
import type { Address, Chain, PublicClient } from 'viem';

import type { ListedHistory } from '../lib/poolChains';

const LIST_TIMEOUT_MS = 8_000;

/** Transactions one request asks for. A node that is slow or full is left for the next one soon. */
const RECEIPTS = { batch: { batchSize: 20 }, timeout: 9_000, retryCount: 1, retryDelay: 300 };
/** The first of the nodes that know old counts is quick but soon has enough: the next one is asked at once, not later. */
const QUICK_COUNTS = { timeout: 3_000, retryCount: 0 };
/** The others turn a long search away now and then, so it waits longer between tries. */
const COUNTS = { timeout: 9_000, retryCount: 4, retryDelay: 700 };

export async function readPoolList(url: string): Promise<PoolList> {
  const response = await fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`The list of transactions answered ${response.status}.`);
  return decodePoolList(new Uint8Array(await response.arrayBuffer()));
}

/** The events of a pool whose old transactions are searched (`listedEventSource`), the newest ones from `recent`. */
export function listedSource(
  { url, nodes, countNodes, recentBlocks, recentPage }: ListedHistory,
  recent: Required<PoolEventSource>,
  {
    chain,
    client,
    pool,
    forwarder,
    startBlock,
  }: {
    chain: Chain;
    client: PublicClient;
    pool: Address;
    forwarder: Address | undefined;
    startBlock: bigint;
  },
): ListedEventSource {
  return listedEventSource({
    recent,
    recentBlocks,
    recentPage,
    list: url === null ? null : () => readPoolList(url),
    nodes: nodes.map((node) => createPublicClient({ chain, transport: http(node, RECEIPTS) })),
    past: createPublicClient({
      chain,
      transport: fallback(countNodes.map((node, i) => http(node, i === 0 ? QUICK_COUNTS : COUNTS))),
    }),
    client,
    pool,
    forwarder,
    startBlock,
  });
}
