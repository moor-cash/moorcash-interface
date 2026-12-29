// Brings src/lib/bnb-history.bin up to date: the list of every transaction of the BNB Chain pool. Run it before each
// release. Without the newest ones in it, a wallet that opens its private balance there searches for them itself, slower
// the more there are. The pool comes from .env.production.local. A list is written only once every transaction in it has
// been read from the chain and checked, as the app does.
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createPublicClient, http } from 'viem';
import { bsc } from 'viem/chains';
import { loadEnv, runnerImport } from 'vite';

const TRIES = 60;
const TRY_AGAIN_MS = 5_000;

const say = (line) => process.stdout.write(`${line}\n`);
const root = fileURLToPath(new URL('..', import.meta.url));
const file = new URL('../src/lib/bnb-history.bin', import.meta.url);

const env = loadEnv('production', root);
const pool = env.VITE_MOOR_POOL_BNB;
const forwarder = env.VITE_MOOR_FEE_FORWARDER_BNB;
if (!pool || !forwarder || !env.VITE_MOOR_POOL_BNB_BLOCK) {
  throw new Error(
    'Set the BNB Chain pool, its block and its fee forwarder in .env.production.local.',
  );
}
const startBlock = BigInt(env.VITE_MOOR_POOL_BNB_BLOCK);

const load = async (path) => (await runnerImport(path, { root })).module;
const [{ decodePoolList, encodePoolList, rpcEventSource }, { listedSource }, { BNB_HISTORY }] =
  await Promise.all([
    load('@moor/shielded'),
    load('./src/private/listedSource.ts'),
    load('./src/lib/poolChains.ts'),
  ]);

const client = createPublicClient({ chain: bsc, transport: http(BNB_HISTORY.recentNodes[0]) });
const sourceWith = (bytes) =>
  listedSource(
    {
      ...BNB_HISTORY,
      url: `data:application/octet-stream;base64,${Buffer.from(bytes).toString('base64')}`,
    },
    rpcEventSource(client, pool, forwarder),
    { chain: bsc, client, pool, forwarder, startBlock },
  );

/** The free nodes turn a long search away now and then. What it has found by then is kept. */
async function patiently(ask) {
  for (let left = TRIES; ; left--) {
    try {
      return await ask();
    } catch (error) {
      if (left === 0) throw error;
      say(`Trying again: ${error.message}`);
      await wait(TRY_AGAIN_MS);
    }
  }
}

const before = await readFile(file);
const source = sourceWith(before);
const head = await patiently(() => source.latestBlock());
// The newest blocks are read from their logs, list or no list.
const to = head - BNB_HISTORY.recentBlocks - 1n;
const list = await patiently(() => source.poolList(to));
const bytes = encodePoolList(list);

const reader = sourceWith(bytes);
await patiently(() => reader.latestBlock());
await patiently(() => reader.events(startBlock, to));

await writeFile(file, bytes);
const added = list.transactions.length - decodePoolList(before).transactions.length;
say(`${list.transactions.length} transactions up to block ${to}, ${added} of them new.`);
