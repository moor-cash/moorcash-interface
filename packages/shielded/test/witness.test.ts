import { moorPoolAbi, moorReserveAbi } from '@moor/contracts';
import {
  TransactionReceiptNotFoundError,
  encodeAbiParameters,
  encodeEventTopics,
  getAbiItem,
  getAddress,
  numberToHex,
  parseEventLogs,
} from 'viem';
import type { Abi, AbiEvent, Address, Hex, Log, PublicClient } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NodesDisagreeError, receiptWitness, rpcEventSource, witnessedSource } from '../src/index';
import type { PoolEvent, PoolEventSource, Witness } from '../src/index';
import { POOL, USDC } from './fake-chain';

const hashOf = (n: number) => numberToHex(n, { size: 32 });

/** The events of one payment: what its transaction logged, as any honest node tells it. */
const payment = (n: number): PoolEvent[] => {
  const at = { blockNumber: BigInt(n), transactionHash: hashOf(n) };
  return [
    { type: 'nullifier', ...at, logIndex: 0, nullifier: BigInt(n) * 100n },
    {
      type: 'commitment',
      ...at,
      logIndex: 1,
      leafIndex: n,
      commitment: BigInt(n) * 1_000n,
      ciphertext: new Uint8Array([n, 2, 3]),
    },
  ];
};
const history = (count: number) => Array.from({ length: count }, (_, i) => payment(i + 1)).flat();

/** What an event becomes at a node that gets the second payment wrong. */
const altered = {
  ciphertext: (e: PoolEvent): PoolEvent =>
    e.type === 'commitment' ? { ...e, ciphertext: new Uint8Array([9, 9, 9]) } : e,
  nullifier: (e: PoolEvent): PoolEvent => (e.type === 'nullifier' ? { ...e, nullifier: 5n } : e),
};
const wrong = (change: keyof typeof altered = 'ciphertext') =>
  history(3).map((e) => (e.blockNumber === 2n ? altered[change](e) : e));

const knowing = (events: PoolEvent[]) =>
  vi.fn<Witness>((asked) => {
    const told = new Map<Hex, PoolEvent[]>();
    for (const e of events) {
      if (!asked.includes(e.transactionHash!)) continue;
      told.set(e.transactionHash!, [...(told.get(e.transactionHash!) ?? []), e]);
    }
    return Promise.resolve(told);
  });
const silent = () => vi.fn<Witness>(() => Promise.reject(new Error('no answer')));

/** A node whose answers to one request after another are `readings`, the last one for good. */
function reading(...readings: PoolEvent[][]) {
  const events = vi.fn(() =>
    Promise.resolve(readings.length > 1 ? readings.shift()! : readings[0]!),
  );
  const source: Required<PoolEventSource> = {
    latestBlock: () => Promise.resolve(1_000n),
    events,
    isKnownRoot: () => Promise.resolve(true),
    leafCount: () => Promise.resolve(0),
    pageSize: 100n,
  };
  return { source, events };
}

