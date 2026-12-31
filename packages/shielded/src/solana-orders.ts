import { bigIntToBytesBE, bigIntToBytesLE, bytesToBigIntLE, prf } from '@moor/circuits';
import type { SpendingKey } from '@moor/circuits';
import { moorPoolAbi, moorSolanaOrdersAbi } from '@moor/contracts';
import { ed25519 } from '@noble/curves/ed25519';
import { randomBytes } from '@noble/hashes/utils';
import {
  concatHex,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  getAbiItem,
  getAddress,
  isAddressEqual,
  keccak256,
  size,
  slice,
  zeroAddress,
  hexToBigInt,
} from 'viem';
import { privateKeyToAccount, privateKeyToAddress } from 'viem/accounts';
import type { Address, Hex } from 'viem';

import { concatBytes, fromHex, toHex } from './bytes';
import { MEMO_BYTES } from './encryption';
import { cloneAddress } from './fee-terms';
import type { PreparedTransaction } from './tx';

/** A 32-byte Solana key: a wallet, a mint, or an order's own key. */
export type SolanaKey = Hex;
/** SOL itself, where a mint is expected. */
export const SOL_MINT: SolanaKey = `0x${'00'.repeat(32)}`;

/** A chain's MoorSolanaOrders, with the immutables its one-time addresses and routes depend on. */
export interface SolanaOrdersRef {
  address: Address;
  accountImplementation: Address;
  wrappedNative: Address;
  /** The stablecoin every order is paid in. */
  stable: Address;
}

/** MoorSolanaOrders.Terms: a withdrawal that ends as a token in a Solana wallet (ADR-0058). */
export interface SolanaOrderTerms {
  /** The asset withdrawn; the zero address is the native coin. */
  token: Address;
  /** What whoever carries the order out is paid, in wei. */
  fee: bigint;
  /** The most the bridge's fixed fee may cost, in wei. */
  maxBridgeFee: bigint;
  /** The most the bridge may keep of the amount, in hundredths of a per cent. */
  maxBridgeBps: bigint;
  /** How much of `token` may be sold for both fees; 0 for the native and the wrapped native coin. */
  soldForNative: bigint;
  /** SwapAdapter path from `token` to the wrapped native coin; empty when nothing is sold for it. */
  nativePath: Hex;
  /** SwapAdapter path from `token`, or the wrapped native coin, to the stablecoin; empty for the stablecoin. */
  stablePath: Hex;
  /** The least stablecoin the order is placed with. */
  minStable: bigint;
  takeToken: SolanaKey;
  /** What has to arrive for `minStable`; more stablecoin asks for more, in proportion. */
  minTake: bigint;
  receiver: SolanaKey;
  /** The user's key to cancel the order or lower what it asks for. The bridge can cancel one as well, with its own. */
  orderKey: SolanaKey;
  /** Signs where money at the one-time address goes. */
  refundKey: Address;
  /** The last second in which the order can be placed, as Unix time. Later only the refund key moves what is there. */
  deadline: bigint;
  /** Random but for its last bytes, which repeat the deadline: `saltFor`. */
  salt: Hex;
}

const TERMS_TYPE = [
  {
    type: 'tuple',
    components: [
      { name: 'token', type: 'address' },
      { name: 'fee', type: 'uint256' },
      { name: 'maxBridgeFee', type: 'uint256' },
      { name: 'maxBridgeBps', type: 'uint256' },
      { name: 'soldForNative', type: 'uint256' },
      { name: 'nativePath', type: 'bytes' },
      { name: 'stablePath', type: 'bytes' },
      { name: 'minStable', type: 'uint256' },
      { name: 'takeToken', type: 'bytes32' },
      { name: 'minTake', type: 'uint256' },
      { name: 'receiver', type: 'bytes32' },
      { name: 'orderKey', type: 'bytes32' },
      { name: 'refundKey', type: 'address' },
      { name: 'deadline', type: 'uint256' },
      { name: 'salt', type: 'bytes32' },
    ],
  },
] as const;

