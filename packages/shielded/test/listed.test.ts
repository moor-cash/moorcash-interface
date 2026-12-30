import { moorPoolAbi, moorRelayFeesAbi, moorReserveAbi } from '@moor/contracts';
import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionResult,
  getAbiItem,
  getAddress,
  numberToHex,
} from 'viem';
import type { Abi, AbiEvent, Address, Hex, PublicClient } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import { HistoryError, listedEventSource, rpcEventSource } from '../src/index';
import type { PoolEvent } from '../src/index';
import { listTransactions } from '../src/transaction-list';
import type { PoolList, RawLog } from '../src/transaction-list';
import { POOL, USDC } from './fake-chain';

const FORWARDER = getAddress('0x00000000000000000000000000000000000000f0');
const NATIVE_RESERVE = getAddress('0x00000000000000000000000000000000000000e0');
const USDC_RESERVE = getAddress('0x00000000000000000000000000000000000000e1');
const WALLET = getAddress('0x00000000000000000000000000000000000000b0');
const START = 1_000;
const RECENT = 500n;
const PAGE = 200n;

type Log = RawLog & { address: Address; data: Hex; blockTimestamp: Hex };
const word = (n: number) => numberToHex(n, { size: 32 });

/** A chain whose pool is used once at each of `paidAt`; `payoutsAt` are payouts of the forwarder alone. */
function chainOf(head: number, paidAt: number[], payoutsAt: number[] = []) {
  const logs: Log[] = [];
  let leaves = 0;
  let index = 0;
  let tx = 0;
  const log = (block: number, address: Address, eventName: string, args: object) => {
    const abi = ({ [POOL]: moorPoolAbi, [FORWARDER]: moorRelayFeesAbi }[address] ??
      moorReserveAbi) as Abi;
    const plain = (getAbiItem({ abi, name: eventName }) as AbiEvent).inputs.filter(
      (i) => !i.indexed,
    );
    logs.push({
      address,
      blockNumber: numberToHex(block),
      blockTimestamp: numberToHex(1_700_000_000 + block),
      logIndex: numberToHex(index++),
      transactionHash: word(tx),
      topics: encodeEventTopics({ abi, eventName, args }) as string[],
      data: encodeAbiParameters(
        plain,
        plain.map((i) => (args as Record<string, unknown>)[i.name!]),
      ),
    });
  };
  const pay = (block: number) => {
    tx++;
    log(block, NATIVE_RESERVE, 'Deposited', { from: WALLET, amount: 9n });
    for (let i = 0; i < 3; i++) log(block, POOL, 'NullifierSpent', { nullifier: word(tx * 9 + i) });
    for (let i = 0; i < 5; i++) {
      log(block, POOL, 'NoteCommitted', {
        leafIndex: leaves++,
        commitment: BigInt(tx * 100 + i),
        ciphertext: '0x1234',
      });
    }
    log(block, USDC_RESERVE, 'Paid', { to: WALLET, amount: 7n });
    // What a token of the same transaction logs is nobody's business here.
    log(block, USDC, 'Paid', { to: WALLET, amount: 7n });
  };
  const payOut = (block: number) => {
    tx++;
    log(block, FORWARDER, 'Claimed', { account: WALLET, recipient: WALLET, token: USDC, sent: 1n });
  };
  [...paidAt.map((at) => ({ at, go: pay })), ...payoutsAt.map((at) => ({ at, go: payOut }))]
    .sort((a, b) => a.at - b.at)
    .forEach(({ at, go }) => go(at));

  const leavesBy = (block: number) =>
    logs.filter((l) => l.topics[0] === leafTopic && Number(l.blockNumber) <= block).length;
  const leafTopic = encodeEventTopics({ abi: moorPoolAbi, eventName: 'NoteCommitted' })[0];
  const watched = (l: Log) => l.address === POOL || l.address === FORWARDER;
  const list = (to: number): PoolList => ({
    to,
    transactions: listTransactions(
      logs.filter((l) => watched(l) && Number(l.blockNumber) <= to),
      0,
    ),
  });

  /** A node that keeps logs and state from `keeps` on, and every transaction when it has `receipts`. */
  const node = ({ keeps = 0, receipts = false, down = false } = {}) => {
    const asked: string[] = [];
    const state = {
      down,
      forgets: new Set<string>(),
      answers: Infinity,
      widest: 0,
      /** Old blocks the node is asked about and never answers for. */
      silentUpTo: 0,
    };
    const old = (block: number) => {
      if (block < keeps) throw new Error(`block ${block} is not kept here`);
      if (block > head) throw new Error('header not found');
    };
    const request = async ({ method, params }: { method: string; params?: unknown }) => {
      await Promise.resolve();
      asked.push(method);
      if (state.down || state.answers-- <= 0) throw new Error('down');
      const [first, second] = (params ?? []) as [never, string];
      if (method === 'eth_blockNumber') return numberToHex(head);
      if (method === 'eth_getLogs') {
        const { address, fromBlock, toBlock } = first as {
          address: Address | Address[];
          fromBlock: string;
          toBlock: string;
        };
        old(Number(fromBlock));
        state.widest = Math.max(state.widest, Number(toBlock) - Number(fromBlock) + 1);
        const of = [address].flat().map((a) => getAddress(a));
        return logs.filter(
          (l) =>
            of.includes(l.address) &&
            Number(l.blockNumber) >= Number(fromBlock) &&
            Number(l.blockNumber) <= Number(toBlock),
        );
      }
      if (method === 'eth_getTransactionReceipt' && receipts) {
        if (state.forgets.has(first)) return null;
        const own = logs.filter((l) => l.transactionHash === first);
        return own.length === 0
          ? null
          : { blockNumber: own[0]!.blockNumber, transactionHash: first, logs: own };
      }
      if (method === 'eth_getBlockReceipts' && receipts) {
        const own = logs.filter((l) => l.blockNumber === first);
        return [...new Set(own.map((l) => l.transactionHash))].map((hash) => ({
          transactionHash: hash,
          logs: own.filter((l) => l.transactionHash === hash),
        }));
      }
      if (method !== 'eth_call') throw new Error(`${method} is not served here`);
      const block = second === 'latest' ? head : Number(second);
      old(block);
      if (block <= state.silentUpTo) await new Promise(() => undefined);
      const call = decodeFunctionData({ abi: moorPoolAbi, data: (first as { data: Hex }).data });
      const { functionName } = call;
      const result = {
        nextLeafIndex: leavesBy(block),
        nativeReserve: NATIVE_RESERVE,
        tokens: [USDC],
        reserveOf: USDC_RESERVE,
        isKnownRoot: true,
      }[functionName as string];
      return encodeFunctionResult({ abi: moorPoolAbi, functionName, result: result as never });
    };
    const client = createPublicClient({ transport: custom({ request }, { retryCount: 0 }) });
    return { client: client as PublicClient, asked, state };
  };
  return { head, node, list };
}

