import { moorRelayFeesAbi, moorPoolAbi, moorReserveAbi } from '@moor/contracts';
import { getAbiItem, getAddress, hexToBytes, zeroAddress } from 'viem';
import type { Address, Hex, PublicClient } from 'viem';

import { evmChain } from './chain';
import type { PoolEvent, PoolEventSource } from './scanner';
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

/** Block headers asked for at the same time. */
const BLOCKS_AT_ONCE = 10;

/**
 * The pool's events over plain JSON-RPC (eth_blockNumber, eth_getLogs, eth_call for the root and the leaf count), with
 * the payouts of the chain's FeeForwarder in the same request. Where the pool logged anything, a second request reads
 * all of its reserves over the same blocks. Every request has the same shape whoever is scanning: the contracts and a block
 * range, never a key or an address of the account's own, nor which token it holds.
 */
export function rpcEventSource(
  client: PublicClient,
  pool: Address,
  forwarder?: Address,
): Required<PoolEventSource> {
  const readPool = { address: pool, abi: moorPoolAbi } as const;
  /** Token by reserve. A reserve never changes, so only tokens not seen yet are looked up. */
  const reserves = new Map<Address, Address>();
  const readReserves = async () => {
    if (reserves.size === 0) {
      const native = await client.readContract({ ...readPool, functionName: 'nativeReserve' });
      reserves.set(getAddress(native), zeroAddress);
    }
    const known = new Set(reserves.values());
    const tokens = await client.readContract({ ...readPool, functionName: 'tokens' });
    await Promise.all(
      tokens
        .map((token) => getAddress(token))
        .filter((token) => !known.has(token))
        .map(async (token) => {
          const reserve = await client.readContract({
            ...readPool,
            functionName: 'reserveOf',
            args: [token],
          });
          if (reserve !== zeroAddress) reserves.set(getAddress(reserve), token);
        }),
    );
    return [...reserves.keys()];
  };

  const reserveEvents = async (fromBlock: bigint, toBlock: bigint): Promise<PoolEvent[]> => {
    const logs = await client.getLogs({
      address: await readReserves(),
      events: [deposited, paid, feeAccrued],
      fromBlock,
      toBlock,
      strict: true,
    });
    return logs.map((log): PoolEvent => {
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
    });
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
    const blocks = [...undated];
    for (let i = 0; i < blocks.length; i += BLOCKS_AT_ONCE) {
      await Promise.all(
        blocks.slice(i, i + BLOCKS_AT_ONCE).map(async (blockNumber) => {
          const { timestamp } = await client.getBlock({ blockNumber });
          times.set(blockNumber, timestamp);
        }),
      );
    }
    return events.map((e) => {
      const time = times.get(e.blockNumber);
      return time === undefined ? e : { ...e, blockTimestamp: time };
    });
  };

  return {
    latestBlock: () => client.getBlockNumber({ cacheTime: 0 }),

    async events(fromBlock, toBlock) {
      const logs = await client.getLogs({
        address: forwarder ? [pool, forwarder] : pool,
        events: [
          nullifierSpent,
          swapExecuted,
          noteCommitted,
          surplusNoteCommitted,
          ...(forwarder ? [released, claimed] : []),
        ],
        fromBlock,
        toBlock,
        strict: true,
      });
      const events = logs.map((log): PoolEvent => {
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
      });
      if (events.length === 0) return events;
      return withTimes([...events, ...(await reserveEvents(fromBlock, toBlock))]);
    },

    isKnownRoot: (root) =>
      client.readContract({
        address: pool,
        abi: moorPoolAbi,
        functionName: 'isKnownRoot',
        args: [root],
      }),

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