const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const SALT_BYTES = 32;
const DEADLINE_BYTES = 5;
const ADDRESS_BYTES = 20;
/** A 20-byte token, a 3-byte hop field and a 20-byte token. */
const MIN_PATH_BYTES = 43;
const MAX_TAKE = (1n << 64n) - 1n;
const ALL_OF_IT_BPS = 10_000n;

/** What names an order's terms on chain: the salt of its address, and what its refunds are signed over. */
export const solanaOrderId = (terms: SolanaOrderTerms): Hex =>
  keccak256(encodeAbiParameters(TERMS_TYPE, [terms]));

/** The one-time address of `terms`, worked out here for the reason feeAccountAddress gives. */
export const solanaOrderAddress = (
  orders: Pick<SolanaOrdersRef, 'address' | 'accountImplementation'>,
  terms: SolanaOrderTerms,
): Address => cloneAddress(orders, solanaOrderId(terms));

/**
 * The two keys of one order, from the account's spending key and the order's salt. Whoever holds the first could let
 * a solver have the payment for next to nothing, so neither can come from the viewing keys, and no two orders share one.
 */
export function solanaOrderKeys(spending: Pick<SpendingKey, 'ask'>, salt: Hex) {
  const input = concatBytes(bigIntToBytesLE(spending.ask, 32), fromHex(salt));
  const orderSecret = prf('MOOR/v1/kdf/solana-order', input).slice(0, 32);
  const refund =
    (bytesToBigIntLE(prf('MOOR/v1/kdf/solana-refund', input)) % (SECP256K1_N - 1n)) + 1n;
  const refundSecret = toHex(bigIntToBytesBE(refund, 32));
  return {
    orderSecret,
    orderKey: toHex(ed25519.getPublicKey(orderSecret)),
    refundSecret,
    refundKey: privateKeyToAddress(refundSecret),
  };
}

/** The order's own key signs a transaction on Solana, which is how an order nobody fills is cancelled. */
export const solanaOrderSignature = (
  spending: Pick<SpendingKey, 'ask'>,
  salt: Hex,
  message: Uint8Array,
): Uint8Array => ed25519.sign(message, solanaOrderKeys(spending, salt).orderSecret);

/**
 * A salt with the deadline in it. The memos have to give the deadline back, and every byte there is one less for the
 * routes. The 27 random bytes left are far more than it takes to keep two orders apart and an address unguessable.
 */
function saltFor(deadline: bigint): Hex {
  if (deadline <= 0n || deadline >= 1n << BigInt(8 * DEADLINE_BYTES))
    throw new RangeError('an order needs a time limit');
  return toHex(
    concatBytes(
      randomBytes(SALT_BYTES - DEADLINE_BYTES),
      bigIntToBytesBE(deadline, DEADLINE_BYTES),
    ),
  );
}
const deadlineIn = (salt: Hex) => hexToBigInt(slice(salt, SALT_BYTES - DEADLINE_BYTES));

const paysAsIs = (orders: SolanaOrdersRef, token: Address) =>
  token === zeroAddress || isAddressEqual(token, orders.wrappedNative);

function checkPath(path: Hex, from: Address, to: Address) {
  const length = size(path);
  if (
    length < MIN_PATH_BYTES ||
    !isAddressEqual(slice(path, 0, ADDRESS_BYTES), from) ||
    !isAddressEqual(slice(path, length - ADDRESS_BYTES), to)
  ) {
    throw new Error('the route does not lead from the token to the one it is sold for');
  }
}

export interface SolanaOrderParams {
  orders: SolanaOrdersRef;
  spending: Pick<SpendingKey, 'ask'>;
  token: Address;
  /** What the withdrawal pays out. */
  paidOut: bigint;
  fee: bigint;
  maxBridgeFee: bigint;
  maxBridgeBps: bigint;
  /** Leave out for the native and the wrapped native coin. */
  feeSale?: { sold: bigint; path: Hex };
  /** Leave out for the stablecoin. */
  stablePath?: Hex;
  minStable: bigint;
  takeToken: SolanaKey;
  minTake: bigint;
  receiver: SolanaKey;
  /** Unix seconds. The withdrawal's own limit is the natural one: `TransactionBuilder.relayedUntil`. */
  deadline: bigint;
}

