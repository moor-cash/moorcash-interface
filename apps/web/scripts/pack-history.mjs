/**
 * Packs a pool's settled history into the app, so that opening a private balance asks a node only for what is newer.
 * Nothing goes in on one node's word: every transaction has to be told the same by a second operator's node, and the
 * pool itself has to have had the root and the number of notes it all adds up to.
 *
 *   node scripts/pack-history.mjs            writes src/private/history for the pools it names
 *   node scripts/pack-history.mjs --check    reads everything again and compares, writes nothing
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { createPublicClient, http, numberToHex } from 'viem';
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
const kernel = await shielded.loadScanKernel(
  readFileSync(new URL('../../../packages/shielded/src/scan-kernel.wasm', import.meta.url)),
);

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
  const end = cut(to);
  const isKept = (e) => e.blockNumber <= end;
  const parts = await shielded.packHistory(events.filter(isKept), end, kernel);
  // The rest leads from there to the pool as it is now.
  const all = await shielded.packHistory(events, to, kernel);
  for (const { root } of [...parts, all.at(-1)])
    if (!(await source.isKnownRoot(root))) throw new Error('the pool never had these notes');
  return {
    parts: parts.map(({ to, leaves, root, bytes }) => ({
      entry: { to: String(to), leaves, root: numberToHex(root), integrity: integrityOf(bytes) },
      bytes,
    })),
    transactions: new Set(events.filter(isKept).map((e) => e.transactionHash)).size,
  };
}

function integrityOf(bytes) {
  return `sha384-${createHash('sha384').update(bytes).digest('base64')}`;
}

for (const settings of POOLS) {
  const { chain, pool, settledAfter } = settings;
  if (check) {
    const written = JSON.parse(readFileSync(at(`${chain}/parts.json`), 'utf8'));
    const to = BigInt(written.parts.at(-1).to);
    const { parts, transactions } = await confirmedHistory(settings, () => to);
    const fits =
      isDeepStrictEqual({ pool, parts: parts.map(({ entry }) => entry) }, written) &&
      parts.every(({ bytes }, i) => readFileSync(at(`${chain}/${i}.bin`)).equals(bytes));
    if (!fits) throw new Error(`the packed history of ${chain} is not what the nodes tell`);
    say(`${chain}: ${transactions} transactions, all as the nodes tell them`);
    continue;
  }
  const { parts, transactions } = await confirmedHistory(settings, (head) => head - settledAfter);
  rmSync(at(chain), { recursive: true, force: true });
  mkdirSync(at(chain), { recursive: true });
  parts.forEach(({ bytes }, i) => writeFileSync(at(`${chain}/${i}.bin`), bytes));
  const entries = { pool, parts: parts.map(({ entry }) => entry) };
  writeFileSync(at(`${chain}/parts.json`), `${JSON.stringify(entries, null, 2)}\n`);
  const size = parts.reduce((sum, { bytes }) => sum + bytes.length, 0);
  const { to } = parts.at(-1).entry;
  say(`${chain}: ${transactions} transactions up to block ${to}, ${size} bytes`);
}
