import { ScanIntegrityError } from '../scanner';
import type { SolanaAddress } from './address';
import { Reader } from './layout';

export interface PoolState {
  chainId: bigint;
  domain: bigint;
  feeAsset: bigint;
  tree: SolanaAddress;
  feeRecipient: SolanaAddress;
  maxRelayerFee: bigint;
  maxRefund: bigint;
}

/** The first bytes of the tree account: all a wallet or a relayer has to know but the roots themselves. */
export interface TreeState {
  pool: SolanaAddress;
  /** Notes the tree has taken in. */
  inserted: bigint;
  /** Notes ever accepted, those still waiting included. */
  queued: bigint;
  /** How many notes the newest root covers: only those can be spent. */
  rootLeaves: bigint;
  rootCount: bigint;
  rootSlot: bigint;
  /** Running hash over every event of the pool. */
  history: bigint;
}

export interface VaultState {
  mint: SolanaAddress;
  assetId: bigint;
  backed: bigint;
  accruedFees: bigint;
}

export interface EnvelopeState {
  writer: SolanaAddress;
  pool: SolanaAddress;
  payload: Uint8Array;
}

const KINDS = { pool: 1, tree: 2, vault: 3, envelope: 4 } as const;

export const TREE_HEAD_BYTES = 112;
export const RECENT_ROOTS = 4_096;
export const QUEUE_LENGTH = 1_024;

function open(data: Uint8Array, kind: keyof typeof KINDS): Reader {
  const from = new Reader(data);
  if (from.u8() !== KINDS[kind]) throw new ScanIntegrityError(`the account is not a ${kind}`);
  return from;
}

export function readPool(data: Uint8Array): PoolState {
  const from = open(data, 'pool').skip(7);
  return {
    chainId: from.u64(),
    domain: from.word(),
    feeAsset: from.word(),
    tree: from.address(),
    feeRecipient: from.address(),
    maxRelayerFee: from.u64(),
    maxRefund: from.u64(),
  };
}

export function readTree(data: Uint8Array): TreeState {
  const from = open(data, 'tree').skip(7);
  return {
    pool: from.address(),
    inserted: from.u64(),
    queued: from.u64(),
    rootLeaves: from.u64(),
    rootCount: from.u64(),
    rootSlot: from.u64(),
    history: from.word(),
  };
}

/** A payload somebody wrote down for a transaction to point at. */
export function readEnvelope(data: Uint8Array): EnvelopeState {
  const from = open(data, 'envelope').skip(7);
  const [writer, pool, length] = [from.address(), from.address(), from.u32()];
  return { writer, pool, payload: from.take(length) };
}

export function readVault(data: Uint8Array): VaultState {
  const from = open(data, 'vault').skip(39);
  return {
    mint: from.address(),
    assetId: from.word(),
    backed: from.u64(),
    accruedFees: from.u64(),
  };
}

/** Where in the tree account the newest root is. */
export const newestRootOffset = (tree: Pick<TreeState, 'rootCount'>) =>
  TREE_HEAD_BYTES + 32 * Number((tree.rootCount - 1n) % BigInt(RECENT_ROOTS));
