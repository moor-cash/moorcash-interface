import { getAddress, numberToHex, zeroAddress } from 'viem';
import type { Address, PublicClient } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import { rpcEventSource } from '../src/index';
import type { PoolEvent } from '../src/index';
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

type LogQuery = { address: Address | Address[]; fromBlock: bigint; toBlock: bigint };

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

/** A node holding `logs`, which notes what it is asked. */
function node(logs: Log[]) {
  const asked = { logs: [] as unknown[], blocks: [] as bigint[], calls: [] as string[] };
  const answers: Record<string, unknown> = { nativeReserve: NATIVE_RESERVE, tokens: [USDC] };
  const client = {
    getLogs: ({ address, fromBlock, toBlock }: LogQuery) => {
      asked.logs.push(address);
      const of = [address].flat().map((a) => getAddress(a));
      return Promise.resolve(
        logs
          .filter((l) => of.includes(l.address) && l.blockNumber >= fromBlock)
          .filter((l) => l.blockNumber <= toBlock)
          .map((l) => ({ ...l, transactionHash: numberToHex(l.blockNumber, { size: 32 }) })),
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
  return { source: rpcEventSource(client as unknown as PublicClient, POOL), asked };
}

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

  it('read no reserves where the pool logged nothing', async () => {
    const { source, asked } = node([spent(200n)]);
    expect(await source.events(1n, 100n)).toEqual([]);
    expect(asked.calls).toEqual([]);
    expect(asked.logs).toHaveLength(1);
  });
});
