import { moorPoolAbi, moorRelayFeesAbi, moorReserveAbi } from '@moor/contracts';
import { getAbiItem, getAddress, hexToBytes, zeroAddress } from 'viem';
import type { Address, Hex, ParseEventLogsReturnType, PublicClient } from 'viem';

import type { PoolEvent } from './scanner';

/** What the pool logs that the scanner reads. */
export const poolLogs = [
  getAbiItem({ abi: moorPoolAbi, name: 'NullifierSpent' }),
  getAbiItem({ abi: moorPoolAbi, name: 'SwapExecuted' }),
  getAbiItem({ abi: moorPoolAbi, name: 'NoteCommitted' }),
  getAbiItem({ abi: moorPoolAbi, name: 'SurplusNoteCommitted' }),
] as const;
/** The payouts of the FeeForwarder. */
export const payoutLogs = [
  getAbiItem({ abi: moorRelayFeesAbi, name: 'Released' }),
  getAbiItem({ abi: moorRelayFeesAbi, name: 'Claimed' }),
] as const;
/** What comes into and goes out of a reserve of the pool. */
export const reserveLogs = [
  getAbiItem({ abi: moorReserveAbi, name: 'Deposited' }),
  getAbiItem({ abi: moorReserveAbi, name: 'Paid' }),
  getAbiItem({ abi: moorReserveAbi, name: 'FeeAccrued' }),
] as const;

interface LogPosition {
  blockNumber: bigint;
  logIndex: number;
  transactionHash: Hex;
  blockTimestamp?: bigint | null | undefined;
}
type Named<Log> = Log extends { eventName: unknown; args: unknown }
  ? Pick<Log, 'eventName' | 'args'> & LogPosition
  : never;
type Parsed<E extends readonly unknown[]> = Named<
  ParseEventLogsReturnType<E, undefined, true>[number]
>;
type PoolLog = Parsed<typeof poolLogs> | Parsed<typeof payoutLogs>;
type ReserveLog = Parsed<typeof reserveLogs>;

const positionOf = (log: LogPosition) => ({
  blockNumber: log.blockNumber,
  logIndex: log.logIndex,
  transactionHash: log.transactionHash,
  // Zero is how a node says it does not know.
  ...(log.blockTimestamp && { blockTimestamp: log.blockTimestamp }),
});

export function poolEvent(log: PoolLog): PoolEvent {
  const position = positionOf(log);
  if (log.eventName === 'Released' || log.eventName === 'Claimed') {
    return { type: 'settled', ...position, account: log.args.account };
  }
  if (log.eventName === 'NullifierSpent') {
    return { type: 'nullifier', ...position, nullifier: log.args.nullifier };
  }
  if (log.eventName === 'SwapExecuted') {
    const { tokenIn, tokenOut, amountIn, amountOut, minOut, swapFee } = log.args;
    return { type: 'swap', ...position, tokenIn, tokenOut, amountIn, amountOut, minOut, swapFee };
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
}

/** `token` is the one the reserve that logged it holds. */
export function reserveEvent(log: ReserveLog, token: Address): PoolEvent {
  const event = {
    type: 'reserve' as const,
    ...positionOf(log),
    token,
    amount: log.args.amount,
  };
  if (log.eventName === 'Deposited') {
    return { ...event, move: 'deposited', account: log.args.from };
  }
  if (log.eventName === 'Paid') return { ...event, move: 'paid', account: log.args.to };
  return { ...event, move: 'fee' };
}

/** Reads the token of every reserve. A reserve never changes, so only tokens not seen yet are looked up. */
export function reserveTokens(
  client: PublicClient,
  pool: Address,
  inTurn: <T>(task: () => Promise<T>) => Promise<T>,
): () => Promise<ReadonlyMap<Address, Address>> {
  const readPool = { address: pool, abi: moorPoolAbi } as const;
  const reserves = new Map<Address, Address>();
  return async () => {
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
          const reserve = await inTurn(() =>
            client.readContract({ ...readPool, functionName: 'reserveOf', args: [token] }),
          );
          if (reserve !== zeroAddress) reserves.set(getAddress(reserve), token);
        }),
    );
    return reserves;
  };
}
