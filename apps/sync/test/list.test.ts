import { readFileSync } from 'node:fs';

import { listDigest, piecesOf } from '@moor/shielded';
import { GroupBuilder, readGroup } from '@moor/shielded/pool-list';
import { decodeTransactions, listTransactions } from '@moor/shielded/transaction-list';
import { bytesToHex, numberToHex } from 'viem';
import type { Hex } from 'viem';
import { beforeEach, describe, expect, it } from 'vitest';

import { extend, listName } from '../src/list';
import type { Chain, ListEnv } from '../src/platform';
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

const run = (chain = CHAIN, most?: number) =>
  extend(env, chain, { fetch: network.fetch, parents, now: ++minutes * 60_000 }, most);

/** So many minutes, with the chain past the last transaction and making blocks. */
async function pass(times = 60, chain = CHAIN) {
  network.latest = pool.block + CHAIN.settledAfter;
  for (let i = 0; i < times; i++, network.latest++, pool.block++) await run(chain);
}

const NODE = CHAIN.readers[0]!;
const SECOND = CHAIN.checkers[0]!;
const SPARE = { url: 'https://spare.test', mostBlocks: 1_000 };
const silent = () => {
  throw new Error('down');
};
/** How often a node was asked since the last time. */
function asks(of: string) {
  const { length } = network.asked.filter((asked) => asked.startsWith(`${of} `));
  network.asked.length = 0;
  return length;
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

  it('says how much it took in, no more than it may, and whether there is more to do', async () => {
    pool.transactions(20);
    network.latest = pool.block + CHAIN.settledAfter;
    expect(await run(CHAIN, 15)).toEqual({ taken: 15, more: true });
    expect(await run(CHAIN, 15)).toEqual({ taken: 5, more: false });
    expect(await run(CHAIN, 15)).toEqual({ taken: 0, more: false });
    pool.block += 3 * NODE.mostBlocks;
    network.latest = pool.block + CHAIN.settledAfter;
    expect(await run(CHAIN, 15)).toEqual({ taken: 0, more: true });
    network.second = network.main = () => null;
    expect(await run(CHAIN, 15)).toEqual({ taken: 0, more: false });
  });

  it('asks the second node for as many transactions at once as it takes', async () => {
    pool.transactions(23);
    await pass(10, { ...CHAIN, checkers: [{ ...SECOND, takes: 5 }] });
    expect(bytes(state().open)).toEqual(pool.list().open);
    const asked = network.requests.filter(({ of }) => of === 'second').map(({ calls }) => calls);
    expect(Math.max(...asked)).toBe(5);
    expect(asked.reduce((a, b) => a + b)).toBe(23);
  });

  it('reads old blocks from the node that has them, and new ones from the other', async () => {
    pool.transactions(100);
    pool.block += 9_000;
    pool.transactions(100);
    const readers = [
      { ...NODE, mostBlocks: 1_000, reach: 2_000 },
      { url: 'https://old.test', mostBlocks: 500 },
    ];
    const widest = { node: 0, old: 0 };
    const within =
      (node: 'node' | 'old', oldest: () => number) =>
      (method: string, [range]: unknown[], truth: unknown) => {
        if (method !== 'eth_getLogs') return truth;
        const { fromBlock, toBlock } = range as { fromBlock: string; toBlock: string };
        // Worse than one that refuses: it says there is nothing.
        if (Number(fromBlock) < oldest()) return [];
        widest[node] = Math.max(widest[node], Number(toBlock) - Number(fromBlock) + 1);
        return truth;
      };
    signs();
    network.main = within('node', () => network.latest - 2_100);
    network.old = within('old', () => 0);
    await pass(60, { ...CHAIN, readers });
    expect(state().problem).toBeNull();
    expect(bytes(state().open)).toEqual(pool.list().open);
    expect(widest.old).toBe(500);
    expect(widest.node).toBeGreaterThan(200);
  });

  describe('where old transactions cannot be searched', () => {
    const NAMING: Chain = { ...CHAIN, names: true };
    const names = () =>
      env.LISTS.sql
        .prepare('SELECT names FROM groups ORDER BY number')
        .all()
        .map((row) => decodeTransactions(bytes(row.names)));

    it('names those that each group is made of', async () => {
      pool.transactions(198);
      // Fills the group to the last leaf and pays out, which counts in the next.
      pool.transaction({ paysOut: true });
      expect(pool.leaves).toBe(1_024);
      pool.payOut();
      pool.transactions(300);
      pool.transaction({ sameBlock: true, paysOut: true });
      pool.payOut();
      pool.transactions(200);
      env.MOST_TRANSACTIONS = 150;
      signs();
      await pass(12, NAMING);

      const { groups } = pool.list();
      expect(groups.length).toBeGreaterThan(2);
      expect(kept()).toEqual(groups);
      const named = names();
      expect(named).toHaveLength(groups.length);
      // As a device reads them: these transactions and no others have to give the same group.
      for (const [number, transactions] of named.entries()) {
        const { firstBlock, lastBlock } = readGroup(groups[number]!);
        const inside = transactions.filter(
          ({ block }) => block >= firstBlock && block <= lastBlock,
        );
        const events = pool.events(inside.flatMap(({ hash }) => pool.byHash.get(hash)!));
        const first = events.find((event) => 'leafIndex' in event) as { leafIndex: number };
        const builder = GroupBuilder.from(first.leafIndex);
        const begun = builder.index;
        expect(builder.add(events)[number - begun], `group ${number}`).toEqual(groups[number]);
        expect(new Set(transactions.map(({ hash }) => hash)).size).toBe(transactions.length);
      }
      // What is in no full group yet is named as well.
      const open = decodeTransactions(bytes(state().names));
      const all = listTransactions(pool.logs, 0);
      expect([...new Set([...named.flat(), ...open].map(({ hash }) => hash))]).toEqual(
        all.map(({ hash }) => hash),
      );
      expect(open.at(-1)).toEqual(all.at(-1));
    });

    it('says up to which block none is left out', async () => {
      pool.transactions(3);
      for (let i = 0; i < 60; i++) pool.transaction({ sameBlock: true });
      const crowded = pool.block;
      pool.transactions(3);
      network.latest = pool.block + CHAIN.settledAfter + 7;
      await run(NAMING);
      expect(state().read_to).toBe(crowded - 1);
      for (let i = 0; i < 5; i++) await run(NAMING);
      expect(state().read_to).toBe(pool.block + 7);
      network.latest += 4;
      await run(NAMING);
      expect(state().read_to).toBe(pool.block + 11);
    });

    it('does not let payouts alone fill it up', async () => {
      pool.transactions(2);
      for (let i = 0; i < 4_500; i++) pool.payOut();
      pool.transactions(2);
      env.MOST_TRANSACTIONS = 1_000;
      await pass(16, NAMING);
      const open = decodeTransactions(bytes(state().names));
      expect(open.length).toBeGreaterThan(4_096);
      expect(open.length).toBeLessThan(4_410);
      expect(open.at(-1)!.leaves).toBe(pool.leaves);
      expect(bytes(state().open)).toEqual(pool.list().open);
    });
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
        problem: 'node.test and second.test tell a transaction differently',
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
    expect(state()).toMatchObject({ block: 0, problem: 'second.test lacks a transaction' });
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
      expect(state()).toMatchObject({ block: 0, problem: 'node.test gave two answers' });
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
    expect(state().span).toBe(NODE.mostBlocks);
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
    network.main = silent;
    pool.transactions(1);
    await pass(2);
    expect(state()).toMatchObject({ current_at: at * 60, problem: 'node.test does not answer' });
  });

  it('is not up to date on the word of a node that stopped following its chain', async () => {
    pool.transactions(2);
    await pass(20);
    const at = minutes;
    network.time = at * 60;
    for (let i = 0; i < 5; i++) await run();
    expect(state()).toMatchObject({ current_at: (at + 2) * 60, problem: 'node.test is behind' });
    network.time = (minutes + 1) * 60;
    await run();
    expect(state()).toMatchObject({ current_at: minutes * 60, problem: null });
  });

  describe('with stand-ins', () => {
    const TWO: Chain = { ...CHAIN, readers: [NODE, SPARE] };
    const complete = () => expect(bytes(state().open)).toEqual(pool.list().open);
    type Lie = Network['main'];
    const logs =
      (change: (truth: Parameters<NonNullable<Lie>>[2]) => unknown): Lie =>
      (method, _, truth) =>
        method === 'eth_getLogs' ? change(truth) : truth;

    it('reads from the next node while one is silent, says so, and goes back to it', async () => {
      pool.transactions(20);
      network.main = silent;
      await pass(3, TWO);
      complete();
      expect(state()).toMatchObject({
        current_at: minutes * 60,
        problem: 'node.test does not answer',
      });
      network.main = undefined;
      pool.transactions(20);
      asks('spare');
      await pass(3, TWO);
      complete();
      expect(state().problem).toBeNull();
      expect(asks('spare')).toBe(0);
    });

    it.each<[string, Lie]>([
      ['refuses to search', logs(() => 'x'.repeat(5_000_000))],
      ['answers without a result', logs(() => undefined)],
      ['answers with something else', logs(() => null)],
      ['answers with broken logs', logs((all) => all.map(() => ({})))],
      ['has no latest block', (method, _, truth) => (/Block/.test(method) ? null : truth)],
      ['has one without a number', (method, _, truth) => (/Block/.test(method) ? {} : truth)],
      ['leaves out a transaction', logs((all) => all.filter((log) => log !== pool.logs[3]))],
      ['tells one differently', logs((all) => all.map((log) => ({ ...log, data: '0x' })))],
      ['leaves out all but the last', logs((all) => all.slice(-1))],
    ])('reads from the next node while one %s', async (_, lie) => {
      pool.transactions(20);
      network.main = lie;
      await pass(5, TWO);
      complete();
    });

    it('reads from the next node while one has stopped following its chain', async () => {
      pool.transactions(5);
      await pass(5, TWO);
      const stopped = { number: numberToHex(network.latest), timestamp: numberToHex(minutes * 60) };
      network.main = (method, _, truth) => (/Block/.test(method) ? stopped : truth);
      pool.transactions(5);
      await pass(6, TWO);
      complete();
      expect(state()).toMatchObject({ current_at: minutes * 60, problem: 'node.test is behind' });
    });

    it('goes on right after a node that once told of blocks still to come', async () => {
      pool.transactions(5);
      await pass(5, TWO);
      network.latest += 5_000;
      await run(TWO);
      network.latest -= 5_000;
      pool.transactions(5);
      await pass(2, TWO);
      complete();
    });

    it.each([
      ['is not led', 5],
      ['is not led from its start', 0],
    ])('%s in circles by a node that never tells of one transaction', async (_, before) => {
      pool.transactions(5);
      await pass(before, TWO);
      pool.block += 5_000;
      pool.transaction();
      const hidden = pool.logs.at(-1)!.transactionHash;
      pool.block += 10_000;
      pool.transactions(2);
      network.main = logs((all) => all.filter((log) => log.transactionHash !== hidden));
      await pass(60, TWO);
      complete();
    });

    it('asks another node for the receipts while one is silent or lacks one', async () => {
      const checkers = [SECOND, { url: 'https://third.test', takes: 5 }];
      for (const lie of [silent, () => null]) {
        network.second = lie;
        pool.transactions(12);
        await pass(1, { ...CHAIN, checkers });
        complete();
        expect(state().problem).toMatch(/^second\.test (does not answer|lacks a transaction)$/);
      }
    });

    it('takes no node’s word for what that node said itself', async () => {
      const chain = { ...TWO, checkers: [SECOND, { url: SPARE.url }] };
      pool.transactions(5);
      network.main = network.second = silent;
      await pass(3, chain);
      expect(state()).toMatchObject({ block: 0, open: '' });
      expect(network.asked).not.toContain('spare eth_getTransactionReceipt');
      network.main = undefined;
      await pass(3, chain);
      complete();
    });

    it('is not held up by one node that is wrong about a transaction', async () => {
      const checkers = [SECOND, { url: 'https://third.test' }];
      pool.transactions(5);
      const without = { logs: [] } as unknown;
      network.second = () => without;
      await pass(1, { ...CHAIN, checkers });
      complete();
      expect(state().problem).toBe('node.test and second.test tell a transaction differently');
      pool.transactions(5);
      network.third = network.second;
      const { block } = state();
      await pass(3, { ...CHAIN, checkers });
      expect(state().block).toBe(block);
    });

    it('reads fewer blocks when that many receipts are too much for every node', async () => {
      const checkers = [SECOND, { url: 'https://third.test' }];
      pool.transactions(20);
      const fetch: typeof network.fetch = async (...request) => {
        const response = await network.fetch(...request);
        const body = (await response.clone().json()) as { result?: unknown }[];
        const isTooMuch = Array.isArray(body) && body.length > 8;
        return isTooMuch ? new Response(null, { status: 413 }) : response;
      };
      network.latest = pool.block + CHAIN.settledAfter;
      for (let i = 0; i < 30; i++)
        await extend(env, { ...CHAIN, checkers }, { fetch, parents, now: ++minutes * 60_000 });
      complete();
    });

    it('names every node that failed when none is left', async () => {
      pool.transactions(5);
      network.main = silent;
      network.spare = logs(() => undefined);
      await pass(2, TWO);
      expect(state()).toMatchObject({
        block: 0,
        problem: 'node.test does not answer; spare.test does not answer',
      });
      network.spare = undefined;
      await pass(3, TWO);
      complete();
    });

    it('reads on from the last log when only the second one tells of a gap', async () => {
      const both = { ...CHAIN, readers: [NODE, { ...SPARE, mostBlocks: NODE.mostBlocks }] };
      pool.transactions(5);
      await pass(5, both);
      const block = Number(state().block);
      pool.block += 2 * NODE.mostBlocks;
      await pass(5, both);
      expect(state().next_block).toBeGreaterThan(block);
      const { length } = pool.logs;
      pool.transactions(5);
      network.main = silent;
      const hidden = pool.logs[length]!.transactionHash;
      network.spare = logs((all) => all.filter((log) => log.transactionHash !== hidden));
      await pass(1, both);
      expect(state()).toMatchObject({ block, next_block: block });
    });

    it('reads less at once, or again from the start, whichever of them says so', async () => {
      pool.transactions(20);
      network.main = silent;
      network.spare = logs(() => 'x'.repeat(5_000_000));
      await pass(3, TWO);
      expect(state().span).toBeLessThan(NODE.mostBlocks / 4);
      network.spare = logs((all) => all.filter((log) => log !== pool.logs[3]));
      await pass(2, TWO);
      expect(state()).toMatchObject({ block: 0, next_block: CHAIN.firstBlock });
      network.spare = undefined;
      await pass(5, TWO);
      complete();
    });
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
