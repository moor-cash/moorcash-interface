import files from '../../web/proving/files.json';

/** What one check found. 'backup': it works, but on the second choice. */
export type Result = 'up' | 'backup' | 'down';

export interface Part {
  /** Its row in the database. */
  id: string;
  /** How a headline or an incident names it. */
  name: string;
  /** Rejects when an answer never comes, which counts as down. Null when nobody can tell, which counts as nothing. */
  check: () => Promise<Result | null>;
}
/** A line of the page: one part, or several shown as one. */
export interface Line {
  name: string;
  parts: Part[];
}

const SITE = 'https://moor.cash';
const RELAYER = 'https://relay.moor.cash';
const SYNC = 'https://sync.moor.cash';
const ROBINHOOD_CHAIN_ID = 4663;
const POOL = '0x00000000333a85a114daE0eC29c4A626caEcd1bd';
/** nextLeafIndex(), which every wallet asks the Pool before it reads its private balance. */
const NEXT_LEAF_INDEX = '0x0be4f422';

/** The nodes the app asks, in its order (`NETWORKS` in apps/web/src/lib/onchain.ts). */
export const NODES = {
  robinhood: ['https://rpc.mainnet.chain.robinhood.com', 'https://robinhood-rpc.publicnode.com'],
  ethereum: ['https://ethereum-rpc.publicnode.com', 'https://eth.api.pocket.network'],
  base: ['https://base-rpc.publicnode.com', 'https://mainnet.base.org'],
  bnb: ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'],
};

/** The app itself stops waiting for a node after this long. */
const ANSWER_MS = 5_000;

/** A node whose newest block is older than this has stopped following its chain. */
const FRESH_MS = 3 * 60_000;

/**
 * A node turned the checker away for asking too often. Other Workers share its address, so this says nothing about how
 * the node answers people.
 */
class TurnedAway extends Error {}

async function ask(url: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(ANSWER_MS),
    ...init,
  });
  if (!response.ok) {
    // An answer nobody reads would keep one of the Worker's few connections busy.
    await response.body?.cancel();
    if (response.status === 429) throw new TurnedAway(url);
    throw new Error(`${url} answered ${response.status}`);
  }
  return response;
}

/** A file is only there when it comes as what it is: for a missing one the site answers with its HTML page. */
async function isServed(url: string, type: string) {
  const response = await ask(url, { method: 'HEAD' });
  if (!response.headers.get('content-type')?.includes(type)) throw new Error(`${url} is not there`);
}

async function rpc(node: string, method: string, params: unknown[]): Promise<unknown> {
  const response = await ask(node, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return ((await response.json()) as { result?: unknown }).result;
}

/** Tries the nodes in the app's order, so only the first one is asked while it works. */
async function firstThatWorks(
  nodes: readonly string[],
  works: (node: string) => Promise<boolean>,
): Promise<Result | null> {
  let failed = 0;
  for (const node of nodes) {
    try {
      if (await works(node)) return failed === 0 ? 'up' : 'backup';
      failed++;
    } catch (error) {
      if (!(error instanceof TurnedAway)) failed++;
    }
  }
  return failed === nodes.length ? 'down' : null;
}

async function followsItsChain(node: string) {
  const block = (await rpc(node, 'eth_getBlockByNumber', ['latest', false])) as {
    timestamp: string;
  };
  return Date.now() - Number(block.timestamp) * 1000 < FRESH_MS;
}

async function readsThePool(node: string) {
  const leaves = await rpc(node, 'eth_call', [{ to: POOL, data: NEXT_LEAF_INDEX }, 'latest']);
  return typeof leaves === 'string' && /^0x[0-9a-f]{64}$/i.test(leaves);
}

/** What a relayer says at /health. A chain is ready while its node answers, gas is affordable and the wallet can pay it. */
interface Health {
  paused?: boolean;
  chains?: { chainId: number; ready: boolean }[];
}

/** Whether Moor's relayer would send a transaction right now, not only whether it answers. */
async function relays() {
  const { paused, chains } = (await (await ask(`${RELAYER}/health`)).json()) as Health;
  return !paused && !!chains?.some(({ chainId, ready }) => chainId === ROBINHOOD_CHAIN_ID && ready);
}

/** When each list on the sync server was last level with its chain, in seconds, and how many of its groups are signed. */
interface List {
  currentAt: number | null;
  groups: number;
  signed: number;
}
type Lists = Record<string, List | undefined>;

const lists = async () => ((await (await ask(`${SYNC}/health`)).json()) as { lists: Lists }).lists;

/** Long enough for nodes that are away for minutes, which is nothing to write to anybody about. */
const STILL_MS = 30 * 60_000;

/**
 * Whether a list goes on for the devices, which get only what the relayer has signed. The last group can have filled up
 * just now. Null when the server does not answer, which is a part of its own, or has yet to begin the list.
 */
async function follows(chainId: number): Promise<Result | null> {
  const all = await lists().catch((): Lists => ({}));
  const list = all[chainId];
  if (!list?.currentAt) return null;
  const isSigned = list.groups - list.signed <= 1;
  return isSigned && Date.now() - list.currentAt * 1000 < STILL_MS ? 'up' : 'down';
}

const only = (id: string, name: string, check: Part['check']): Line => ({
  name,
  parts: [{ id, name, check }],
});

const network = (id: keyof typeof NODES, name: string): Part => ({
  id,
  name: `${name} nodes`,
  check: () => firstThatWorks(NODES[id], followsItsChain),
});

export const LINES: Line[] = [
  only('mainnet', 'Mainnet', () => firstThatWorks(NODES.robinhood, readsThePool)),
  {
    name: 'Network',
    parts: [
      network('robinhood', 'Robinhood Chain'),
      network('ethereum', 'Ethereum'),
      network('base', 'Base'),
      network('bnb', 'BNB Chain'),
    ],
  },
  only('relayer', 'Relayer', async () => ((await relays()) ? 'up' : 'down')),
  only('app', 'App', async () => {
    const page = await (await ask(`${SITE}/`)).text();
    const script = /<script type="module"[^>]* src="(\/assets\/[^"]+)"/.exec(page)?.[1];
    if (script === undefined) return 'down';
    await isServed(SITE + script, 'javascript');
    for (const { sha256, name } of [files.wasm, files.zkey]) {
      await isServed(`${SITE}/proving/${sha256.slice(0, 8)}-${name}.0`, 'octet-stream');
    }
    return 'up';
  }),
  only('website', 'Website', async () => {
    const page = await (await ask(`${SITE}/`)).text();
    return page.includes('<div id="root">') ? 'up' : 'down';
  }),
];

/** What the page shows. */
export const PARTS = LINES.flatMap((line) => line.parts);

export const LISTS = [
  { chainId: 4663, name: 'Robinhood Chain' },
  { chainId: 1, name: 'Ethereum' },
  { chainId: 8453, name: 'Base' },
  { chainId: 56, name: 'BNB Chain' },
];

/**
 * What only the owner hears of: without the sync server and its lists the app reads the chain itself, which takes longer
 * and is no outage.
 */
const UNSEEN: Part[] = [
  {
    id: 'sync',
    name: 'Sync server (sync.moor.cash)',
    check: async () => ((await lists()) ? 'up' : 'down'),
  },
  ...LISTS.map(({ chainId, name }) => ({
    id: `list-${chainId}`,
    name: `${name} list (sync.moor.cash)`,
    check: () => follows(chainId),
  })),
];

export const CHECKED = [...PARTS, ...UNSEEN];
