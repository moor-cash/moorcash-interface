import { moorPoolAbi, moorReserveAbi } from '@moor/contracts';
import {
  HttpRequestError,
  ResponseBodyTooLargeError,
  RpcRequestError,
  encodeAbiParameters,
  encodeEventTopics,
  getAbiItem,
  getAddress,
  numberToHex,
  zeroAddress,
} from 'viem';
import type { Abi, AbiEvent, Address, PublicClient } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import { ANSWER_TOO_LARGE, rpcEventSource } from '../src/index';
import type { HeaderSource, PoolEvent } from '../src/index';
import { POOL, USDC } from './fake-chain';

const NATIVE_RESERVE = getAddress('0x00000000000000000000000000000000000000e0');
const USDC_RESERVE = getAddress('0x00000000000000000000000000000000000000e1');
const WALLET = getAddress('0x00000000000000000000000000000000000000b0');

type Log = {
  address: Address;
  eventName: string;
  args: Record<string, unknown>;
  blockNumber: bigint;
  logIndex: number;
  blockTimestamp?: bigint;
};

type LogQuery = {
  address: Address | Address[];
  events?: unknown[];
  fromBlock: bigint;
  toBlock: bigint;
};

/** A log as a node sends it when no event is named: its topics and data, for the reader to make sense of. */
function raw({ eventName, args, ...log }: Log) {
  const abi = (log.address === POOL ? moorPoolAbi : moorReserveAbi) as Abi;
  const { inputs } = getAbiItem({ abi, name: eventName }) as AbiEvent;
  const plain = inputs.filter((i) => !i.indexed);
  return {
    ...log,
    topics: encodeEventTopics({ abi, eventName, args }),
    data: encodeAbiParameters(
      plain,
      plain.map((i) => args[i.name!]),
    ),
  };
}

const spent = (blockNumber: bigint, blockTimestamp?: bigint): Log => ({
  address: POOL,
  eventName: 'NullifierSpent',
  args: { nullifier: numberToHex(blockNumber, { size: 32 }) },
  blockNumber,
  logIndex: 0,
  ...(blockTimestamp !== undefined && { blockTimestamp }),
});
const reserveLog = (address: Address, eventName: string, args: Record<string, unknown>): Log => ({
  address,
  eventName,
  args,
  blockNumber: 20n,
  logIndex: 9,
});

type Limits = {
  /** Thrown for a range the node does not serve. */
  refuses?: (query: LogQuery) => Error | undefined;
  headers?: HeaderSource;
  reservesLater?: boolean;
};

/** A node holding `logs`, which notes what it is asked. */
function node(logs: Log[], { refuses, headers, reservesLater = false }: Limits = {}) {
  const asked = {
    logs: [] as unknown[],
    ranges: [] as [bigint, bigint][],
    blocks: [] as bigint[],
    calls: [] as string[],
  };
  const answers: Record<string, unknown> = { nativeReserve: NATIVE_RESERVE, tokens: [USDC] };
  const client = {
    getBlockNumber: () => Promise.resolve(10_000n),
    getLogs: ({ address, events, fromBlock, toBlock }: LogQuery) => {
      asked.logs.push(address);
      asked.ranges.push([fromBlock, toBlock]);
      const refusal = refuses?.({ address, ...(events && { events }), fromBlock, toBlock });
      if (refusal) return Promise.reject(refusal);
      const of = [address].flat().map((a) => getAddress(a));
      return Promise.resolve(
        logs
          .filter((l) => of.includes(l.address) && l.blockNumber >= fromBlock)
          .filter((l) => l.blockNumber <= toBlock)
          .map((l) => ({
            ...(events ? l : raw(l)),
            transactionHash: numberToHex(l.blockNumber, { size: 32 }),
          })),
      );
    },
    getBlock: ({ blockNumber }: { blockNumber: bigint }) => {
      asked.blocks.push(blockNumber);
      return Promise.resolve({ timestamp: 1_000n + blockNumber });
    },
    readContract: ({ functionName }: { functionName: string }) => {
      asked.calls.push(functionName);
      return Promise.resolve(answers[functionName] ?? USDC_RESERVE);
    },
  };
  const source = rpcEventSource(client as unknown as PublicClient, POOL, undefined, headers, {
    reservesLater,
  });
  return { source, asked };
}

