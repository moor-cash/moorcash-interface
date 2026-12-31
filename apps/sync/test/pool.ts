import { moorPoolAbi, moorRelayFeesAbi } from '@moor/contracts';
import {
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  numberToHex,
  parseEventLogs,
} from 'viem';
import type { AbiEvent, Address, Hex } from 'viem';

import type { PoolEvent } from '@moor/shielded';
import { GroupBuilder } from '@moor/shielded/pool-list';
import type { Chain } from '../src/platform';

// As they are written by people, in both cases of letters.
export const POOL = getAddress(`0x${'00aa'.repeat(10)}`);
export const FORWARDER = getAddress(`0x${'0bb0'.repeat(10)}`);
const STRANGER: Address = `0x${'cc'.repeat(20)}`;

export const CHAIN: Chain = {
  id: 31_337,
  edition: 1,
  pool: POOL,
  forwarder: FORWARDER,
  firstBlock: 100,
  readers: [{ url: 'https://node.test', mostBlocks: 10_000 }],
  checkers: [{ url: 'https://second.test' }],
  settledAfter: 50,
};

export interface Log {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  logIndex: string;
  transactionHash: string;
}

const event = (name: string) =>
  [...moorPoolAbi, ...moorRelayFeesAbi].find(
    (e) => e.type === 'event' && e.name === name,
  ) as AbiEvent;

function logOf(address: string, name: string, args: Record<string, unknown>) {
  const abi = event(name);
  const plain = abi.inputs.filter((input) => !input.indexed);
  return {
    address: address.toLowerCase(),
    topics: encodeEventTopics({ abi: [abi], eventName: name, args }).map(String),
    data: encodeAbiParameters(
      plain,
      plain.map(({ name: field }) => args[field!]),
    ),
  };
}

/** A pool's logs as a node tells them, made with the contracts' own ABI. */
export class Pool {
  readonly logs: Log[] = [];
  readonly byHash = new Map<string, Log[]>();
  block = 100;
  leaves = 0;
  #seed = 5;

  #noise(bytes: number): Hex {
    let out = '';
    for (let i = 0; i < bytes; i++) {
      this.#seed = (this.#seed * 48_271) % 2_147_483_647;
      out += ((this.#seed >> 8) & 255).toString(16).padStart(2, '0');
    }
    return `0x${out}`;
  }

  #put(logs: ReturnType<typeof logOf>[], sameBlock = false) {
    if (!sameBlock) this.block += 3;
    const blockNumber = numberToHex(this.block);
    const last = this.logs.at(-1);
    const before = last?.blockNumber === blockNumber ? Number(last.logIndex) + 1 : 0;
    const transactionHash = this.#noise(32);
    const told = logs.map((log, i) => ({
      ...{ ...log, blockNumber, transactionHash, logIndex: numberToHex(before + i) },
    }));
    this.logs.push(...told);
    this.byHash.set(transactionHash, told);
  }

