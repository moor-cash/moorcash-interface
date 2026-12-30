import { moorRelayFeesAbi, moorPoolAbi, moorReserveAbi } from '@moor/contracts';
import {
  BaseError,
  HttpRequestError,
  ResponseBodyTooLargeError,
  RpcRequestError,
  getAbiItem,
  getAddress,
  hexToBytes,
  parseEventLogs,
  zeroAddress,
} from 'viem';
import type { AbiEvent, Address, Hex, ParseEventLogsReturnType, PublicClient } from 'viem';

import { evmChain } from './chain';
import { inTurns } from './pace';
import type { FullSource, PoolEvent } from './scanner';
import type { PoolContext } from './tx';

const nullifierSpent = getAbiItem({ abi: moorPoolAbi, name: 'NullifierSpent' });
const noteCommitted = getAbiItem({ abi: moorPoolAbi, name: 'NoteCommitted' });
const swapExecuted = getAbiItem({ abi: moorPoolAbi, name: 'SwapExecuted' });
const surplusNoteCommitted = getAbiItem({ abi: moorPoolAbi, name: 'SurplusNoteCommitted' });
const released = getAbiItem({ abi: moorRelayFeesAbi, name: 'Released' });
const claimed = getAbiItem({ abi: moorRelayFeesAbi, name: 'Claimed' });
const deposited = getAbiItem({ abi: moorReserveAbi, name: 'Deposited' });
const paid = getAbiItem({ abi: moorReserveAbi, name: 'Paid' });
const feeAccrued = getAbiItem({ abi: moorReserveAbi, name: 'FeeAccrued' });

/** What the pool itself logs, that with the forwarder's payouts, and what its reserves log. */
const OWN_LOGS = [nullifierSpent, swapExecuted, noteCommitted, surplusNoteCommitted] as const;
export const POOL_LOGS = [...OWN_LOGS, released, claimed] as const;
export const RESERVE_LOGS = [deposited, paid, feeAccrued] as const;

/** Told apart by `eventName`; the topics are spent by then, and their types differ from one list of events to another. */
type LogOf<E extends readonly AbiEvent[]> = ParseEventLogsReturnType<
  E,
  undefined,
  true
>[number] extends infer L
  ? L extends unknown
    ? Omit<L, 'topics'>
    : never
  : never;

/**
 * Requests for logs, and small ones such as a block header, under way at the same time. A browser opens six connections
 * to a node without HTTP/2, and long answers must not take all of them.
 */
const LOGS_AT_ONCE = 4;
const READS_AT_ONCE = 10;

/** So long after a block every node behind one address knows it, and the tokens that were in the pool by then. */
const KNOWN_AFTER = 1_000n;

/** From this many blocks on, the logs of the reserves are asked for along with the pool's own. */
const LONG_RANGE = 999n;

/** A range this short is not cut any further: the node refuses it for another reason. */
const SHORT_RANGE = 1_000n;

/** What a `fetch` that holds only so much says in the node's place, as the message of a JSON-RPC error. */
export const ANSWER_TOO_LARGE = 'the answer is too large, ask for fewer blocks';

/** Whether an answer was too much to take in, which even a few blocks can be. */
function isTooLarge(error: unknown): boolean {
  if (!(error instanceof BaseError)) return false;
  const answer = error.walk(
    (e) =>
      e instanceof ResponseBodyTooLargeError ||
      (e instanceof RpcRequestError && e.details === ANSWER_TOO_LARGE),
  );
  return answer !== null;
}

/** Whether the node turned a request down for its size, too many blocks or logs, and not for coming too often. */
function isTooMuch(error: unknown): boolean {
  if (!(error instanceof BaseError)) return false;
  const http = error.walk((e) => e instanceof HttpRequestError) as HttpRequestError | null;
  if (http?.status !== undefined && http.status !== 200) {
    return http.status === 400 || http.status === 413;
  }
  const answer = error.walk((e) => e instanceof RpcRequestError) as RpcRequestError | null;
  if (answer === null || answer.code === 429) return false;
  return !/rate limit|too many requests/i.test(answer.details);
}