describe('a source that another node confirms', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const over = async <T>(run: Promise<T>) => {
    run.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(10_000);
    return run;
  };

  it('hands on what the other node tells too, whatever the order and the times', async () => {
    const theirs = history(3)
      .map((e) => ({ ...e, blockTimestamp: 7n }))
      .reverse();
    const source = witnessedSource(reading(history(3)).source, () => [knowing(theirs)]);
    expect(await source.events(1n, 9n)).toEqual(history(3));
  });

  it.each(['ciphertext', 'nullifier'] as const)('refuses a %s it tells otherwise', async (what) => {
    const onDispute = vi.fn();
    const { source, events } = reading(wrong(what));
    const checked = witnessedSource(source, () => [knowing(history(3)), silent()], { onDispute });
    await expect(over(checked.events(1n, 9n))).rejects.toThrow(NodesDisagreeError);
    expect(events).toHaveBeenCalledTimes(3);
    expect(onDispute).toHaveBeenCalled();
  });

  it('refuses a payment told in part', async () => {
    const { source } = reading(history(3).slice(1));
    const checked = witnessedSource(source, () => [knowing(history(3))]);
    await expect(over(checked.events(1n, 9n))).rejects.toThrow(NodesDisagreeError);
  });

  it('reads again, and hands on what both tell then', async () => {
    const { source } = reading(wrong(), history(3));
    const checked = witnessedSource(source, () => [knowing(history(3))]);
    expect(await over(checked.events(1n, 9n))).toEqual(history(3));
  });

  it('asks a third node where two differ, and goes with the two that agree', async () => {
    const third = knowing(history(3));
    const { source, events } = reading(history(3));
    const checked = witnessedSource(source, () => [knowing(wrong()), third]);
    expect(await over(checked.events(1n, 9n))).toEqual(history(3));
    expect(third).toHaveBeenCalledTimes(1);
    expect(events).toHaveBeenCalledTimes(1);
  });

  it('asks the next node when one is silent, and does not wait for the silent one again', async () => {
    const down = silent();
    const next = knowing(history(3));
    const nodes = [down, next];
    const checked = witnessedSource(reading(history(3)).source, () => nodes);
    await checked.events(1n, 9n);
    await checked.events(10n, 19n);
    expect(down).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    await checked.events(20n, 29n);
    expect(down).toHaveBeenCalledTimes(2);
  });

  describe('while no other node answers', () => {
    /** Reads three payments with every other node down, which then come back with `told`. */
    const after = async (told: Witness) => {
      let node: Witness = silent();
      const checked = witnessedSource(reading(history(3)).source, () => [node]);
      expect(await over(checked.events(1n, 9n))).toEqual(history(3));
      node = told;
      return checked;
    };

    it('lets the events pass, and has them confirmed by the next scan', async () => {
      const back = knowing(history(3));
      const checked = await after(back);
      expect(await checked.latestBlock()).toBe(1_000n);
      expect(back).toHaveBeenCalledWith([hashOf(1), hashOf(2), hashOf(3)]);
      await checked.latestBlock();
      expect(back).toHaveBeenCalledTimes(1);
    });

    it('says so when they turn out to be told otherwise', async () => {
      const checked = await after(knowing(wrong()));
      const found = await checked.latestBlock().catch((e: unknown) => e);
      expect(found).toBeInstanceOf(NodesDisagreeError);
      expect((found as NodesDisagreeError).taken).toBe(true);
    });

    it('keeps them in mind for as long as it stays that way', async () => {
      const stillDown = silent();
      const checked = await after(stillDown);
      expect(await checked.latestBlock()).toBe(1_000n);
      await vi.advanceTimersByTimeAsync(60_000);
      await checked.latestBlock();
      expect(stillDown).toHaveBeenCalledTimes(2);
    });
  });

  it('asks a few times for a payment the other node does not have yet, then leaves it', async () => {
    const behind = knowing(history(2));
    const checked = witnessedSource(reading(history(3)).source, () => [behind]);
    expect(await checked.events(1n, 9n)).toEqual(history(3));
    for (let scan = 0; scan < 5; scan++) await checked.latestBlock();
    expect(behind.mock.calls.slice(1)).toEqual([[[hashOf(3)]], [[hashOf(3)]]]);
  });

  it('asks about every transaction, some at a time, and about none where there are none', async () => {
    const other = knowing(history(120));
    await witnessedSource(reading(history(120)).source, () => [other]).events(1n, 200n);
    expect(other.mock.calls.map(([asked]) => asked.length)).toEqual([50, 50, 20]);
    expect(new Set(other.mock.calls.flatMap(([asked]) => asked)).size).toBe(120);
    other.mockClear();
    await witnessedSource(reading([]).source, () => [other]).events(1n, 200n);
    expect(other).not.toHaveBeenCalled();
  });

  it('goes by the node alone where there is no other', async () => {
    const checked = witnessedSource(reading(history(3)).source, () => []);
    expect(await checked.events(1n, 9n)).toEqual(history(3));
    expect(await checked.latestBlock()).toBe(1_000n);
  });
});