/** Terms with a fresh random salt and keys of their own, checked by the rules the contract places orders under. */
export function newSolanaOrder(params: SolanaOrderParams): SolanaOrderTerms {
  const { orders, token, paidOut, fee, maxBridgeFee, maxBridgeBps, feeSale } = params;
  const { minStable, minTake } = params;
  if (fee < 0n || maxBridgeFee < 0n || maxBridgeBps < 0n) {
    throw new RangeError('a fee cannot be negative');
  }
  if (maxBridgeBps > ALL_OF_IT_BPS) throw new RangeError('a fee cannot be all of the amount');
  if (minStable <= 0n || minTake <= 0n) throw new RangeError('an order needs a least amount');
  // The order asks for more when the sale before it brings more, and that has to fit too.
  if (minTake > MAX_TAKE / 2n) throw new RangeError('that is more than a Solana amount can hold');
  if (hexToBigInt(params.receiver) === 0n) throw new RangeError('an order needs a wallet to pay');
  const native = paysAsIs(orders, token);
  const isStable = isAddressEqual(token, orders.stable);
  if (native === (feeSale !== undefined)) {
    throw new Error(native ? 'the native coin pays the fees as it is' : 'a token needs a sale');
  }
  if (isStable === (params.stablePath !== undefined)) {
    throw new Error(isStable ? 'the stablecoin is not sold' : 'a token needs a route to it');
  }
  if ((feeSale?.sold ?? fee + maxBridgeFee) >= paidOut) {
    throw new RangeError('the amount does not cover the fees');
  }
  if (feeSale) checkPath(feeSale.path, token, orders.wrappedNative);
  if (params.stablePath) {
    checkPath(params.stablePath, native ? orders.wrappedNative : token, orders.stable);
  }
  const salt = saltFor(params.deadline);
  const { orderKey, refundKey } = solanaOrderKeys(params.spending, salt);
  const lower = (path: Hex | undefined) => (path?.toLowerCase() ?? '0x') as Hex;
  return {
    token,
    fee,
    maxBridgeFee,
    maxBridgeBps,
    soldForNative: feeSale?.sold ?? 0n,
    nativePath: lower(feeSale?.path),
    stablePath: lower(params.stablePath),
    minStable,
    takeToken: params.takeToken,
    minTake,
    receiver: params.receiver,
    orderKey,
    refundKey,
    deadline: params.deadline,
    salt,
  };
}

/**
 * An order's terms as its withdrawal carries them, in the memos of the notes it makes, as withdrawal-memo.ts does. What
 * the account can work out again is left out: the two keys, the deadline, and the ends of both routes.
 *
 * Each memo is TAG || index << 4 | count || part. The parts joined are:
 *   contract 20 || token 20 || takeToken 32 || receiver 32 || salt 32 ||
 *   fee 16 || maxBridgeFee 14 || maxBridgeBps 2 || soldForNative 16 || minStable 16 || minTake 8 (LE) ||
 *   nativePath length 1 || its middle || stablePath length 1 || its middle
 */
const TAG = 0xf2;
const PART_BYTES = MEMO_BYTES - 2;
/** Every output's. The last one has marks in place of its sender's part, and is read as its recipient (records.ts). */
const MAX_PARTS = 5;
const AMOUNT_BYTES = 16;
/** The share goes where no fee will ever reach: 14 bytes hold more of a native coin than there is. */
const SHARE_BYTES = 2;
const TAKE_BYTES = 8;
const HEAD_BYTES = 2 * ADDRESS_BYTES + 3 * 32 + 4 * AMOUNT_BYTES + TAKE_BYTES;
/** What the middles of the two routes may take together: 3 bytes for one hop and 23 for each one more. */
export const MAX_ORDER_ROUTE_BYTES = MAX_PARTS * PART_BYTES - HEAD_BYTES - 2;

