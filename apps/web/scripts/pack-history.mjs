/**
 * Packs a pool's settled history into the app, so that opening a private balance asks a node only for what is newer.
 * Nothing goes in on one node's word: every transaction has to be told the same by a second operator's node, and the
 * pool itself has to have had the root and the number of notes it all adds up to.
 *
 *   node scripts/pack-history.mjs            writes src/private/history for the pools it names
 *   node scripts/pack-history.mjs --check    reads everything again and compares, writes nothing
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createPublicClient, http } from 'viem';
import { runnerImport } from 'vite';

const POOLS = [
  {
    chain: 'robinhood',
    pool: '0x00000000333a85a114daE0eC29c4A626caEcd1bd',
    forwarder: '0xB33e6b2CF664b53870C94F6414Fc2Bd20214fe4C',
    firstBlock: 144_984_531n,
    node: 'https://rpc.mainnet.chain.robinhood.com',
    second: 'https://robinhood-rpc.publicnode.com',
    pageSize: 10_000_000n,
    confirmations: 10n,
    /** An hour: far past anything the chain could still change. */
    settledAfter: 33_000n,
  },
];

/** Five seconds apart: a node that did not answer is left alone for half a minute. */
const CONFIRM_TRIES = 24;

const say = (line) => process.stdout.write(`${line}\n`);
const root = fileURLToPath(new URL('..', import.meta.url));
const at = (file) => fileURLToPath(new URL(`../src/private/history/${file}`, import.meta.url));
const check = process.argv.includes('--check');

const shielded = (await runnerImport('@moor/shielded', { root })).module;
const { IncrementalMerkleTree } = (await runnerImport('@moor/circuits', { root })).module;

/**
 * The history up to `cut`. It is read to the newest block, since a node only says how many notes the pool has for the
 * last few minutes, and that count is what tells that none is missing.
 */
async function confirmedHistory(settings, cut) {
  const { pool, forwarder, firstBlock, node, second, pageSize, confirmations } = settings;
  const main = createPublicClient({ transport: http(node, { timeout: 60_000, retryCount: 6 }) });
  const other = createPublicClient({
    transport: http(second, { timeout: 30_000, retryCount: 6, batch: { batchSize: 50 } }),
  });
  const tell = shielded.receiptWitness(other, pool, forwarder);
  const source = shielded.witnessedSource(
    { ...shielded.rpcEventSource(main, pool, forwarder, { client: other, atOnce: 50 }), pageSize },
    () => [tell],
  );
  const to = (await source.latestBlock()) - confirmations;
  const leavesNow = await source.leafCount(to);
  const events = [];
  for (let from = firstBlock; from <= to; from += pageSize) {
    const end = from + pageSize - 1n;
    events.push(...(await source.events(from, end < to ? end : to)));
  }
  events.sort((a, b) =>
    a.blockNumber === b.blockNumber
      ? a.logIndex - b.logIndex
      : a.blockNumber < b.blockNumber
        ? -1
        : 1,
  );

  for (let tries = 1; source.unconfirmedFrom !== undefined; tries++) {
    if (!(await source.recheck(to + 1n))) throw new Error('two nodes tell the history differently');
    if (tries === CONFIRM_TRIES)
      throw new Error(`no second node confirms what is in block ${source.unconfirmedFrom}`);
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }

  const notes = events.filter((e) => e.type === 'commitment' || e.type === 'surplus');
  if (notes.length !== leavesNow || notes.some((e, i) => e.leafIndex !== i))
    throw new Error('a note is missing or out of order');
  const kept = events.filter((e) => e.blockNumber <= cut(to));
  const leaves = notes.filter((e) => e.blockNumber <= cut(to));
  const tree = new IncrementalMerkleTree();
  for (const part of [leaves, notes.slice(leaves.length)]) {
    tree.insertMany(part.map((e) => e.commitment));
    if (!(await source.isKnownRoot(tree.root))) throw new Error('the pool never had these notes');
  }
  return {
    events: kept,
    to: cut(to),
    leaves: leaves.length,
    transactions: new Set(kept.map((e) => e.transactionHash)).size,
  };
}

const entries = [];
for (const settings of POOLS) {
  const { chain, pool, settledAfter } = settings;
  if (check) {
    const { PACKED } = (await runnerImport(at('index.ts'), { root })).module;
    const { to, integrity } = PACKED[chain];
    const text = readFileSync(at(`${chain}.json`), 'utf8');
    const read = await confirmedHistory(settings, () => to);
    const fits = shielded.packEvents(read.events) === text && integrityOf(text) === integrity;
    if (!fits) throw new Error(`the packed history of ${chain} is not what the nodes tell`);
    say(`${chain}: ${read.transactions} transactions, all as the nodes tell them`);
    continue;
  }
  const { events, to, leaves, transactions } = await confirmedHistory(
    settings,
    (head) => head - settledAfter,
  );
  const text = shielded.packEvents(events);
  writeFileSync(at(`${chain}.json`), text);
  entries.push({ chain, pool, to, leaves, integrity: integrityOf(text) });
  say(`${chain}: ${transactions} transactions up to block ${to}, ${text.length} bytes`);
}

function integrityOf(text) {
  return `sha384-${createHash('sha384').update(text).digest('base64')}`;
}

if (!check) {
  const lines = entries.map(
    ({ chain, pool, to, leaves, integrity }) => `  ${chain}: {
    pool: '${pool}',
    to: ${String(to).replace(/\B(?=(\d{3})+$)/g, '_')}n,
    leaves: ${String(leaves).replace(/\B(?=(\d{3})+$)/g, '_')},
    url: ${chain},
    integrity:
      '${integrity}',
  },`,
  );
  writeFileSync(
    at('index.ts'),
    `// Written by scripts/pack-history.mjs before a release.
${entries.map(({ chain }) => `import ${chain} from './${chain}.json?url';`).join('\n')}
import type { ChainId } from '../../lib/market';

export interface Packed {
  pool: string;
  to: bigint;
  leaves: number;
  url: string;
  integrity: string;
}

export const PACKED: Partial<Record<ChainId, Packed>> = {
${lines.join('\n')}
};
`,
  );
}
