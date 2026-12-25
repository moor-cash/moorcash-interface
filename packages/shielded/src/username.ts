import { bigIntToBytesLE, bytesToBigIntLE } from '@moor/circuits';
import { sha256, sha512 } from '@noble/hashes/sha2';
import { randomBytes } from '@noble/hashes/utils';
import { base64urlnopad } from '@scure/base';

import { decodeAddress, encodeAddress } from './address';
import { concatBytes } from './bytes';
import type { ChainRef } from './chain';
import { GROUP_ORDER, decodeGroupElement, diversifiedBase, nonzeroScalar } from './group';
import { newPaymentAddress } from './keys';
import type { ViewingKeys } from './keys';
import { usernameProblem } from './username-rules';

/**
 * Usernames for Moor addresses (ADR-0059). A name is signed with the address's own viewing scalar, so only its owner
 * can set it, and anyone who has the address can check the signature without asking a server.
 *
 * The signature is Schnorr on ristretto255 under the address's own base: R = [k] g_d, s = k + e·ivk, and
 * [s] g_d = R + [e] pk_d. The full address is hashed into e, so g_d and pk_d are bound with it.
 */
const SIGN_LABEL = 'MOOR/v1/username/sign';
const NONCE_LABEL = 'MOOR/v1/username/nonce';
const TAG_LABEL = 'MOOR/v1/username/tag';
const WORK_LABEL = 'MOOR/v1/username/work';

const TAG_BYTES = 16;
const SIGNATURE_BYTES = 64;
const WORK_NONCE_BYTES = 8;

const encoder = new TextEncoder();

/**
 * What an address signs. `claim` sets the name on the address that signs; `add` lets another address of the same owner,
 * on another chain, use the name too.
 */
export type UsernameStatement =
  { action: 'claim'; name: string } | { action: 'add'; name: string; newAddress: string };

/** Each part is preceded by its length, so no two statements share an encoding. */
function encodeStatement(statement: UsernameStatement, address: string): Uint8Array {
  const parts = [
    SIGN_LABEL,
    statement.action,
    statement.name,
    address,
    statement.action === 'add' ? statement.newAddress : '',
  ].map((part) => encoder.encode(part));
  return concatBytes(...parts.flatMap((part) => [Uint8Array.of(part.length), part]));
}

const challenge = (statement: Uint8Array, commitment: Uint8Array) =>
  nonzeroScalar(sha512(concatBytes(statement, commitment)));

/** Signs a statement for one of the account's own addresses. */
export function signUsername(
  keys: Pick<ViewingKeys, 'chain' | 'ownerKey' | 'ivk'>,
  address: string,
  statement: UsernameStatement,
  random: Uint8Array = randomBytes(32),
): string {
  if (usernameProblem(statement.name)) throw new RangeError('not a username');
  const { diversifier } = decodeAddress(address, keys.chain);
  if (encodeAddress(newPaymentAddress(keys, diversifier)) !== address)
    throw new RangeError('not an address of this account');
  const message = encodeStatement(statement, address);
  // From the key, the message and fresh randomness: neither a weak random source nor a repeated message can make two
  // signatures share a nonce, which would give the key away.
  const nonce = nonzeroScalar(
    sha512(
      concatBytes(encoder.encode(NONCE_LABEL), bigIntToBytesLE(keys.ivk, 32), random, message),
    ),
  );
  const commitment = diversifiedBase(keys.chain, diversifier).multiply(nonce).toRawBytes();
  const response = (nonce + challenge(message, commitment) * keys.ivk) % GROUP_ORDER;
  return base64urlnopad.encode(concatBytes(commitment, bigIntToBytesLE(response, 32)));
}

/** Whether `address` signed the statement. False for anything malformed; it never throws. */
export function verifyUsername(
  address: string,
  statement: UsernameStatement,
  signature: string,
): boolean {
  if (usernameProblem(statement.name)) return false;
  try {
    const { chain, diversifier, pkD } = decodeAddress(address);
    if (statement.action === 'add') decodeAddress(statement.newAddress);
    const bytes = base64urlnopad.decode(signature);
    if (bytes.length !== SIGNATURE_BYTES) return false;
    const commitment = decodeGroupElement(bytes.subarray(0, 32));
    const key = decodeGroupElement(pkD);
    const response = bytesToBigIntLE(bytes.subarray(32));
    if (!commitment || !key || response === 0n || response >= GROUP_ORDER) return false;
    const e = challenge(encodeStatement(statement, address), bytes.subarray(0, 32));
    // Everything here is public, so the check can take the faster multiplication that does not hide its input.
    return diversifiedBase(chain, diversifier)
      .multiplyUnsafe(response)
      .equals(commitment.add(key.multiplyUnsafe(e)));
  } catch {
    return false;
  }
}

/**
 * How the public list names an address without giving it away: the address holds a random diversifier and key, so the
 * tag cannot be turned back into it, but whoever has the address finds its entry.
 */
export function usernameTag(address: string): string {
  return base64urlnopad.encode(sha256(encoder.encode(TAG_LABEL + address)).subarray(0, TAG_BYTES));
}

/** A name on one chain, as the public list holds it. */
export interface UsernameRecord {
  name: string;
  tag: string;
  signature: string;
}

/** The name an address carries in a list, once its owner's signature holds; a record that fails counts as none. */
export function usernameOf(
  records: Iterable<UsernameRecord>,
  address: string,
  chain: ChainRef,
): string | null {
  try {
    decodeAddress(address, chain);
  } catch {
    return null;
  }
  const tag = usernameTag(address);
  for (const { name, tag: listed, signature } of records) {
    if (listed === tag && verifyUsername(address, { action: 'claim', name }, signature))
      return name;
  }
  return null;
}

/** The hour a piece of work is made for; the server takes the current one, the one before and the one after. */
export const usernameWorkHour = (now: number) => Math.floor(now / 3_600_000);

const workInput = (name: string, tag: string, hour: number) =>
  encoder.encode([WORK_LABEL, name, tag, hour, ''].join('|'));

function leadingZeroBits(hash: Uint8Array): number {
  let bits = 0;
  for (const byte of hash) {
    if (byte !== 0) return bits + Math.clz32(byte) - 24;
    bits += 8;
  }
  return bits;
}

/**
 * Some computing per sign-up, tied to the name, the address and the hour, so taking names in bulk costs something.
 * `attempts` tries that many nonces from `from` and returns the one that works, or null to go on later.
 */
export function usernameWork(
  { name, tag, hour, bits }: { name: string; tag: string; hour: number; bits: number },
  from: number,
  attempts: number,
): string | null {
  const prefix = workInput(name, tag, hour);
  const input = new Uint8Array(prefix.length + WORK_NONCE_BYTES);
  input.set(prefix);
  const view = new DataView(input.buffer, prefix.length);
  for (let i = from; i < from + attempts; i++) {
    view.setBigUint64(0, BigInt(i));
    if (leadingZeroBits(sha256(input)) >= bits)
      return base64urlnopad.encode(input.subarray(prefix.length));
  }
  return null;
}

export function checkUsernameWork(
  { name, tag, hour, bits }: { name: string; tag: string; hour: number; bits: number },
  nonce: string,
): boolean {
  let bytes: Uint8Array;
  try {
    bytes = base64urlnopad.decode(nonce);
  } catch {
    return false;
  }
  return (
    bytes.length === WORK_NONCE_BYTES &&
    leadingZeroBits(sha256(concatBytes(workInput(name, tag, hour), bytes))) >= bits
  );
}