/** An order as its withdrawal's memos name it. */
export interface NotedOrder {
  contract: Address;
  token: Address;
  takeToken: SolanaKey;
  receiver: SolanaKey;
  salt: Hex;
  fee: bigint;
  maxBridgeFee: bigint;
  maxBridgeBps: bigint;
  soldForNative: bigint;
  minStable: bigint;
  minTake: bigint;
  nativeHops: Hex;
  stableHops: Hex;
}

/** The middle of a route: everything but the token it starts from and the one it ends in. */
export function routeMiddle(path: Hex): Hex {
  return path === '0x' ? '0x' : slice(path, ADDRESS_BYTES, size(path) - ADDRESS_BYTES);
}

export function solanaOrderMemos(contract: Address, terms: SolanaOrderTerms): Uint8Array[] {
  const [native, stable] = [terms.nativePath, terms.stablePath].map((p) => fromHex(routeMiddle(p)));
  if (native!.length + stable!.length > MAX_ORDER_ROUTE_BYTES) {
    throw new RangeError('the routes have too many hops');
  }
  const amount = (value: bigint) => bigIntToBytesLE(value, AMOUNT_BYTES);
  const whole = concatBytes(
    fromHex(contract),
    fromHex(terms.token),
    fromHex(terms.takeToken),
    fromHex(terms.receiver),
    fromHex(terms.salt),
    amount(terms.fee),
    bigIntToBytesLE(terms.maxBridgeFee, AMOUNT_BYTES - SHARE_BYTES),
    bigIntToBytesLE(terms.maxBridgeBps, SHARE_BYTES),
    amount(terms.soldForNative),
    amount(terms.minStable),
    bigIntToBytesLE(terms.minTake, TAKE_BYTES),
    Uint8Array.of(native!.length),
    native!,
    Uint8Array.of(stable!.length),
    stable!,
  );
  const count = Math.ceil(whole.length / PART_BYTES);
  return Array.from({ length: count }, (_, i) =>
    concatBytes(
      Uint8Array.of(TAG, (i << 4) | count),
      whole.subarray(i * PART_BYTES, (i + 1) * PART_BYTES),
    ),
  );
}

/** The order the memos of one transaction's own notes describe; undefined when they describe none. */
export function parseSolanaOrderMemos(memos: readonly Uint8Array[]): NotedOrder | undefined {
  const parts = memos.filter((m) => m.length === MEMO_BYTES && m[0] === TAG);
  const count = parts.length;
  if (count === 0) return undefined;
  parts.sort((a, b) => a[1]! - b[1]!);
  if (parts.some((part, i) => part[1] !== ((i << 4) | count))) return undefined;
  const whole = concatBytes(...parts.map((part) => part.subarray(2)));
  let offset = 0;
  const take = (n: number) => whole.subarray(offset, (offset += n));
  const amount = (n: number) => bytesToBigIntLE(take(n));
  const hex = (n: number) => toHex(take(n));
  if (whole.length < HEAD_BYTES + 2) return undefined;
  const order = {
    contract: getAddress(hex(ADDRESS_BYTES)),
    token: getAddress(hex(ADDRESS_BYTES)),
    takeToken: hex(32),
    receiver: hex(32),
    salt: hex(SALT_BYTES),
    fee: amount(AMOUNT_BYTES),
    maxBridgeFee: amount(AMOUNT_BYTES - SHARE_BYTES),
    maxBridgeBps: amount(SHARE_BYTES),
    soldForNative: amount(AMOUNT_BYTES),
    minStable: amount(AMOUNT_BYTES),
    minTake: amount(TAKE_BYTES),
    nativeHops: hex(take(1)[0]!),
    stableHops: '0x' as Hex,
  };
  const left = whole[offset];
  if (left === undefined) return undefined;
  offset += 1;
  if (offset + left > whole.length) return undefined;
  return { ...order, stableHops: hex(left) };
}

