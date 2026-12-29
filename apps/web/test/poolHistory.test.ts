import { moorPoolAbi } from '@moor/contracts';
import { packEvents } from '@moor/shielded';
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionResult,
  getAbiItem,
  numberToHex,
  zeroHash,
} from 'viem';
import type { Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PoolChain } from '../src/lib/poolChains';
import type { PoolHistory } from '../src/private/poolHistory';

const POOL = '0x00000000333a85a114daE0eC29c4A626caEcd1bd';
const RESERVE = '0x00000000000000000000000000000000000000E0';
const NODE = 'https://node.example/';
const chain = {
  id: 'robinhood',
  name: 'Robinhood Chain',
  native: 'ETH',
  chainId: 4663,
  rpc: NODE,
  historyRpc: null,
  spareHistoryRpc: null,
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

/** One note in the pool, with `ciphertext` as a node tells it. */
const noteLog = (ciphertext: Hex) => {
  const args = { commitment: 9n, leafIndex: 0n, ciphertext } as Record<string, unknown>;
  const { inputs } = getAbiItem({ abi: moorPoolAbi, name: 'NoteCommitted' });
  const plain = inputs.filter((i) => !i.indexed);
  return {
    address: POOL,
    topics: encodeEventTopics({
      abi: moorPoolAbi,
      eventName: 'NoteCommitted',
      args,
    }),
    data: encodeAbiParameters(plain, plain.map((i) => args[i.name]) as never),
    blockNumber: numberToHex(4_000),
    blockTimestamp: numberToHex(77),
    blockHash: zeroHash,
    transactionHash: PAYMENT,
    transactionIndex: '0x0',
    logIndex: '0x0',
    removed: false,
  };
};
const PAYMENT = numberToHex(5, { size: 32 });

/** Everything asked of the nodes: a method, or the function called on the pool. */
let asked: string[];
let online: boolean;
/** What becomes of a question on its way to the node: it goes through unless this says otherwise. */
let onTheWay: (what: string) => Promise<unknown> | undefined;
let leaves: bigint;
/** What the nodes say of a payment, by host. One that is not named knows of none. */
let told: Record<string, ReturnType<typeof noteLog>>;

function answer(host: string, { method, params }: Call) {
  if (method === 'eth_blockNumber') return numberToHex(5_000);
  if (method === 'eth_getLogs') {
    const { address } = params[0] as unknown as { address: string | string[] };
    return [address].flat().includes(POOL) && told[host] ? [told[host]] : [];
  }
  if (method === 'eth_getTransactionReceipt') {
    return told[host]
      ? { transactionHash: PAYMENT, blockNumber: numberToHex(4_000), logs: [told[host]] }
      : null;
  }
  if (method !== 'eth_call') throw new Error(`not asked for: ${method}`);
  const { functionName } = decodeFunctionData({ abi: moorPoolAbi, data: params[0].data });
  const result = {
    domain: 7n,
    feeAsset: 8n,
    deploymentChainId: 4663n,
    wrappedNative: POOL,
    nextLeafIndex: leaves,
    nativeReserve: RESERVE,
    tokens: [],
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
  told = {};
  delete packed['robinhood'];
  vi.resetModules();
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    if (url === '/history.json') {
      asked.push(`packed ${init.integrity}`);
      return Promise.resolve(new Response(HISTORY));
    }
    const body = JSON.parse(init.body as string) as Call | Call[];
    const { host } = new URL(url);
    const [what] = [body].flat().map((call) => {
      const name =
        call.method === 'eth_call'
          ? decodeFunctionData({ abi: moorPoolAbi, data: call.params[0].data }).functionName
          : call.method;
      asked.push(`${host} ${name}`);
      return `${host} ${name}`;
    });
    if (!online) return Promise.reject(new TypeError('Failed to fetch'));
    const answered = (call: Call) => ({ jsonrpc: '2.0', id: call.id, result: answer(host, call) });
    const reply = () => Response.json(Array.isArray(body) ? body.map(answered) : answered(body));
    return onTheWay(what!)?.then(reply) ?? Promise.resolve(reply());
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** What comes packed with the app; nothing, unless a test puts it here. */
const packed: Record<string, unknown> = vi.hoisted(() => ({}));
vi.mock('../src/private/history', () => ({ PACKED: packed }));

const HISTORY = packEvents([
  {
    type: 'commitment',
    blockNumber: 1_000n,
    logIndex: 0,
    transactionHash: PAYMENT,
    leafIndex: 0,
    commitment: 9n,
    ciphertext: new Uint8Array([1, 2]),
  },
]);

const load = () => import('../src/private/poolHistory');
const never = () => new Promise(() => undefined);
const lost = () => Promise.reject(new TypeError('Failed to fetch'));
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
    history.follow({
      wanted: () => true,
      onMiss: missed,
      onAnswer: () => undefined,
      onDispute: () => undefined,
    });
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

  describe('that comes packed with the app', () => {
    const inTheApp = { to: 3_000n, leaves: 1, url: '/history.json', integrity: 'sha384-x' };
    const logsFrom = async () => {
      const { takeHistory } = await load();
      const { source } = takeHistory(chain, NODE);
      await source.latestBlock(chain.fromBlock);
      return source.events(chain.fromBlock, 3_900n);
    };

    it('is taken from there, and the node is asked for the rest', async () => {
      packed['robinhood'] = { ...inTheApp, pool: POOL.toLowerCase() };
      expect(await logsFrom()).toMatchObject([{ type: 'commitment', blockNumber: 1_000n }]);
      expect(asked).toContain('packed sha384-x');
      expect(asked.filter((what) => what.endsWith(' eth_getLogs'))).toHaveLength(1);
    });

    it('is left alone when it is of another pool', async () => {
      packed['robinhood'] = { ...inTheApp, pool: RESERVE };
      expect(await logsFrom()).toEqual([]);
      expect(asked).not.toContain('packed sha384-x');
    });
  });

  describe('on the default node of a chain with others', () => {
    const MAIN = 'rpc.mainnet.chain.robinhood.com';
    const SECOND = 'robinhood-rpc.publicnode.com';
    const live = { ...chain, rpc: `https://${MAIN}` };
    const read = async (rpcUrl: string, onDispute = () => undefined, of = live) => {
      const { takeHistory } = await load();
      const { source, follow } = takeHistory(of, rpcUrl);
      follow({ wanted: () => true, onMiss: () => {}, onAnswer: () => {}, onDispute });
      const events = source.events(3_600n, 4_400n);
      events.catch(() => undefined);
      await vi.advanceTimersByTimeAsync(10_000);
      return events;
    };

    it('takes a payment that a second node tells the same', async () => {
      told = { [MAIN]: noteLog('0x0102'), [SECOND]: noteLog('0x0102') };
      expect(await read(live.rpc)).toMatchObject([{ type: 'commitment', leafIndex: 0 }]);
      expect(asked).toContain(`${SECOND} eth_getTransactionReceipt`);
    });

    it('does not take one that it tells otherwise', async () => {
      told = { [MAIN]: noteLog('0x0103'), [SECOND]: noteLog('0x0102') };
      const disputed = vi.fn();
      await expect(read(live.rpc, disputed)).rejects.toThrow('Two nodes tell different things');
      expect(disputed).toHaveBeenCalled();
    });

    it('still does not when the balance is opened again and the second node is silent', async () => {
      told = { [MAIN]: noteLog('0x0103'), [SECOND]: noteLog('0x0102') };
      await expect(read(live.rpc)).rejects.toThrow('Two nodes tell different things');
      onTheWay = (what) => (what.startsWith(SECOND) ? lost() : undefined);
      await expect(read(live.rpc)).rejects.toThrow('Two nodes tell different things');
      told = { [MAIN]: noteLog('0x0102'), [SECOND]: noteLog('0x0102') };
      onTheWay = () => undefined;
      expect(await read(live.rpc)).toHaveLength(1);
    });

    it('does not ask the spare node to confirm what it told itself', async () => {
      const spare = 'spare.example';
      const of = { ...live, spareHistoryRpc: `https://${spare}` };
      told = { [spare]: noteLog('0x0103') };
      onTheWay = (what) => (what === `${MAIN} eth_blockNumber` ? lost() : undefined);
      const { takeHistory } = await load();
      const { source } = takeHistory(of, live.rpc);
      const head = source.latestBlock(3_600n);
      await vi.advanceTimersByTimeAsync(20_000);
      await head;
      const events = source.events(3_600n, 4_400n);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await events).toHaveLength(1);
      expect(asked).toContain(`${spare} eth_getLogs`);
      expect(asked).toContain(`${SECOND} eth_getTransactionReceipt`);
      expect(asked).toContain(`${MAIN} eth_getTransactionReceipt`);
      expect(asked).not.toContain(`${spare} eth_getTransactionReceipt`);
    });

    it('goes on after five seconds when no second node says a word', async () => {
      told = { [MAIN]: noteLog('0x0102') };
      onTheWay = (what) => (what.startsWith(SECOND) ? never() : undefined);
      const { takeHistory } = await load();
      const done = vi.fn();
      const { source } = takeHistory(live, live.rpc);
      void source.events(3_600n, 4_400n).then(done);
      await vi.advanceTimersByTimeAsync(5_100);
      expect(done).toHaveBeenCalled();
      expect(source.unconfirmedFrom).toBe(4_000n);
    });

    it('tells no other node about it when the user has picked their own', async () => {
      told = { 'mine.example': noteLog('0x0103') };
      expect(await read('https://mine.example/')).toHaveLength(1);
      expect(asked.every((what) => what.startsWith('mine.example '))).toBe(true);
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
      onDispute: () => undefined,
    });
    const head = history.patient.getBlockNumber();
    await vi.advanceTimersByTimeAsync(5_000);
    await head;
    expect(steps).toEqual(['silent', 'reading']);
  });
});
