// How an account's records are written: as JSON, by the store (store-idb.ts) and the save (save.ts) alike.
import type { Address, Hex } from 'viem';

import { fromHex, toHex } from './bytes';
import type { NotedCrossing } from './crossings';
import type { NotedOrder } from './solana-orders';
import type { ListStamp, OwnedNote, PublicTransfer, SentPayment, SwapRecord } from './store';
import type { OpenWithdrawal } from './withdrawal-memo';

export type Fields = Record<string, unknown>;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Big numbers as decimal text, bytes as hex. */
export const json = (value: unknown) =>
  encoder.encode(
    JSON.stringify(value, (_, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? toHex(v) : v,
    ),
  );
export const parse = (bytes: Uint8Array) => JSON.parse(decoder.decode(bytes)) as Fields;
export const big = (v: unknown) => BigInt(v as string);
/** Records saved before the hash was kept have none; they stay readable. */
const txHash = (v: Fields): { transactionHash?: Hex } =>
  typeof v.transactionHash === 'string' ? { transactionHash: v.transactionHash as Hex } : {};
const bytes = (v: unknown) => fromHex(v as string);

export const decodeStamp = (v: Fields): ListStamp => ({
  version: Number(v.version),
  groups: Number(v.groups),
  digest: bytes(v.digest),
});

export function decodeNote(v: Fields): Omit<OwnedNote, 'spent' | 'spentTime'> {
  const note = v.note as Record<string, unknown>;
  return {
    note: {
      value: big(note.value),
      assetId: big(note.assetId),
      owner: big(note.owner),
      rho: big(note.rho),
      rseed: bytes(note.rseed),
      label: big(note.label),
    },
    diversifier: bytes(v.diversifier),
    position: Number(v.position),
    commitment: big(v.commitment),
    nullifier: big(v.nullifier),
    memo: bytes(v.memo),
    blockNumber: big(v.blockNumber),
    ...(v.received === true ? { received: true } : {}),
    ...(v.time === undefined ? {} : { time: big(v.time) }),
    ...txHash(v),
    ...(v.siblings === undefined ? {} : { siblings: bytes(v.siblings) }),
  };
}

export function decodeSent(v: Fields): SentPayment {
  return {
    position: Number(v.position),
    commitment: big(v.commitment),
    recipient: String(v.recipient),
    value: big(v.value),
    assetId: big(v.assetId),
    memo: bytes(v.memo),
    blockNumber: big(v.blockNumber),
    ...(v.time === undefined ? {} : { time: big(v.time) }),
    ...txHash(v),
    ...(v.swap === undefined ? {} : { swap: Number(v.swap) }),
    ...(v.followUp === undefined ? {} : { followUp: v.followUp === true }),
  };
}

export function decodeWithdrawal(v: Fields): OpenWithdrawal {
  const terms = v.terms as Record<string, unknown>;
  return {
    account: v.account as Address,
    terms: {
      recipient: terms.recipient as Address,
      token: terms.token as Address,
      fee: big(terms.fee),
      sold: big(terms.sold),
      path: terms.path as Hex,
      salt: terms.salt as Hex,
    },
    forwarder: v.forwarder as Address,
    paidOut: big(v.paidOut),
  };
}

export function decodeTransfer(v: Fields): PublicTransfer {
  return {
    kind: v.kind as PublicTransfer['kind'],
    position: Number(v.position),
    token: v.token as Address,
    amount: big(v.amount),
    fee: big(v.fee),
    account: v.account as Address,
    ...(v.via === undefined ? {} : { via: v.via as Address }),
    ...(v.order === undefined ? {} : { order: decodeOrder(v.order as Fields) }),
    ...(v.crossing === undefined ? {} : { crossing: decodeCrossing(v.crossing as Fields) }),
    blockNumber: big(v.blockNumber),
    ...(v.time === undefined ? {} : { time: big(v.time) }),
    ...txHash(v),
  };
}

function decodeOrder(v: Fields): NotedOrder {
  return {
    contract: v.contract as Address,
    token: v.token as Address,
    takeToken: v.takeToken as Hex,
    receiver: v.receiver as Hex,
    salt: v.salt as Hex,
    fee: big(v.fee),
    maxBridgeFee: big(v.maxBridgeFee),
    maxBridgeBps: big(v.maxBridgeBps),
    soldForNative: big(v.soldForNative),
    minStable: big(v.minStable),
    minTake: big(v.minTake),
    nativeHops: v.nativeHops as Hex,
    stableHops: v.stableHops as Hex,
  };
}

const decodeCrossing = (v: Fields): NotedCrossing => ({
  contract: v.contract as Address,
  toChain: Number(v.toChain),
  takeToken: v.takeToken as Hex,
  receiver: v.receiver as Hex,
  salt: v.salt as Hex,
});

export function decodeSwap(v: Fields): SwapRecord {
  return {
    position: Number(v.position),
    commitment: big(v.commitment),
    tokenIn: String(v.tokenIn) as SwapRecord['tokenIn'],
    tokenOut: String(v.tokenOut) as SwapRecord['tokenOut'],
    amountIn: big(v.amountIn),
    swapFee: big(v.swapFee),
    amountOut: big(v.amountOut),
    minOut: big(v.minOut),
    kept: big(v.kept),
    blockNumber: big(v.blockNumber),
    ...(v.time === undefined ? {} : { time: big(v.time) }),
    ...txHash(v),
  };
}
