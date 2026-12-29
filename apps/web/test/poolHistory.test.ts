import { moorPoolAbi } from '@moor/contracts';
import { decodeFunctionData, encodeFunctionResult, numberToHex } from 'viem';
import type { Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PoolChain } from '../src/lib/poolChains';
import type { PoolHistory } from '../src/private/poolHistory';

const POOL = '0x00000000333a85a114daE0eC29c4A626caEcd1bd';
const NODE = 'https://node.example/';
const chain = {
  id: 'robinhood',
  name: 'Robinhood Chain',
  native: 'ETH',
  chainId: 4663,
  rpc: NODE,
  historyRpc: null,
  spareHistoryRpc: null,
  listed: null,
  pool: POOL,
  fromBlock: 100n,
  tokens: [],
  feeForwarder: null,
  confirmations: 2n,
  settledAfter: 20n,
  pageSize: 1_000n,
  saveEvery: 1_000n,
} as unknown as PoolChain;

type Call = { id: number; method: string; params: [{ data: Hex }, Hex] };

/** Everything asked of the nodes: a method, or the function called on the pool. */
let asked: string[];
let online: boolean;
/** What becomes of a question on its way to the node: it goes through unless this says otherwise. */
let onTheWay: (what: string) => Promise<unknown> | undefined;
let leaves: bigint;

function answer({ method, params }: Call) {
  if (method === 'eth_blockNumber') return numberToHex(5_000);
  if (method === 'eth_getLogs') return [];
  if (method !== 'eth_call') throw new Error(`not asked for: ${method}`);
  const { functionName } = decodeFunctionData({ abi: moorPoolAbi, data: params[0].data });
  const result = {
    domain: 7n,
    feeAsset: 8n,
    deploymentChainId: 4663n,
    wrappedNative: POOL,
    nextLeafIndex: leaves,
  }[functionName as 'domain'];
  return encodeFunctionResult({ abi: moorPoolAbi, functionName: functionName, result });
}