/** The full terms of a noted order: the account's keys and the contract's fixed tokens give back what was left out. */
export function solanaOrderTerms(
  noted: NotedOrder,
  orders: SolanaOrdersRef,
  spending: Pick<SpendingKey, 'ask'>,
): SolanaOrderTerms {
  if (!isAddressEqual(noted.contract, orders.address)) {
    throw new Error('this order belongs to another contract');
  }
  const { contract: _contract, nativeHops, stableHops, ...rest } = noted;
  const { orderKey, refundKey } = solanaOrderKeys(spending, noted.salt);
  const from = noted.token === zeroAddress ? orders.wrappedNative : noted.token;
  const route = (middle: Hex, to: Address) =>
    (middle === '0x' ? '0x' : concatHex([from, middle, to]).toLowerCase()) as Hex;
  return {
    ...rest,
    nativePath: route(nativeHops, orders.wrappedNative),
    stablePath: route(stableHops, orders.stable),
    orderKey,
    refundKey,
    deadline: deadlineIn(noted.salt),
  };
}

/** The terms as a JSON body carries them, numbers as decimal strings. */
export function solanaOrderJson(terms: SolanaOrderTerms) {
  return {
    ...terms,
    fee: terms.fee.toString(),
    maxBridgeFee: terms.maxBridgeFee.toString(),
    maxBridgeBps: terms.maxBridgeBps.toString(),
    soldForNative: terms.soldForNative.toString(),
    minStable: terms.minStable.toString(),
    minTake: terms.minTake.toString(),
    deadline: terms.deadline.toString(),
  };
}

const REFUND_TO_POOL = {
  RefundToPool: [
    { name: 'terms', type: 'bytes32' },
    { name: 'deposit', type: 'bytes32' },
    { name: 'fee', type: 'uint256' },
    { name: 'feeTo', type: 'address' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

/** What a deposit's proof is bound to, in the contract's own types. */
const DEPOSIT_TYPE = (() => {
  const [, txn, ext] = getAbiItem({ abi: moorSolanaOrdersAbi, name: 'refundToPool' }).inputs;
  const { root, nullifiers, commitments, assocRoot } = Object.fromEntries(
    txn.components.map((c) => [c.name, c]),
  );
  return [root!, nullifiers!, commitments!, assocRoot!, ext];
})();

/**
 * The call that puts money waiting at an order's address back into the pool, as the deposit `tx` made for it. Signed by
 * the order's own refund key, so whoever sends it can change neither where the money goes nor who is paid `fee`.
 */
export async function solanaOrderRefund(params: {
  chainId: number;
  contract: Address;
  terms: SolanaOrderTerms;
  spending: Pick<SpendingKey, 'ask'>;
  tx: Pick<PreparedTransaction, 'data'>;
  /** Native coin for `feeTo`, out of what waits. */
  fee: bigint;
  feeTo: Address;
  /** Unix seconds. */
  deadline: bigint;
}): Promise<{ to: Address; data: Hex }> {
  const { chainId, contract, terms, fee, feeTo, deadline } = params;
  const { functionName, args } = decodeFunctionData({ abi: moorPoolAbi, data: params.tx.data });
  if (functionName !== 'transact') throw new Error('only a deposit puts money back');
  const [txn, ext, ciphertexts] = args;
  const deposit = keccak256(
    encodeAbiParameters(DEPOSIT_TYPE, [
      txn.root,
      txn.nullifiers,
      txn.commitments,
      txn.assocRoot,
      ext,
    ]),
  );
  const { refundSecret } = solanaOrderKeys(params.spending, terms.salt);
  const signature = await privateKeyToAccount(refundSecret).signTypedData({
    domain: { name: 'MoorSolanaOrders', version: '1', chainId, verifyingContract: contract },
    types: REFUND_TO_POOL,
    primaryType: 'RefundToPool',
    message: { terms: solanaOrderId(terms), deposit, fee, feeTo, deadline },
  });
  return {
    to: contract,
    data: encodeFunctionData({
      abi: moorSolanaOrdersAbi,
      functionName: 'refundToPool',
      args: [terms, txn, ext, ciphertexts, fee, feeTo, deadline, signature],
    }),
  };
}
