import { decodePoolList, listedEventSource } from '@moor/shielded';
import type { ListedEventSource, PoolEventSource, PoolList } from '@moor/shielded';
import { createPublicClient, fallback, http } from 'viem';
import type { Address, Chain, PublicClient } from 'viem';

import type { ListedHistory } from '../lib/poolChains';

const LIST_TIMEOUT_MS = 8_000;

/** Transactions one request asks for. A node that is slow or full is left for the next one soon. */
const RECEIPTS = { batch: { batchSize: 20 }, timeout: 9_000, retryCount: 1, retryDelay: 300 };
/** The nodes that know old counts turn a long search away now and then. The next one is asked at once. */
const COUNTS = { timeout: 4_000, retryCount: 0 };
/** When none of them answers, it waits and goes round again. */
const ROUNDS = { retryCount: 5, retryDelay: 700 };

/** The list, asked for twice: searching for what is in it takes far longer than a second try. */
export const readPoolList = (url: string): Promise<PoolList> =>
  fetchPoolList(url).catch(() => fetchPoolList(url));

async function fetchPoolList(url: string): Promise<PoolList> {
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
      transport: fallback(
        countNodes.map((node) => http(node, COUNTS)),
        ROUNDS,
      ),
    }),
    client,
    pool,
    forwarder,
    startBlock,
  });
}