/** The source under test on `chain`, with the parts a test may swap. */
function listedOn(
  chain: ReturnType<typeof chainOf>,
  {
    list = () => Promise.resolve(chain.list(chain.head - 20)),
    from = START,
  }: { list?: (() => Promise<PoolList>) | null; from?: number } = {},
) {
  const recent = chain.node({ keeps: chain.head - Number(RECENT) });
  const nodes = [
    chain.node({ receipts: true, keeps: chain.head }),
    chain.node({ receipts: true, keeps: chain.head }),
  ];
  const past = chain.node();
  const read = vi.fn(list ?? (() => Promise.reject(new Error('nobody serves it'))));
  const source = listedEventSource({
    recent: rpcEventSource(recent.client, POOL, FORWARDER),
    recentBlocks: RECENT,
    recentPage: PAGE,
    list: list && read,
    nodes: nodes.map(({ client }) => client),
    past: past.client,
    client: recent.client,
    pool: POOL,
    forwarder: FORWARDER,
    startBlock: BigInt(from),
  });
  return { source, recent, nodes, past, list: read };
}

const inOrder = (events: PoolEvent[]) =>
  [...events].sort((a, b) => Number(a.blockNumber - b.blockNumber) || a.logIndex - b.logIndex);

const CHAIN = () => chainOf(9_000, [1_010, 1_010, 2_500, 4_000, 8_700, 8_990], [2_600, 8_800]);