const refusal = (code: number, message: string) =>
  new RpcRequestError({ body: {}, url: 'https://node.example', error: { code, message } });

const timesOf = (events: PoolEvent[]) => events.map((e) => [e.blockNumber, e.blockTimestamp]);

describe('the leaf count over RPC', () => {
  it("is the pool's own as of the block asked for", async () => {
    const readContract = vi.fn(() => Promise.resolve(15n));
    const source = rpcEventSource({ readContract } as unknown as PublicClient, POOL);
    expect(await source.leafCount(42n)).toBe(15);
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: POOL, functionName: 'nextLeafIndex', blockNumber: 42n }),
    );
  });
});

describe('events over RPC', () => {
  it('get the time of every block the pool logged in when the node sends zero', async () => {
    const { source, asked } = node([spent(10n, 0n), spent(10n, 0n), spent(20n), spent(30n, 0n)]);
    const events = await source.events(1n, 100n);
    expect(timesOf(events)).toEqual([
      [10n, 1_010n],
      [10n, 1_010n],
      [20n, 1_020n],
      [30n, 1_030n],
    ]);
    expect(asked.blocks).toEqual([10n, 20n, 30n]);
  });

  it('keep the times a node does send, and ask for nothing more', async () => {
    const { source, asked } = node([spent(10n, 77n)]);
    expect(timesOf(await source.events(1n, 100n))).toEqual([[10n, 77n]]);
    expect(asked.blocks).toEqual([]);
  });

  it('read every reserve at once, with the token each one holds', async () => {
    const { source, asked } = node([
      spent(20n),
      reserveLog(USDC_RESERVE, 'Paid', { to: WALLET, amount: 5n }),
      reserveLog(NATIVE_RESERVE, 'Deposited', { from: WALLET, amount: 7n }),
      reserveLog(NATIVE_RESERVE, 'FeeAccrued', { amount: 1n }),
    ]);
    const events = await source.events(1n, 100n);
    expect(events.filter((e) => e.type === 'reserve')).toMatchObject([
      { move: 'paid', token: USDC, account: WALLET, amount: 5n, blockTimestamp: 1_020n },
      { move: 'deposited', token: zeroAddress, account: WALLET, amount: 7n },
      { move: 'fee', token: zeroAddress, amount: 1n },
    ]);
    expect(asked.logs.at(-1)).toEqual([NATIVE_RESERVE, USDC_RESERVE]);
    // A reserve never changes, so it is looked up once.
    await source.events(1n, 100n);
    expect(asked.calls.filter((c) => c === 'reserveOf')).toHaveLength(1);
  });

  it('ask once which tokens the pool has for blocks well behind the head', async () => {
    const { source, asked } = node([spent(20n), spent(120n), spent(220n), spent(9_990n)]);
    const lists = () => asked.calls.filter((c) => c === 'tokens').length;
    await source.events(1n, 100n);
    expect(lists()).toBe(1);
    await source.latestBlock();
    await Promise.all([source.events(1n, 100n), source.events(101n, 200n)]);
    await source.events(201n, 300n);
    expect(lists()).toBe(2);
    // A token added a moment ago can still be missing from what the node says.
    await source.events(301n, 10_000n);
    await source.events(301n, 10_000n);
    expect(lists()).toBe(4);
  });

  it('come with those of the reserves at the same time where the tokens are known', async () => {
    const { source, asked } = node([spent(20n), spent(120n), spent(2_500n)]);
    await source.latestBlock();
    // A long range is no quiet look at the newest blocks: its reserves are looked up along with its logs.
    const first = source.events(1n, 2_000n);
    expect(asked.calls).toContain('tokens');
    await first;
    asked.logs.length = 0;
    const second = source.events(2_001n, 3_000n);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(asked.logs).toHaveLength(2);
    expect(asked.logs).toEqual(expect.arrayContaining([POOL, [NATIVE_RESERVE, USDC_RESERVE]]));
    expect(timesOf(await second)).toEqual([[2_500n, 3_500n]]);
    // So is a short range where they are known already, and the newest blocks are looked at first.
    asked.logs.length = 0;
    await source.events(30n, 40n);
    expect(asked.logs).toHaveLength(2);
    asked.logs.length = 0;
    await source.events(9_990n, 10_000n);
    expect(asked.logs).toEqual([POOL]);
  });

  it('come before those of the reserves where every request counts', async () => {
    const { source, asked } = node([spent(20n), spent(2_500n)], { reservesLater: true });
    await source.latestBlock();
    await source.events(1n, 2_000n);
    asked.logs.length = 0;
    expect(await source.events(3_000n, 5_000n)).toEqual([]);
    expect(asked.logs).toEqual([POOL]);
    expect(timesOf(await source.events(2_001n, 3_000n))).toEqual([[2_500n, 3_500n]]);
  });

  it('read no reserves where the pool logged nothing', async () => {
    const { source, asked } = node([spent(200n)]);
    expect(await source.events(1n, 100n)).toEqual([]);
    expect(asked.calls).toEqual([]);
    expect(asked.logs).toHaveLength(1);
  });

  it('ask for one contract at a time where the node is known to take no more', async () => {
    const asked: unknown[] = [];
    const getLogs = ({ address }: LogQuery) => (asked.push(address), Promise.resolve([]));
    const client = { getLogs } as unknown as PublicClient;
    const source = rpcEventSource(client, POOL, WALLET, undefined, { severalUpTo: 100n });
    await source.events(1n, 100n);
    expect(asked).toEqual([[POOL, WALLET]]);
    asked.length = 0;
    await source.events(1n, 101n);
    expect(asked).toEqual([POOL, WALLET]);
  });

  it('ask for many contracts in as few requests as the node allows', async () => {
    const tokens = Array.from({ length: 9 }, (_, i) =>
      getAddress(numberToHex(i + 1, { size: 20 })),
    );
    const asked: [number, bigint, bigint][] = [];
    const found = [30n, 130n, 250n].map((block) => ({
      ...reserveLog(USDC_RESERVE, 'Paid', { to: WALLET, amount: block }),
      ...{ blockNumber: block, transactionHash: numberToHex(block, { size: 32 }) },
    }));
    const client = {
      getBlock: () => Promise.resolve({ timestamp: 5n }),
      getLogs: ({ address, fromBlock, toBlock }: LogQuery) => {
        if (address === POOL)
          return Promise.resolve([{ ...raw(spent(3n)), transactionHash: '0x' }]);
        asked.push([[address].flat().length, fromBlock, toBlock]);
        return Promise.resolve(
          found.filter((log) => log.blockNumber >= fromBlock && log.blockNumber <= toBlock),
        );
      },
      readContract: ({ functionName, args }: { functionName: string; args?: [Address] }) =>
        Promise.resolve(
          functionName === 'tokens'
            ? tokens
            : functionName === 'reserveOf'
              ? getAddress(numberToHex(BigInt(args![0]) + 100n, { size: 20 }))
              : USDC_RESERVE,
        ),
    };
    const source = rpcEventSource(
      client as unknown as PublicClient,
      ...([POOL, undefined, undefined, { severalUpTo: 100n }] as const),
    );
    const events = await source.events(1n, 250n);
    expect(asked).toEqual([
      [10, 1n, 100n],
      [10, 101n, 200n],
      [10, 201n, 250n],
    ]);
    expect(events.flatMap((e) => (e.type === 'reserve' ? e.amount : []))).toEqual([
      30n,
      130n,
      250n,
    ]);
  });

  it('look up the reserves of many tokens a few at a time', async () => {
    const tokens = Array.from({ length: 40 }, (_, i) =>
      getAddress(numberToHex(i + 1, { size: 20 })),
    );
    const state = { underWay: 0, most: 0, asked: 0 };
    const client = {
      getLogs: () => Promise.resolve([spent(3n, 5n)].map((l) => ({ ...l, transactionHash: '0x' }))),
      readContract: async ({ functionName }: { functionName: string }) => {
        if (functionName !== 'reserveOf')
          return functionName === 'tokens' ? tokens : NATIVE_RESERVE;
        state.asked++;
        state.most = Math.max(state.most, ++state.underWay);
        await new Promise((answer) => setTimeout(answer, 1));
        state.underWay--;
        return USDC_RESERVE;
      },
    };
    await rpcEventSource(client as unknown as PublicClient, POOL).events(1n, 5n);
    expect(state).toEqual({ underWay: 0, most: 10, asked: 40 });
  });

  it('come from one contract at a time, over the whole range, where the node takes only that', async () => {
    const { source, asked } = node(
      [
        spent(20n, 5n),
        spent(900_000n, 5n),
        { ...reserveLog(USDC_RESERVE, 'Paid', { to: WALLET, amount: 5n }), blockTimestamp: 5n },
        {
          ...reserveLog(NATIVE_RESERVE, 'Deposited', { from: WALLET, amount: 7n }),
          blockTimestamp: 5n,
        },
      ],
      {
        refuses: ({ address, events, fromBlock, toBlock }) =>
          toBlock - fromBlock >= 100_000n && (events || Array.isArray(address))
            ? refusal(-32602, 'narrow the block range, or send one value per position')
            : undefined,
      },
    );
    const events = await source.events(1n, 1_000_000n);
    expect(events.map((e) => [e.type, e.blockNumber])).toEqual([
      ['nullifier', 20n],
      ['nullifier', 900_000n],
      ['reserve', 20n],
      ['reserve', 20n],
    ]);
    expect(events.filter((e) => e.type === 'reserve')).toMatchObject([
      { move: 'deposited', token: zeroAddress, account: WALLET, amount: 7n },
      { move: 'paid', token: USDC, account: WALLET, amount: 5n },
    ]);
    // Refused once; after that it is known not to ask for several at such a range.
    expect(asked.logs).toEqual([POOL, POOL, NATIVE_RESERVE, USDC_RESERVE]);
    expect(new Set(asked.ranges.map(String))).toEqual(new Set(['1,1000000']));
    asked.logs.length = 0;
    await source.events(1n, 50_000n);
    expect(asked.logs).toEqual([POOL, [NATIVE_RESERVE, USDC_RESERVE]]);
  });

  it('come from halves of a range the node finds too long for one contract too', async () => {
    const logs = [spent(1n, 5n), spent(5_000n, 5n), spent(5_001n, 5n), spent(9_999n, 5n)];
    const { source, asked } = node(logs, {
      refuses: ({ fromBlock, toBlock }) =>
        toBlock - fromBlock > 6_000n ? refusal(-32602, 'block range too large') : undefined,
    });
    const events = await source.events(1n, 10_000n);
    expect(events.map((e) => e.blockNumber)).toEqual([1n, 5_000n, 5_001n, 9_999n]);
    const ofPool = asked.ranges.filter((_, i) => asked.logs[i] === POOL);
    expect(ofPool).toEqual([
      [1n, 10_000n],
      [1n, 10_000n],
      [1n, 5_000n],
      [5_001n, 10_000n],
    ]);
  });

  it('come from halves of a range whose answer is too large to take in', async () => {
    const logs = [spent(1n, 5n), spent(9_999n, 5n)];
    const { source, asked } = node(logs, {
      refuses: ({ fromBlock, toBlock }) =>
        toBlock - fromBlock > 6_000n
          ? new ResponseBodyTooLargeError({ maxSize: 10, size: 11 })
          : undefined,
    });
    const events = await source.events(1n, 10_000n);
    expect(events.map((e) => e.blockNumber)).toEqual([1n, 9_999n]);
    // Megabytes came in for nothing once, and not again for one contract of it at a time.
    expect(asked.ranges.slice(0, 3)).toEqual([
      [1n, 10_000n],
      [1n, 5_000n],
      [5_001n, 10_000n],
    ]);
  });

  it('come from pieces as short as it takes where so much was logged in few blocks', async () => {
    const logs = [spent(1n, 5n), spent(7n, 5n), spent(1_000n, 5n)];
    for (const error of [
      new ResponseBodyTooLargeError({ maxSize: 10, size: 11 }),
      refusal(-32602, ANSWER_TOO_LARGE),
    ]) {
      const { source } = node(logs, {
        refuses: ({ fromBlock, toBlock }) => (toBlock - fromBlock > 3n ? error : undefined),
      });
      const events = await source.events(1n, 1_000n);
      expect(events.map((e) => e.blockNumber)).toEqual([1n, 7n, 1_000n]);
    }
  });

  it('are given up where a single block is too much', async () => {
    const error = refusal(-32602, ANSWER_TOO_LARGE);
    const { source, asked } = node([], { refuses: () => error });
    await expect(source.events(1n, 8n)).rejects.toBe(error);
    expect(asked.ranges.length).toBeLessThan(20);
  });

  it('are not asked for again in halves when the node is down, busy or refuses a short range', async () => {
    const url = 'https://node.example';
    for (const [error, last] of [
      [new HttpRequestError({ url }), 10_000n],
      [new HttpRequestError({ url, status: 429 }), 10_000n],
      [refusal(429, 'slow down'), 10_000n],
      [refusal(-32005, 'Rate limit exceeded'), 10_000n],
      [refusal(-32000, 'header not found'), 900n],
    ] as const) {
      const { source, asked } = node([], { refuses: () => error });
      await expect(source.events(1n, last)).rejects.toBe(error);
      expect(asked.logs.filter((of) => of === POOL)).toHaveLength(1);
      expect(new Set(asked.ranges.map(String)).size).toBe(1);
    }
  });

  describe('with another node for block times', () => {
    const many = Array.from({ length: 30 }, (_, i) => spent(BigInt(i + 1), 0n));
    const timesNode = (getBlock: (args: { blockNumber: bigint }) => Promise<unknown>) => {
      const asked = vi.fn(getBlock);
      const client = { getBlock: asked } as unknown as PublicClient;
      return { asked, headers: { client, atOnce: 100 } };
    };

    it('read many times there and a few from the node that sent the logs', async () => {
      const times = timesNode(({ blockNumber }) =>
        Promise.resolve({ timestamp: 7_000n + blockNumber }),
      );
      const { source, asked } = node(many, { headers: times.headers });
      expect(timesOf(await source.events(1n, 5n))[0]).toEqual([1n, 1_001n]);
      expect(times.asked).not.toHaveBeenCalled();
      asked.blocks.length = 0;
      expect(timesOf(await source.events(1n, 30n))[29]).toEqual([30n, 7_030n]);
      expect(times.asked).toHaveBeenCalledTimes(30);
      expect(asked.blocks).toEqual([]);
    });

    it('read what it does not have from the node that sent the logs', async () => {
      const times = timesNode(({ blockNumber }) =>
        blockNumber > 28n
          ? Promise.reject(new Error('no such block'))
          : Promise.resolve({ timestamp: 7_000n + blockNumber }),
      );
      const { source, asked } = node(many, { headers: times.headers });
      const read = timesOf(await source.events(1n, 30n));
      expect(read[27]).toEqual([28n, 7_028n]);
      expect(read[29]).toEqual([30n, 1_030n]);
      expect(asked.blocks).toEqual([29n, 30n]);
    });
  });
});
