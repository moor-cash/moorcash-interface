import { readFileSync } from 'node:fs';

import { listDigest, piecesOf } from '@moor/shielded';
import { bytesToHex, numberToHex } from 'viem';
import type { Hex } from 'viem';
import { beforeEach, describe, expect, it } from 'vitest';

import { extend, listName } from '../src/list';
import type { ListEnv } from '../src/platform';
import { loadParents } from '../src/roots';
import { fromBase64 as bytes, groupRoots } from './bytes';
import { testDatabase } from './database';
import { CHAIN, Network, Pool } from './pool';

const kernel = new URL('../../../packages/shielded/src/scan-kernel.wasm', import.meta.url);
const parents = loadParents(new WebAssembly.Module(readFileSync(kernel)));
const name = listName(CHAIN);

let pool: Pool;
let network: Network;
let env: ListEnv & { LISTS: ReturnType<typeof testDatabase> };
let minutes: number;
beforeEach(() => {
  pool = new Pool();
  network = new Network(pool);
  minutes = 0;
  env = {
    LISTS: testDatabase('lists'),
    RELAYER: 'https://relayer.test',
    MOST_TRANSACTIONS: 40,
  };
});

const run = (chain = CHAIN) =>
  extend(env, chain, { fetch: network.fetch, parents, now: ++minutes * 60_000 });

/** So many minutes, with the chain far past the last transaction. */
async function pass(times = 60) {
  network.latest = pool.block + CHAIN.settledAfter;
  for (let i = 0; i < times; i++) await run();
}

const state = () => env.LISTS.sql.prepare('SELECT * FROM lists').get()!;
const kept = () => {
  const rows = env.LISTS.sql
    .prepare('SELECT * FROM groups WHERE name = ? ORDER BY number')
    .all(name);
  return rows.map((row) => bytes(row.rows));
};

const SIGNATURE = `0x${'51'.repeat(65)}`;

/** Speaks for whatever it is asked for, of the list the app's own builder makes; or says this digest instead. */
function signs(said?: Hex) {
  const { groups } = pool.list();
  network.relayer = async (upTo) => {
    const count = Math.min(upTo, groups.length);
    const digest = bytesToHex(await listDigest(await piecesOf(groups.slice(0, count))));
    return Response.json({ groups: count, digest: said ?? digest, signature: SIGNATURE });
  };
}