/** Whether fewer blocks at a time, or fewer contracts, may get what was refused for `length` blocks. */
const canBeCut = (length: bigint, error: unknown) =>
  isTooLarge(error) ? length > 0n : length >= SHORT_RANGE && isTooMuch(error);

/** Reads a range of blocks, in halves where the node refuses the whole of it. */
async function inHalves<T>(
  read: (fromBlock: bigint, toBlock: bigint) => Promise<T[]>,
  fromBlock: bigint,
  toBlock: bigint,
): Promise<T[]> {
  try {
    return await read(fromBlock, toBlock);
  } catch (error) {
    if (!canBeCut(toBlock - fromBlock, error)) throw error;
    const middle = (fromBlock + toBlock) / 2n;
    const first = await inHalves(read, fromBlock, middle);
    return [...first, ...(await inHalves(read, middle + 1n, toBlock))];
  }
}

/** Makes the pool's events out of its logs, whichever node they came from. */
export function poolReader(
  client: PublicClient,
  pool: Address,
  inTurn: ReturnType<typeof inTurns> = inTurns(READS_AT_ONCE),
) {
  const readPool = { address: pool, abi: moorPoolAbi } as const;
  /** Token by reserve. A reserve never changes, so only tokens not seen yet are looked up. */
  const reserves = new Map<Address, Address>();
  const readReserves = async () => {
    const [tokens, native] = await Promise.all([
      client.readContract({ ...readPool, functionName: 'tokens' }),
      reserves.size === 0 && client.readContract({ ...readPool, functionName: 'nativeReserve' }),
    ]);
    if (native) reserves.set(getAddress(native), zeroAddress);
    const known = new Set(reserves.values());
    await Promise.all(
      tokens
        .map((token) => getAddress(token))
        .filter((token) => !known.has(token))
        .map(async (token) => {
          const reserve = await inTurn(() =>
            client.readContract({ ...readPool, functionName: 'reserveOf', args: [token] }),
          );
          if (reserve !== zeroAddress) reserves.set(getAddress(reserve), token);
        }),
    );
    return [...reserves.keys()];
  };

  return {
    reserves: readReserves,

    poolEvents: (logs: readonly LogOf<typeof POOL_LOGS>[]) =>
      logs.map((log): PoolEvent => {
        const position = positionOf(log);
        if (log.eventName === 'Released' || log.eventName === 'Claimed') {
          return { type: 'settled', ...position, account: log.args.account };
        }
        if (log.eventName === 'NullifierSpent') {
          return { type: 'nullifier', ...position, nullifier: log.args.nullifier };
        }
        if (log.eventName === 'SwapExecuted') {
          const { tokenIn, tokenOut, amountIn, amountOut, minOut, swapFee } = log.args;
          return {
            type: 'swap',
            ...position,
            tokenIn,
            tokenOut,
            amountIn,
            amountOut,
            minOut,
            swapFee,
          };
        }
        if (log.eventName === 'SurplusNoteCommitted') {
          return {
            type: 'surplus',
            ...position,
            leafIndex: Number(log.args.leafIndex),
            commitment: log.args.commitment,
            value: log.args.value,
            assetId: log.args.assetId,
            ciphertext: hexToBytes(log.args.ciphertext),
          };
        }
        return {
          type: 'commitment',
          ...position,
          leafIndex: Number(log.args.leafIndex),
          commitment: log.args.commitment,
          ciphertext: hexToBytes(log.args.ciphertext),
        };
      }),

    /** Of reserves that `reserves` has named. */
    reserveEvents: (logs: readonly LogOf<typeof RESERVE_LOGS>[]) =>
      logs.map((log): PoolEvent => {
        const event = {
          type: 'reserve' as const,
          ...positionOf(log),
          token: reserves.get(getAddress(log.address))!,
          amount: log.args.amount,
        };
        if (log.eventName === 'Deposited') {
          return { ...event, move: 'deposited', account: log.args.from };
        }
        if (log.eventName === 'Paid') return { ...event, move: 'paid', account: log.args.to };
        return { ...event, move: 'fee' };
      }),
  };
}

