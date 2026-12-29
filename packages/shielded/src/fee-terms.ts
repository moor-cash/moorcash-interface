import {
  concatHex,
  encodeAbiParameters,
  getContractAddress,
  isAddressEqual,
  keccak256,
  size,
  slice,
  zeroAddress,
} from 'viem';
import type { Address, Hex } from 'viem';
import { randomBytes } from '@noble/hashes/utils';

import { toHex } from './bytes';
import { moorFeeOf } from './fees';

/** FeeForwarder.Terms: who gets a withdrawal, and what its relayer is paid out of it (ADR-0049 T1, T3). */
export interface FeeTerms {
  /** The zero address for a send that carries its own fee: all that is withdrawn is the fee. */
  recipient: Address;
  /** The asset withdrawn; the zero address is the native coin. */
  token: Address;
  /** The least the relayer is paid, in wei. */
  fee: bigint;
  /** How much of `token` is sold for the fee; 0 for the native and the wrapped native coin, which pay it as they are. */
  sold: bigint;
  /** SwapAdapter path from `token` to the wrapped native coin; empty when nothing is sold. */
  path: Hex;
  salt: Hex;
}

/** The registry's FeeForwarder, with the two immutables its one-time addresses depend on. */
export interface FeeForwarderRef {
  address: Address;
  accountImplementation: Address;
  wrappedNative: Address;
}

/** A relayer fee paid out of the amount itself: no native-coin note is needed (ADR-0049). */
export type FeeFromAmount = ForwardedFee | DirectFee;

/** On Solana the pool pays the relayer itself, in the token withdrawn. */
export interface DirectFee {
  /** How much of the token the relayer gets. */
  direct: bigint;
}

/** On the other chains the withdrawal goes to a one-time address, which pays the relayer in the native coin. */
export interface ForwardedFee {
  forwarder: FeeForwarderRef;
  /** How much of the token is sold for the fee. Leave out for the native and the wrapped native coin. */
  sale?: { sold: bigint; path: Hex };
}

const TERMS_TYPE = [
  {
    type: 'tuple',
    components: [
      { name: 'recipient', type: 'address' },
      { name: 'token', type: 'address' },
      { name: 'fee', type: 'uint256' },
      { name: 'sold', type: 'uint256' },
      { name: 'path', type: 'bytes' },
      { name: 'salt', type: 'bytes32' },
    ],
  },
] as const;

/** A 20-byte token, a 3-byte hop field and a 20-byte token. */
const MIN_PATH_BYTES = 43;

/**
 * The one-time address of `terms`, as FeeForwarder.addressOf computes it. Worked out here and never asked of a node:
 * the money goes to this address, so an answer from outside could name one nobody but its author can open.
 */
export function feeAccountAddress(
  forwarder: Pick<FeeForwarderRef, 'address' | 'accountImplementation'>,
  terms: FeeTerms,
): Address {
  return cloneAddress(forwarder, keccak256(encodeAbiParameters(TERMS_TYPE, [terms])));
}

/** Where `address` puts the minimal proxy of its account contract that it deploys under `salt`. */
export function cloneAddress(
  { address, accountImplementation }: Pick<FeeForwarderRef, 'address' | 'accountImplementation'>,
  salt: Hex,
): Address {
  return getContractAddress({
    opcode: 'CREATE2',
    from: address,
    salt,
    bytecodeHash: keccak256(
      concatHex([
        '0x3d602d80600a3d3981f3363d3d373d3d3d363d73',
        accountImplementation,
        '0x5af43d82803e903d91602b57fd5bf3',
      ]),
    ),
  });
}

/** The account contract is the first thing a forwarder ever creates, so its address follows from the forwarder's own. */
export function accountImplementationOf(forwarder: Address): Address {
  return getContractAddress({ from: forwarder, nonce: 1n });
}

/** Terms with a fresh random salt, checked by the rules the forwarder releases under. */
export function newFeeTerms(params: {
  source: ForwardedFee;
  recipient: Address;
  token: Address;
  fee: bigint;
  /** What the withdrawal pays out, the relayer's fee included. */
  paidOut: bigint;
}): FeeTerms {
  const { source, recipient, token, fee, paidOut } = params;
  const { forwarder, sale } = source;
  if (fee <= 0n) throw new RangeError('the relayer fee must be positive');
  const paysAsIs = token === zeroAddress || isAddressEqual(token, forwarder.wrappedNative);
  if (paysAsIs === (sale !== undefined)) {
    throw new Error(
      paysAsIs ? 'the native coin pays the fee as it is' : 'a token needs a route to pay the fee',
    );
  }
  const taken = sale?.sold ?? fee;
  if (taken <= 0n) throw new RangeError('the amount sold for the fee must be positive');
  const feeOnly = recipient === zeroAddress;
  if (feeOnly ? taken !== paidOut : taken >= paidOut) {
    throw new RangeError('the amount does not cover the relayer fee');
  }
  if (sale) {
    const length = size(sale.path);
    if (
      length < MIN_PATH_BYTES ||
      !isAddressEqual(slice(sale.path, 0, 20), token) ||
      !isAddressEqual(slice(sale.path, length - 20), forwarder.wrappedNative)
    ) {
      throw new Error('the fee route must lead from the token to the wrapped native coin');
    }
  }
  return {
    recipient,
    token,
    fee,
    sold: sale?.sold ?? 0n,
    // One spelling, so the terms a relayer sends back compare equal.
    path: (sale?.path.toLowerCase() ?? '0x') as Hex,
    salt: toHex(randomBytes(32)),
  };
}

/**
 * The amount entered whose withdrawal pays out exactly `paidOut`: what a send withdraws to pay its relayer, with the
 * 0.15% MOOR fee on that part. Every pay-out has one, since entering one unit more never pays out two more.
 */
export function enteredFor(paidOut: bigint): bigint {
  let entered = (paidOut * 10_000n) / 9_985n;
  while (entered - moorFeeOf(entered) > paidOut) entered -= 1n;
  while (entered - moorFeeOf(entered) < paidOut) entered += 1n;
  return entered;
}

/** Notes a send or a merge spends beyond what it pays: the part withdrawn for the relayer, its MOOR fee included. */
export function feePartOf(fee: bigint, source: FeeFromAmount): bigint {
  return enteredFor('direct' in source ? source.direct : (source.sale?.sold ?? fee));
}

/** The terms as a JSON body carries them, numbers as decimal strings. */
export function feeTermsJson(terms: FeeTerms) {
  return { ...terms, fee: terms.fee.toString(), sold: terms.sold.toString() };
}