describe('the list', { timeout: 30_000 }, () => {
  it('is what the app makes of the same chain, with its roots and pieces', async () => {
    pool.transactions(300);
    pool.payOut();
    pool.transaction({ sameBlock: true });
    pool.transaction({ ciphertext: 100 });
    pool.payOut('Released');
    pool.transactions(3_200);
    env.MOST_TRANSACTIONS = 300;
    signs();
    await pass(30);

    const { groups, open } = pool.list();
    expect(groups.length).toBeGreaterThan(16);
    expect(kept()).toEqual(groups);
    expect(bytes(state().open)).toEqual(open);
    expect(state()).toMatchObject({ groups: groups.length, problem: null });

    const leaves = pool.events().flatMap((e) => ('commitment' in e ? [e.commitment] : []));
    const roots = env.LISTS.sql.prepare('SELECT root, piece FROM groups ORDER BY number').all();
    expect(roots.map(({ root }) => bytes(root))).toEqual(await groupRoots(leaves, parents));
    const pieces = await piecesOf(groups);
    expect(bytes(roots[15]!.piece)).toEqual(pieces[0]);
    expect(bytes(roots.at(-1)!.piece)).toEqual(pieces.at(-1));
    const whole = env.LISTS.sql.prepare('SELECT hash FROM pieces ORDER BY number').all();
    expect(whole.map(({ hash }) => bytes(hash))).toEqual(
      pieces.slice(0, Math.floor(groups.length / 16)),
    );
  });

  it('takes in few transactions at a time, and only settled ones', async () => {
    pool.transactions(100);
    const end = pool.block;
    network.latest = end + CHAIN.settledAfter - 1;
    await run();
    const receipts = network.asked.filter((a) => a === 'second eth_getTransactionReceipt');
    expect(receipts.length).toBeGreaterThan(0);
    expect(receipts.length).toBeLessThanOrEqual(40);
    for (let i = 0; i < 20; i++) await run();
    expect(state().block).toBe(end - 3);
    network.latest += 1;
    await run();
    expect(state().block).toBe(end);
  });

  it('takes a crowded block in over several runs', async () => {
    pool.transactions(3);
    for (let i = 0; i < 250; i++) pool.transaction({ sameBlock: true });
    pool.payOut();
    pool.transactions(3);
    network.latest = pool.block + CHAIN.settledAfter;
    for (let i = 0; i < 15; i++) {
      network.asked.length = 0;
      await run();
      const receipts = network.asked.filter((a) => a === 'second eth_getTransactionReceipt');
      expect(receipts.length).toBeLessThanOrEqual(40);
    }
    expect(kept()).toEqual(pool.list().groups);
    expect(bytes(state().open)).toEqual(pool.list().open);
  });

  it('takes nothing on the word of one node', async () => {
    pool.transactions(5);
    const wrong = pool.logs.find((log) => log.data.length > 1_000)!;
    const altered = { ...wrong, data: `${wrong.data.slice(0, 700)}00ff${wrong.data.slice(704)}` };
    for (const node of ['main', 'second'] as const) {
      network[node] = (method, _, truth) =>
        method === 'eth_getLogs'
          ? truth.map((log) => (log === wrong ? altered : log))
          : method === 'eth_getTransactionReceipt'
            ? {
                ...(truth as unknown as object),
                logs: (truth as unknown as { logs: unknown[] }).logs.map((log) =>
                  log === wrong ? altered : log,
                ),
              }
            : truth;
      await pass(3);
      expect(state()).toMatchObject({
        block: 0,
        problem: 'two nodes tell a transaction differently',
      });
      network[node] = undefined;
    }
    await pass(20);
    expect(bytes(state().open)).toEqual(pool.list().open);
    expect(state().problem).toBeNull();
  });

  it('waits for a node that has not got a transaction yet', async () => {
    pool.transactions(5);
    const late = pool.logs.at(-1)!.transactionHash;
    network.second = (_, [hash], truth) => (hash === late ? null : truth);
    await pass(3);
    expect(state()).toMatchObject({ block: 0, problem: 'the second node lacks a transaction' });
    network.second = undefined;
    await pass(20);
    expect(bytes(state().open)).toEqual(pool.list().open);
  });

  it('finds again what a node left out', async () => {
    pool.transactions(30);
    const hidden = pool.logs[pool.logs.length - 30]!.transactionHash;
    const last = pool.logs.at(-1)!.transactionHash;
    network.main = (method, _, truth) =>
      method === 'eth_getLogs'
        ? truth.filter((log) => ![hidden, last].includes(log.transactionHash))
        : truth;
    await pass(30);
    expect(state().problem).toMatch(/^leaf \d+ is missing from the log$/);
    network.main = undefined;
    await pass(30);
    expect(bytes(state().open)).toEqual(pool.list().open);
    expect(state().problem).toBeNull();
  });

  it('takes nothing in while the node leaves out a payout, which no later log would tell', async () => {
    pool.transactions(3);
    pool.payOut('Released');
    pool.transactions(3);
    for (const lie of [0, 1]) {
      let asked = 0;
      network.main = (method, [filter], truth) =>
        method === 'eth_getLogs' && (filter as { address: string }).address === CHAIN.forwarder
          ? asked++ % 2 === lie
            ? []
            : truth
          : truth;
      await pass(5);
      expect(state()).toMatchObject({ block: 0, problem: 'the node gave two answers' });
    }
    network.main = undefined;
    await pass(5);
    expect(bytes(state().open)).toEqual(pool.list().open);
  });

  it('asks for fewer blocks after an answer that was too much, and for more again later', async () => {
    pool.transactions(200);
    network.main = (method, [range], truth) => {
      if (method !== 'eth_getLogs') return truth;
      const { fromBlock, toBlock } = range as { fromBlock: string; toBlock: string };
      return Number(toBlock) - Number(fromBlock) > 90 ? 'x'.repeat(5_000_000) : truth;
    };
    await pass(80);
    expect(bytes(state().open)).toEqual(pool.list().open);
    network.main = undefined;
    network.latest += 1_000_000;
    for (let i = 0; i < 20; i++) await run();
    expect(state().span).toBe(CHAIN.mostBlocks);
  });

  it('goes on past long stretches without a log', async () => {
    pool.block = 95_000;
    pool.transactions(3);
    await pass(30);
    expect(bytes(state().open)).toEqual(pool.list().open);
    pool.block += 50_000;
    pool.payOut();
    await pass(30);
    expect(bytes(state().open)).toEqual(pool.list().open);
  });

  it('is written by one run only when two overlap', async () => {
    pool.transactions(230);
    await pass(5);
    const before = state();
    network.latest = pool.block + CHAIN.settledAfter;
    await Promise.all([run(), run()]);
    expect(state().block).not.toBe(before.block);
    await pass(20);
    expect(kept()).toEqual(pool.list().groups);
    expect(bytes(state().open)).toEqual(pool.list().open);
  });

  it('knows when it was last up to date', async () => {
    pool.transactions(2);
    await pass(20);
    expect(state().current_at).toBe(minutes * 60);
    const at = minutes;
    network.second = network.main = () => {
      throw new Error('down');
    };
    pool.transactions(1);
    await pass(2);
    expect(state()).toMatchObject({ current_at: at * 60, problem: 'a node does not answer' });
  });
});

describe('the relayer’s word', { timeout: 30_000 }, () => {
  beforeEach(() => {
    pool.transactions(3_800);
    env.MOST_TRANSACTIONS = 300;
  });

  it('is kept beside the list', async () => {
    signs();
    await pass(30);
    const { groups } = pool.list();
    const digest = bytesToHex(await listDigest(await piecesOf(groups)));
    expect(state()).toMatchObject({
      ...{ signed_groups: groups.length, digest, signature: SIGNATURE, problem: null },
    });
    const asked = network.asked.filter((a) => a.startsWith('relayer'));
    expect(asked.at(-1)).toBe(`relayer /v1/list/31337?groups=${groups.length}`);
    // It is asked only while there is something new to sign.
    expect(asked.length).toBeLessThan(20);
  });

  it('stays the last one while the relayer is behind, down or wrong', async () => {
    signs();
    const honest = network.relayer!;
    network.relayer = (groups) => honest(Math.min(groups, 3));
    await pass(30);
    expect(state()).toMatchObject({ signed_groups: 3, problem: null });

    const refused: Record<string, () => void> = {
      'the relayer has a different list': () => signs(numberToHex(7, { size: 32 })),
      'the relayer does not answer': () => {
        network.relayer = () => new Response('no', { status: 502 });
      },
    };
    for (const [problem, prepare] of Object.entries(refused)) {
      prepare();
      await pass(1);
      expect(state()).toMatchObject({ signed_groups: 3, problem });
    }
    signs();
    await pass(1);
    expect(state()).toMatchObject({ signed_groups: pool.list().groups.length, problem: null });
  });
});