  transaction({ surplus = false, sameBlock = false, ciphertext = 348, paysOut = false } = {}) {
    const number = () => BigInt(this.#noise(31));
    const output = (name: string, more = {}) =>
      logOf(POOL, name, {
        ...{ leafIndex: BigInt(this.leaves++), commitment: number() },
        ...{ ciphertext: this.#noise(ciphertext), ...more },
      });
    const swap = {
      ...{ tokenIn: STRANGER, tokenOut: POOL, amountIn: 2n, amountOut: 2n },
      ...{ minOut: 1n, swapFee: 0n },
    };
    this.#put(
      [
        ...[1, 2, 3].map(() => logOf(POOL, 'NullifierSpent', { nullifier: number() })),
        ...(surplus ? [logOf(POOL, 'SwapExecuted', swap)] : []),
        ...[1, 2, 3, 4, 5].map(() => output('NoteCommitted')),
        ...(surplus ? [output('SurplusNoteCommitted', { value: 1n, assetId: 3n })] : []),
        ...(paysOut ? [this.#payment('Released')] : []),
      ],
      sameBlock,
    );
  }

  #payment(name: 'Released' | 'Claimed') {
    const [account, recipient] = [this.#noise(20), STRANGER];
    const rest = { recipient, caller: STRANGER, token: STRANGER, paid: 1n, sent: 1n };
    return logOf(FORWARDER, name, { ...rest, account });
  }

  payOut(name: 'Released' | 'Claimed' = 'Claimed') {
    this.#put([this.#payment(name)]);
  }

  transactions(count: number) {
    for (let i = 0; i < count; i++) this.transaction({ surplus: i % 7 === 0 });
  }

  /** The events the app's own reader makes of the logs, or of those of some transactions. */
  events(told: readonly Log[] = this.logs): PoolEvent[] {
    const logs = parseEventLogs({
      abi: [...moorPoolAbi, ...moorRelayFeesAbi],
      logs: told.map((log) => ({
        ...log,
        blockNumber: BigInt(log.blockNumber),
        logIndex: Number(log.logIndex),
      })) as never,
    });
    return logs.flatMap((log): PoolEvent[] => {
      const { blockNumber, logIndex, args } = log as unknown as {
        blockNumber: bigint;
        logIndex: number;
        args: Record<string, unknown>;
      };
      const at = { blockNumber, logIndex };
      const eventName = log.eventName as string;
      if (eventName === 'NullifierSpent')
        return [{ ...at, type: 'nullifier', nullifier: args.nullifier as bigint }];
      if (eventName === 'Released' || eventName === 'Claimed')
        return [
          { ...at, type: 'settled', account: (args.account as string).toLowerCase() as Address },
        ];
      if (!('ciphertext' in args)) return [];
      const output = {
        ...{ ...at, leafIndex: Number(args.leafIndex), commitment: args.commitment as bigint },
        ciphertext: Uint8Array.from(Buffer.from((args.ciphertext as string).slice(2), 'hex')),
      };
      if (eventName === 'NoteCommitted') return [{ ...output, type: 'commitment' }];
      const { value, assetId } = args as { value: bigint; assetId: bigint };
      return [{ ...output, type: 'surplus', value, assetId }];
    });
  }

  #listed: { logs: number; groups: Uint8Array[]; open: Uint8Array } | undefined;

  /** The groups the app's own builder makes, and the one left open. */
  list() {
    if (this.#listed?.logs === this.logs.length) return this.#listed;
    const builder = new GroupBuilder();
    const groups = builder.add(this.events());
    return (this.#listed = { logs: this.logs.length, groups, open: builder.open });
  }
}

type Answer = (method: string, params: unknown[], logs: Log[]) => unknown;

/** Nodes that know the pool, and a relayer that says what it is told to. */
export class Network {
  readonly asked: string[] = [];
  /** How much was asked of a node in one request. */
  readonly requests: { of: string; calls: number }[] = [];
  latest = 0;
  /** When the latest block was made, in seconds: just now, unless told otherwise. */
  time = 2 ** 40;
  /** What a node says in place of the truth. */
  main: Answer | undefined;
  second: Answer | undefined;
  /** The one for old blocks. */
  old: Answer | undefined;
  /** The ones for when the first two fail. */
  spare: Answer | undefined;
  third: Answer | undefined;
  relayer: ((groups: number) => Response | Promise<Response>) | undefined;

  constructor(readonly pool: Pool) {}

  #truth(method: string, params: unknown[]): unknown {
    if (method === 'eth_getBlockByNumber')
      return { number: numberToHex(this.latest), timestamp: numberToHex(this.time) };
    if (method === 'eth_getTransactionReceipt') {
      const logs = this.pool.byHash.get(params[0] as string) ?? [];
      if (logs.length === 0) return null;
      // Checksummed here and not in the logs, as nodes differ; and one of another contract.
      const elsewhere = { ...logs[0]!, address: STRANGER, logIndex: '0x63' };
      return {
        transactionHash: params[0],
        blockNumber: logs[0]!.blockNumber,
        logs: [...logs, elsewhere],
      };
    }
    const [{ address, fromBlock, toBlock }] = params as [Record<string, string>];
    return this.pool.logs.filter(
      (log) =>
        log.address === address!.toLowerCase() &&
        BigInt(log.blockNumber) >= BigInt(fromBlock!) &&
        BigInt(log.blockNumber) <= BigInt(toBlock!),
    );
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(input as string);
    if (url.host === 'relayer.test') {
      this.asked.push(`relayer ${url.pathname}${url.search}`);
      return (
        (await this.relayer?.(Number(url.searchParams.get('groups')))) ??
        new Response('{}', { status: 404 })
      );
    }
    type Call = { id: number; method: string; params: unknown[] };
    const body = JSON.parse(init!.body as string) as Call | Call[];
    const of = url.host.split('.')[0]!;
    this.requests.push({ of, calls: Array.isArray(body) ? body.length : 1 });
    const { main: node, second, old, spare, third } = this;
    const lie = { node, second, old, spare, third }[of];
    const answer = ({ id, method, params }: Call) => {
      this.asked.push(`${of} ${method}`);
      const truth = this.#truth(method, params);
      return { jsonrpc: '2.0', id, result: lie ? lie(method, params, truth as Log[]) : truth };
    };
    // Batches come back in whatever order suits the node.
    return Response.json(Array.isArray(body) ? body.map(answer).reverse() : answer(body));
  };
}