describe('a node asked for receipts', () => {
  const RESERVES = {
    native: getAddress('0x00000000000000000000000000000000000000e0'),
    usdc: getAddress('0x00000000000000000000000000000000000000e1'),
  };
  const WALLET = getAddress('0x00000000000000000000000000000000000000b0');

  const log = (address: Address, eventName: string, args: Record<string, unknown>, at: number) => {
    const abi = (address === POOL ? moorPoolAbi : moorReserveAbi) as Abi;
    const plain = (getAbiItem({ abi, name: eventName }) as AbiEvent).inputs.filter(
      (i) => !i.indexed,
    );
    return {
      address,
      topics: encodeEventTopics({ abi, eventName, args }),
      data: encodeAbiParameters(
        plain,
        plain.map((i) => args[i.name!]),
      ),
      blockNumber: 20n,
      logIndex: at,
      transactionHash: hashOf(1),
      blockTimestamp: 1n,
    };
  };
  const logs = [
    log(POOL, 'NullifierSpent', { nullifier: hashOf(77) }, 0),
    log(
      POOL,
      'NoteCommitted',
      { commitment: hashOf(8), leafIndex: 4n, ciphertext: '0x0102' as Hex },
      1,
    ),
    log(RESERVES.usdc, 'Deposited', { from: WALLET, amount: 5n }, 2),
    // Not the pool's: a token logs its transfer in the same transaction.
    { ...log(POOL, 'NullifierSpent', { nullifier: hashOf(78) }, 3), address: USDC },
  ];

  const node = () => {
    const readContract = vi.fn(({ functionName }: { functionName: string }) =>
      Promise.resolve(
        { nativeReserve: RESERVES.native, tokens: [USDC] }[functionName] ?? RESERVES.usdc,
      ),
    );
    return {
      readContract,
      getTransactionReceipt: ({ hash }: { hash: Hex }) =>
        hash === hashOf(1)
          ? Promise.resolve({ logs })
          : Promise.reject(new TransactionReceiptNotFoundError({ hash })),
      getLogs: ({ address, events }: { address: Address | Address[]; events: AbiEvent[] }) => {
        const own = logs.filter((l) => [address].flat().includes(l.address));
        return Promise.resolve(parseEventLogs({ abi: events, logs: own as Log[], strict: true }));
      },
    };
  };
  const asClient = (of: object) => of as unknown as PublicClient;

  it('tells what a node asked for logs would', async () => {
    const { getLogs, readContract, getTransactionReceipt } = node();
    const events = await rpcEventSource(asClient({ getLogs, readContract }), POOL).events(1n, 30n);
    const witness = receiptWitness(asClient({ readContract, getTransactionReceipt }), POOL);
    expect(events.map((e) => e.type)).toEqual(['nullifier', 'commitment', 'reserve']);
    const told = (await witness([hashOf(1)])).get(hashOf(1));
    expect(told?.map((e) => ({ ...e, blockTimestamp: 1n }))).toEqual(events);
  });

  it('looks each reserve up once', async () => {
    const { readContract, getTransactionReceipt } = node();
    const witness = receiptWitness(asClient({ readContract, getTransactionReceipt }), POOL);
    await witness([hashOf(1)]);
    await witness([hashOf(1)]);
    const looked = readContract.mock.calls.filter(([c]) => c.functionName === 'reserveOf');
    expect(looked).toHaveLength(1);
  });

  it('leaves out a transaction it does not have', async () => {
    const { readContract, getTransactionReceipt } = node();
    const witness = receiptWitness(asClient({ readContract, getTransactionReceipt }), POOL);
    expect([...(await witness([hashOf(1), hashOf(2)])).keys()]).toEqual([hashOf(1)]);
  });
});