describe('a history read by a list of transactions', () => {
  it('is what a node with every log would give', async () => {
    const chain = CHAIN();
    const { source, past } = listedOn(chain);
    const full = rpcEventSource(chain.node().client, POOL, FORWARDER);
    const head = await source.latestBlock();
    expect(head).toBe(9_000n);
    const [from, last] = [BigInt(START), head - 5n];
    const events = inOrder(await source.events(from, last));
    expect(events.length).toBe(6 * 10 + 2);
    expect(events).toEqual(inOrder(await full.events(from, last)));
    for (const [a, b] of [
      [1_011n, 2_599n],
      [2_501n, 3_999n],
      [8_000n, 8_990n],
    ] as const) {
      expect(inOrder(await source.events(a, b))).toEqual(inOrder(await full.events(a, b)));
    }
    expect(past.asked).toEqual([]);
  });

  it('asks for the list once in a scan, and not at all for the newest blocks', async () => {
    const { source, list } = listedOn(CHAIN());
    await source.latestBlock();
    await source.events(8_600n, 8_995n);
    expect(list).not.toHaveBeenCalled();
    await Promise.all([source.events(1_000n, 4_999n), source.events(5_000n, 8_995n)]);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('shares the transactions among the nodes and asks another for what one does not have', async () => {
    const chain = chainOf(
      9_000,
      Array.from({ length: 60 }, (_, i) => 1_000 + i),
    );
    const { source, nodes } = listedOn(chain);
    await source.latestBlock();
    expect(await source.events(1_000n, 2_000n)).toHaveLength(60 * 10);
    expect(nodes.every(({ asked }) => asked.length >= 20)).toBe(true);

    nodes[0]!.state.forgets.add(word(3));
    expect(await source.events(1_000n, 2_000n)).toHaveLength(60 * 10);
    nodes[0]!.state.down = true;
    expect(await source.events(1_000n, 2_000n)).toHaveLength(60 * 10);
    nodes[1]!.state.down = true;
    await expect(source.events(1_000n, 2_000n)).rejects.toThrow(HistoryError);
  });

  it('asks for the newest blocks in pages both of their nodes serve', async () => {
    const chain = CHAIN();
    const { source, recent } = listedOn(chain, { list: () => Promise.resolve(chain.list(8_500)) });
    await source.latestBlock();
    const full = rpcEventSource(chain.node().client, POOL, FORWARDER);
    for (const from of [1_000n, 8_501n]) {
      recent.state.widest = 0;
      const events = inOrder(await source.events(from, 9_000n));
      expect(events).toEqual(inOrder(await full.events(from, 9_000n)));
      expect(recent.state.widest).toBeGreaterThan(0);
      expect(recent.state.widest).toBeLessThanOrEqual(Number(PAGE));
    }
  });

  it('says at once that it cannot tell an old leaf count', async () => {
    const { source, recent } = listedOn(CHAIN());
    await source.latestBlock();
    recent.asked.length = 0;
    await expect(source.leafCount(4_000n)).rejects.toThrow(HistoryError);
    expect(recent.asked).toEqual([]);
    expect(await source.leafCount(8_995n)).toBe(30);
  });
});

describe('the list a source writes for the next reader', () => {
  const to = 8_400;

  it('names what the search found', async () => {
    const chain = CHAIN();
    const { source } = listedOn(chain, { list: null });
    await source.latestBlock();
    const { transactions } = chain.list(to);
    expect(await source.poolList(BigInt(to))).toEqual({
      to,
      // The payout at block 2,600 added no leaf, so no search can see it.
      transactions: transactions.filter(({ block }) => block !== 2_600),
    });
  });

  it('goes on from an older one', async () => {
    const chain = CHAIN();
    const { source, past } = listedOn(chain, { list: () => Promise.resolve(chain.list(3_000)) });
    await source.latestBlock();
    expect(await source.poolList(BigInt(to))).toEqual(chain.list(to));
    // One payment since, at block 4,000.
    expect(past.asked.length).toBeLessThan(18);
  });

  it('ends where it was asked to, though more is known', async () => {
    const chain = CHAIN();
    const { source } = listedOn(chain);
    await source.latestBlock();
    expect(await source.poolList(3_000n)).toEqual(chain.list(3_000));
  });
});

describe('the names of some old transactions', () => {
  const namesOf = (chain: ReturnType<typeof chainOf>, from: number, to: number) =>
    chain.list(to).transactions.filter(({ block }) => block >= from);

  it('give their events without a search, from any leaf on', async () => {
    const chain = CHAIN();
    const { source, past, list } = listedOn(chain, { list: null });
    const full = rpcEventSource(chain.node().client, POOL, FORWARDER);
    await source.latestBlock();
    const names = namesOf(chain, 2_500, 8_700);
    for (const [a, b] of [
      [2_500n, 8_700n],
      [2_600n, 8_600n],
      [4_000n, 4_000n],
      [4_001n, 8_699n],
    ] as const)
      expect(inOrder(await source.events(a, b, names))).toEqual(inOrder(await full.events(a, b)));
    expect(past.asked).toEqual([]);
    expect(list).not.toHaveBeenCalled();
  });

  it('are not taken when they are wrong, which says nothing against the list', async () => {
    const chain = CHAIN();
    const { source, past } = listedOn(chain);
    await source.latestBlock();
    const names = namesOf(chain, 1_010, 8_700);
    for (const spoilt of [
      names.map((one, i) => (i === 1 ? { ...one, hash: word(999) } : one)),
      names.map((one, i) => (i === 2 ? { ...one, block: one.block + 1 } : one)),
      names.filter((_, i) => i !== 2),
      names.map((one, i) => (i === 0 ? { ...one, leaves: 4 } : one)),
    ])
      await expect(source.events(1_010n, 8_600n, spoilt)).rejects.toThrow(HistoryError);
    expect(await source.events(1_010n, 8_600n)).toHaveLength(4 * 10 + 1);
    expect(past.asked).toEqual([]);
  });

  it('may be wrong of one group without a word against who names the newest', async () => {
    const chain = CHAIN();
    const { source, past } = listedOn(chain, { list: () => Promise.reject(new Error('down')) });
    await source.latestBlock();
    const names = namesOf(chain, 2_500, 8_300);
    await expect(source.events(2_500n, 8_600n, names.slice(1).reverse())).rejects.toThrow();
    source.nameTransactions!({ to: 8_300, transactions: names });
    expect(await source.events(2_500n, 8_600n)).toHaveLength(2 * 10 + 1);
    expect(past.asked.length).toBeLessThan(4);
  });

  it('are gone by from there on when someone tells the newest, and only what follows is searched', async () => {
    const chain = CHAIN();
    const { source, past } = listedOn(chain, { list: () => Promise.resolve(chain.list(2_000)) });
    await source.latestBlock();
    source.nameTransactions!({ to: 8_300, transactions: namesOf(chain, 2_500, 8_300) });
    const events = inOrder(await source.events(2_501n, 8_600n));
    const full = rpcEventSource(chain.node().client, POOL, FORWARDER);
    expect(events).toEqual(inOrder(await full.events(2_501n, 8_600n)));
    expect(past.asked.length).toBeLessThan(4);
    // Nothing is said of what was before them.
    past.asked.length = 0;
    expect(await source.events(2_001n, 8_600n)).toHaveLength(2 * 10);
    expect(past.asked.length).toBeGreaterThan(10);
  });

  it.each([
    ['too few', (names: PoolList['transactions']) => names.slice(0, -1)],
    [
      'one nobody has',
      (names: PoolList['transactions']) =>
        names.map((one, i) => (i === 1 ? { ...one, hash: word(999) } : one)),
    ],
  ])('are let go of when the newest turn out to be %s', async (_, spoil) => {
    const chain = CHAIN();
    const { source, list } = listedOn(chain, { list: () => Promise.resolve(chain.list(2_000)) });
    await source.latestBlock();
    const tell = () =>
      source.nameTransactions!({ to: 8_300, transactions: spoil(namesOf(chain, 2_500, 8_300)) });
    tell();
    await source.events(2_500n, 8_600n).catch(() => undefined);
    // Said again, it is no better.
    tell();
    expect(await source.events(2_500n, 8_600n)).toHaveLength(2 * 10);
    expect(await source.events(1_000n, 1_900n)).toHaveLength(2 * 10);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('are of no use when there are none', async () => {
    const chain = CHAIN();
    const { source } = listedOn(chain);
    await source.latestBlock();
    source.nameTransactions!({ to: 8_300, transactions: [] });
    expect(await source.events(2_500n, 8_600n)).toHaveLength(2 * 10 + 1);
  });
});

describe('a list that cannot be used', () => {
  /** Every event up to the end of the chain, but for the payouts nobody listed. */
  const whole = async (chain: ReturnType<typeof chainOf>, { payouts = true } = {}) => {
    const full = rpcEventSource(chain.node().client, POOL, FORWARDER);
    const events = inOrder(await full.events(BigInt(START), BigInt(chain.head)));
    return payouts ? events : events.filter((e) => e.type !== 'settled' || e.blockNumber >= 8_500n);
  };
  const readAll = async (source: ReturnType<typeof listedOn>['source']) =>
    inOrder(await source.events(BigInt(START), await source.latestBlock()));

  it('is made up for by searching the counts of leaves when nobody serves it', async () => {
    const chain = CHAIN();
    const { source, past, list } = listedOn(chain, {
      list: () => Promise.reject(new Error('down')),
    });
    expect(await readAll(source)).toEqual(await whole(chain, { payouts: false }));
    const asked = past.asked.length;
    expect(asked).toBeLessThan(4 * 14);
    // What was found is kept, so the next page of the scan searches nothing.
    await source.events(3_000n, 5_000n);
    expect(past.asked).toHaveLength(asked);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('is not needed where nobody serves one', async () => {
    const chain = CHAIN();
    const { source, list } = listedOn(chain, { list: null });
    expect(await readAll(source)).toEqual(await whole(chain, { payouts: false }));
    expect(list).not.toHaveBeenCalled();
  });

  it('lets each page of a scan be searched by itself, so one that is done can be saved', async () => {
    const chain = CHAIN();
    const { source, past, list } = listedOn(chain, {
      list: () => Promise.reject(new Error('down')),
    });
    await source.latestBlock();
    past.state.silentUpTo = 2_999;
    void source.events(BigInt(START), 3_000n);
    const second = await source.events(3_001n, 8_000n);
    expect(new Set(second.map((e) => e.blockNumber))).toEqual(new Set([4_000n]));
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('is read page by page too when it ends long before the newest blocks', async () => {
    const chain = CHAIN();
    const { source, past, list } = listedOn(chain, {
      list: () => Promise.resolve(chain.list(2_000)),
    });
    await source.latestBlock();
    const pages = [
      [START, 2_200],
      [2_201, 5_000],
      [5_001, chain.head],
    ].map(([from, to]) => source.events(BigInt(from!), BigInt(to!)));
    expect(inOrder((await Promise.all(pages)).flat())).toEqual(
      await whole(chain, { payouts: false }),
    );
    expect(list).toHaveBeenCalledTimes(1);
    // Two payments since, and the two ends of each page.
    expect(past.asked.length).toBeLessThan(2 * 14 + 3 * 2);
  });

  it('is asked for again by the next scan when it did not come', async () => {
    const chain = CHAIN();
    let served = false;
    const { source, list } = listedOn(chain, {
      list: () => (served ? Promise.resolve(chain.list(8_980)) : Promise.reject(new Error('down'))),
    });
    await source.latestBlock();
    await source.events(BigInt(START), 2_000n);
    await source.events(2_001n, 3_000n);
    expect(list).toHaveBeenCalledTimes(1);
    served = true;
    await source.latestBlock();
    await source.events(3_001n, 5_000n);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('is only searched from where it ends when it stopped following the chain', async () => {
    const chain = CHAIN();
    const { source, past } = listedOn(chain, { list: () => Promise.resolve(chain.list(3_000)) });
    expect(await readAll(source)).toEqual(await whole(chain));
    // One payment since, at block 4,000.
    expect(past.asked.length).toBeLessThan(18);
  });

  it('is only searched for the blocks a scan has not read yet', async () => {
    const chain = CHAIN();
    const { source, past } = listedOn(chain, { list: () => Promise.reject(new Error('down')) });
    await source.latestBlock();
    const events = await source.events(3_900n, 8_600n);
    expect(new Set(events.map((e) => e.blockNumber))).toEqual(new Set([4_000n]));
    expect(past.asked.length).toBeLessThan(18);
  });

  it.each([
    [
      'leaves a transaction out',
      (l: PoolList) => ({ ...l, transactions: l.transactions.slice(0, -2) }),
    ],
    [
      'names one the chain does not have',
      (l: PoolList) => ({
        ...l,
        transactions: l.transactions.map((t, i) => (i === 3 ? { ...t, hash: word(999) } : t)),
      }),
    ],
    [
      'puts one in the wrong place',
      (l: PoolList) => ({
        ...l,
        transactions: l.transactions.map((t, i) => (i === 2 ? { ...t, block: t.block + 1 } : t)),
      }),
    ],
    [
      'leaves one out and hides it in the counts',
      (l: PoolList) => ({ ...l, transactions: l.transactions.filter((_, i) => i !== 2) }),
    ],
  ])('is noticed when it %s, and searched for instead', async (_, spoil) => {
    const chain = CHAIN();
    const { source, list } = listedOn(chain, {
      list: () => Promise.resolve(spoil(chain.list(8_980))),
    });
    // The page fails whole or comes whole; it never comes with something missing.
    const first = await readAll(source).catch((error: unknown) => error);
    if (first instanceof Error) expect(first).toBeInstanceOf(HistoryError);
    expect(await readAll(source)).toEqual(await whole(chain, { payouts: false }));
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('keeps what a search has found when it is cut off', async () => {
    const chain = CHAIN();
    const { source, past } = listedOn(chain, { list: () => Promise.reject(new Error('down')) });
    await source.latestBlock();
    past.state.answers = 20;
    await expect(readAll(source)).rejects.toThrow(HistoryError);
    const before = past.asked.length;
    past.state.answers = Infinity;
    expect(await readAll(source)).toEqual(await whole(chain, { payouts: false }));
    expect(past.asked.length - before).toBeLessThan(4 * 14 - 18);
  });

  it('does not turn a silent node into a wrong list', async () => {
    const chain = CHAIN();
    const { source, recent, list, past } = listedOn(chain);
    await source.latestBlock();
    recent.state.down = true;
    await expect(source.events(1_000n, 4_000n)).rejects.toThrow(HistoryError);
    recent.state.down = false;
    await source.events(1_000n, 4_000n);
    expect(list).toHaveBeenCalledTimes(2);
    expect(past.asked).toEqual([]);
  });
});