beforeEach(() => {
  // Retries of one test would go on in the next.
  vi.useFakeTimers();
  asked = [];
  online = true;
  onTheWay = () => undefined;
  leaves = 0n;
  vi.resetModules();
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const call = JSON.parse(init.body as string) as Call;
    const name =
      call.method === 'eth_call'
        ? decodeFunctionData({ abi: moorPoolAbi, data: call.params[0].data }).functionName
        : call.method;
    const what = `${new URL(url).host} ${name}`;
    asked.push(what);
    if (!online) return Promise.reject(new TypeError('Failed to fetch'));
    const reply = () => Response.json({ jsonrpc: '2.0', id: call.id, result: answer(call) });
    return onTheWay(what)?.then(reply) ?? Promise.resolve(reply());
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const load = () => import('../src/private/poolHistory');
const settled = () => vi.waitFor(() => expect(asked).toContain('node.example nextLeafIndex'));

describe('a pool read before its private balance opens', () => {
  it('is not read again when the balance opens', async () => {
    const { readHistoryAhead, takeHistory } = await load();
    readHistoryAhead(chain, NODE);
    await settled();
    const history = takeHistory(chain, NODE);
    const before = asked.length;
    expect(await history.context()).toMatchObject({ domain: 7n, feeAsset: 8n, address: POOL });
    expect(await history.source.leafCount(3_000n)).toBe(0);
    expect(asked.slice(before)).toEqual([]);
  });

  it('is read once, however often it is asked for', async () => {
    const { readHistoryAhead, takeHistory } = await load();
    readHistoryAhead(chain, NODE);
    readHistoryAhead(chain, NODE);
    await settled();
    takeHistory(chain, NODE);
    const before = asked.length;
    readHistoryAhead(chain, NODE);
    await vi.advanceTimersByTimeAsync(20);
    expect(asked.filter((what) => what.endsWith(' domain'))).toHaveLength(1);
    expect(asked).toHaveLength(before);
  });

  it('is not read ahead once the balance is opening', async () => {
    const { readHistoryAhead, takeHistory } = await load();
    const history = takeHistory(chain, NODE);
    readHistoryAhead(chain, NODE);
    await vi.advanceTimersByTimeAsync(20);
    expect(asked).toEqual([]);
    expect(await history.context()).toMatchObject({ domain: 7n });
  });

  it('is read from the node in use now', async () => {
    const { readHistoryAhead, takeHistory } = await load();
    readHistoryAhead(chain, NODE);
    await settled();
    const history = takeHistory(chain, 'https://mine.example/');
    asked = [];
    await history.context();
    expect(asked.every((what) => what.startsWith('mine.example '))).toBe(true);
    expect(asked).not.toEqual([]);
  });

  it('waits for the node when the balance opens after a lost connection', async () => {
    const { readHistoryAhead, takeHistory } = await load();
    online = false;
    readHistoryAhead(chain, NODE);
    await vi.waitFor(() => expect(asked.length).toBeGreaterThan(3));
    const history = takeHistory(chain, NODE);
    const missed = vi.fn(() => {
      online = true;
    });
    history.follow({ wanted: () => true, onMiss: missed, onAnswer: () => undefined });
    const context = history.context();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await context).toMatchObject({ domain: 7n });
    expect(missed).toHaveBeenCalled();
  });

  it('is read ahead again after a try that failed', async () => {
    const { readHistoryAhead, takeHistory } = await load();
    online = false;
    readHistoryAhead(chain, NODE);
    await vi.waitFor(() => expect(asked).toContain('node.example eth_blockNumber'));
    await vi.waitFor(
      () => {
        const before = asked.length;
        readHistoryAhead(chain, NODE);
        expect(asked.length).toBeGreaterThan(before);
      },
      { timeout: 4_000 },
    );
    online = true;
    await settled();
    const before = asked.length;
    expect(await takeHistory(chain, NODE).source.leafCount(3_000n)).toBe(0);
    expect(asked).toHaveLength(before);
  });

  describe('with a slow node to fall back on', () => {
    const withSpare = { ...chain, spareHistoryRpc: 'https://spare.example/' };
    const never = () => new Promise(() => undefined);
    const lost = () => Promise.reject(new TypeError('Failed to fetch'));
    const readsLogs = async (take: () => PoolHistory) => {
      asked = [];
      const { source } = take();
      const head = await source.latestBlock();
      await source.events(head - 10n, head).catch(() => undefined);
      const logs = asked.filter((what) => what.endsWith(' eth_getLogs'));
      return [...new Set(logs)];
    };

    it('starts with the main node after a try it did not finish', async () => {
      const { readHistoryAhead, takeHistory } = await load();
      leaves = 3n;
      onTheWay = (what) => (what === 'node.example eth_getLogs' ? lost() : undefined);
      readHistoryAhead(withSpare, NODE);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(asked).toContain('node.example eth_getLogs');
      expect(asked).not.toContain('spare.example eth_getLogs');
      onTheWay = () => undefined;
      expect(await readsLogs(() => takeHistory(withSpare, NODE))).toEqual([
        'node.example eth_getLogs',
      ]);
    });

    it('does not wait for a reading that has not heard from the node', async () => {
      const { readHistoryAhead, takeHistory } = await load();
      onTheWay = (what) => (what.endsWith('eth_blockNumber') ? never() : undefined);
      readHistoryAhead(withSpare, NODE);
      await vi.waitFor(() => expect(asked).toContain('node.example eth_blockNumber'));
      onTheWay = () => undefined;
      expect(await readsLogs(() => takeHistory(withSpare, NODE))).toEqual([
        'node.example eth_getLogs',
      ]);
    });

    it('does not wait for a reading that the slow node is on', async () => {
      const { readHistoryAhead, takeHistory } = await load();
      leaves = 3n;
      onTheWay = (what) =>
        what === 'node.example eth_blockNumber'
          ? lost()
          : what === 'spare.example eth_getLogs'
            ? never()
            : undefined;
      readHistoryAhead(withSpare, NODE);
      await vi.waitFor(() => expect(asked).toContain('spare.example eth_getLogs'), {
        timeout: 4_000,
      });
      onTheWay = () => undefined;
      expect(await readsLogs(() => takeHistory(withSpare, NODE))).toEqual([
        'node.example eth_getLogs',
      ]);
    });

    it('goes on with a search for old transactions, whichever node answers for the newest', async () => {
      const { readHistoryAhead, takeHistory } = await load();
      const listed = {
        url: null,
        nodes: [NODE],
        countNodes: ['https://counts.example/'],
        recentNodes: [NODE, 'https://spare.example/'],
        recentBlocks: 1_000n,
        recentPage: 1_000n,
      };
      const searched = { ...chain, listed } as unknown as PoolChain;
      let answerCounts = () => {};
      const held = new Promise<void>((resolve) => (answerCounts = resolve));
      leaves = 3n;
      onTheWay = (what) =>
        what === 'node.example eth_blockNumber'
          ? lost()
          : what.startsWith('counts.example')
            ? held
            : undefined;
      readHistoryAhead(searched, NODE);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(asked).toContain('counts.example nextLeafIndex');
      asked = [];
      const head = takeHistory(searched, NODE).source.latestBlock();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(asked.filter((what) => what.endsWith('eth_blockNumber'))).toEqual([]);
      answerCounts();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await head).toBe(5_000n);
    });

    it('goes by what the slow node has read to the end', async () => {
      const { readHistoryAhead, takeHistory } = await load();
      onTheWay = (what) => (what === 'node.example eth_blockNumber' ? lost() : undefined);
      readHistoryAhead(withSpare, NODE);
      await vi.waitFor(() => expect(asked).toContain('spare.example nextLeafIndex'), {
        timeout: 4_000,
      });
      await vi.advanceTimersByTimeAsync(5_000);
      asked = [];
      expect(await takeHistory(withSpare, NODE).source.leafCount(3_000n)).toBe(0);
      expect(asked).toEqual([]);
    });
  });

  it('says so when the node is back', async () => {
    const { takeHistory } = await load();
    online = false;
    const history = takeHistory(chain, NODE);
    const steps: string[] = [];
    history.follow({
      wanted: () => true,
      onMiss: () => {
        steps.push('silent');
        online = true;
      },
      onAnswer: () => steps.push('reading'),
    });
    const head = history.patient.getBlockNumber();
    await vi.advanceTimersByTimeAsync(5_000);
    await head;
    expect(steps).toEqual(['silent', 'reading']);
  });
});