/** Where the times of many blocks are read, for a node that leaves them out of its logs. */
/** What is known of a node beforehand. The source finds the rest out by being refused. */
export interface NodeLimits {
  /** Requests for logs under way: more than a few suits a node that is known to take them. */
  logsAtOnce?: number;
  /** The most blocks in a request for the logs of more than one contract. */
  severalUpTo?: bigint;
  /**
   * The node has a budget of requests for each visitor. Those for the reserves' logs then wait until the pool is known
   * to have logged something: most pages of a quiet pool have nothing.
   */
  reservesLater?: boolean;
}

export interface HeaderSource {
  client: PublicClient;
  /** Headers under way at the same time. A client that batches its requests can take many. */
  atOnce: number;
}

/**
 * The pool's events over plain JSON-RPC (eth_blockNumber, eth_getLogs, eth_call for the root and the leaf count), with
 * the payouts of the chain's FeeForwarder in the same request where the node takes that. Where the pool logged
 * anything, a second request reads all of its reserves over the same blocks. Every request has the same shape whoever
 * is scanning: the contracts and a block range, never a key or an address of the account's own, nor which token it
 * holds. More than a few block times come from `headers` when given: a node may serve logs well and refuse the
 * thousands of headers a long scan needs.
 */
export function rpcEventSource(
  client: PublicClient,
  pool: Address,
  forwarder?: Address,
  headers?: HeaderSource,
  limits: NodeLimits = {},
): Omit<FullSource, 'pageSize'> {
  const logTurn = inTurns(limits.logsAtOnce ?? LOGS_AT_ONCE);
  const readTurn = inTurns(READS_AT_ONCE);
  const headerTurn = inTurns(headers?.atOnce ?? 1);
  const readPool = { address: pool, abi: moorPoolAbi } as const;

  /** The shortest range the node does not serve for a list of contracts or events. */
  let tooLongForSeveral = limits.severalUpTo;
  /**
   * What `contracts` logged of `events`. A node may serve millions of blocks of one contract, whatever it logged, and
   * only a small part of that once the request lists contracts or events. So a refused range is asked for one contract
   * at a time before it is cut: the same answer in a few requests where the pieces would take dozens.
   */
  const logsOf = async <const E extends readonly AbiEvent[]>(
    contracts: Address[],
    events: E,
    fromBlock: bigint,
    toBlock: bigint,
  ): Promise<ParseEventLogsReturnType<E, undefined, true>> => {
    const length = toBlock - fromBlock;
    const { severalUpTo: most } = limits;
    // Fewer requests than one for each contract, where there are many of those.
    if (most !== undefined && length >= most && length / most + 1n < BigInt(contracts.length)) {
      const pieces = Array.from({ length: Number(length / most) + 1 }, (_, i) => {
        const from = fromBlock + BigInt(i) * most;
        const to = from + most - 1n;
        return logsOf(contracts, events, from, to < toBlock ? to : toBlock);
      });
      return (await Promise.all(pieces)).flat();
    }
    if (tooLongForSeveral === undefined || length < tooLongForSeveral) {
      const address = contracts.length === 1 ? contracts[0]! : contracts;
      try {
        return await logTurn(() =>
          client.getLogs({ address, events, fromBlock, toBlock, strict: true }),
        );
      } catch (error) {
        if (!canBeCut(length, error)) throw error;
        // It is the logs that are too many then, and one contract has nearly all of them.
        if (isTooLarge(error)) {
          const middle = (fromBlock + toBlock) / 2n;
          const halves = await Promise.all([
            logsOf(contracts, events, fromBlock, middle),
            logsOf(contracts, events, middle + 1n, toBlock),
          ]);
          return halves.flat();
        }
        tooLongForSeveral = length;
      }
    }
    const logs = await Promise.all(
      contracts.map((address) =>
        inHalves(
          (from, to) => logTurn(() => client.getLogs({ address, fromBlock: from, toBlock: to })),
          fromBlock,
          toBlock,
        ),
      ),
    );
    return parseEventLogs({ abi: events, logs: logs.flat(), strict: true });
  };

  const read = poolReader(client, pool, readTurn);

  let head = 0n;
  let known: { upTo: bigint; reserves: Promise<Address[]> } | undefined;
  /** The reserves there were by `block`: asked for once for all the old blocks of a long scan. */
  const reservesBy = (block: bigint): Promise<Address[]> => {
    if (known && block <= known.upTo) return known.reserves;
    const asked = { upTo: head - KNOWN_AFTER, reserves: read.reserves() };
    if (block > asked.upTo) return asked.reserves;
    known = asked;
    asked.reserves.catch(() => {
      if (known === asked) known = undefined;
    });
    return asked.reserves;
  };

  /**
   * Fills in the block times a node leaves out of its logs; Robinhood Chain's sends zero. It asks for every block the
   * pool logged in, never for the account's own alone, since that would say which transactions are its.
   */
  const withTimes = async (events: PoolEvent[]): Promise<PoolEvent[]> => {
    const undated = new Set(
      events.filter((e) => e.blockTimestamp === undefined).map((e) => e.blockNumber),
    );
    const times = new Map<bigint, bigint>();
    const elsewhere = undated.size > READS_AT_ONCE ? headers : undefined;
    await Promise.all(
      [...undated].map(async (blockNumber) => {
        const ask = () => readTurn(() => client.getBlock({ blockNumber }));
        // The other node may be a few blocks behind the one that sent the logs, or not answer at all.
        const { timestamp } = await (elsewhere
          ? headerTurn(() => elsewhere.client.getBlock({ blockNumber })).catch(ask)
          : ask());
        times.set(blockNumber, timestamp);
      }),
    );
    return events.map((e) => {
      const time = times.get(e.blockNumber);
      return time === undefined ? e : { ...e, blockTimestamp: time };
    });
  };

  return {
    async latestBlock() {
      const latest = await client.getBlockNumber({ cacheTime: 0 });
      if (latest > head) head = latest;
      return latest;
    },

    async events(fromBlock, toBlock) {
      const ofReserves = async () =>
        logsOf(await reservesBy(toBlock), RESERVE_LOGS, fromBlock, toBlock);
      // A wallet left open looks at a few new blocks at a time, mostly with nothing in them. In a longer range there is
      // something as a rule, and the wait for the node is what a long scan is made of.
      const isLong = toBlock - fromBlock >= LONG_RANGE || (!!known && toBlock <= known.upTo);
      const along = isLong && !limits.reservesLater ? ofReserves() : undefined;
      along?.catch(() => undefined);
      const logs = await logsOf(
        forwarder ? [pool, forwarder] : [pool],
        forwarder ? POOL_LOGS : OWN_LOGS,
        fromBlock,
        toBlock,
      );
      const events = read.poolEvents(logs);
      if (events.length === 0) return events;
      return withTimes([...events, ...read.reserveEvents(await (along ?? ofReserves()))]);
    },

    isKnownRoot: (root) =>
      client.readContract({
        address: pool,
        abi: moorPoolAbi,
        functionName: 'isKnownRoot',
        args: [root],
      }),

    leavesNow: async () =>
      Number(await client.readContract({ ...readPool, functionName: 'nextLeafIndex' })),

    leafCount: async (blockNumber) =>
      Number(
        await client.readContract({ ...readPool, functionName: 'nextLeafIndex', blockNumber }),
      ),
  };
}

const positionOf = (log: {
  blockNumber: bigint;
  logIndex: number;
  transactionHash: Hex;
  blockTimestamp?: bigint | null | undefined;
}) => ({
  blockNumber: log.blockNumber,
  logIndex: log.logIndex,
  transactionHash: log.transactionHash,
  // Zero is how a node says it does not know.
  ...(log.blockTimestamp && { blockTimestamp: log.blockTimestamp }),
});

/** Reads the deployment facts a transaction binds; the chain id is the one the pool computed its domain for. */
export async function readPoolContext(client: PublicClient, pool: Address): Promise<PoolContext> {
  const read = <N extends 'domain' | 'feeAsset' | 'deploymentChainId' | 'wrappedNative'>(
    functionName: N,
  ) => client.readContract({ address: pool, abi: moorPoolAbi, functionName });
  const [domain, feeAsset, chainId, wrappedNative] = await Promise.all([
    read('domain'),
    read('feeAsset'),
    read('deploymentChainId'),
    read('wrappedNative'),
  ]);
  return { address: pool, chain: evmChain(chainId), domain, feeAsset, wrappedNative };
}
