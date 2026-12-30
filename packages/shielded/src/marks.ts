import { bigIntToBytesLE } from '@moor/circuits';
import { blake2b } from '@noble/hashes/blake2';
import { randomBytes } from '@noble/hashes/utils';

import { bytesEqual, concatBytes } from './bytes';
import { EPK_BYTES, NOTE_PART_END, noteKeyOf } from './encryption';

/**
 * Marks tell an account which transactions are its own from a few bytes of each, so that it can do without the rest
 * (ADR-0071). They take the place of the outgoing part of the last output, which always goes back to the sender, who
 * opens it with the incoming key instead:
 *
 *   checksum 8 || own mark 8 || a check for each main output 4 x 3 || kind 1 || random 83 = 112
 *
 * Anyone can tell from the checksum that a transaction has marks. Whose they are, only the sender's outgoing viewing key
 * and the recipients' incoming ones say. All of them are tied to the first nullifier, which the pool takes once: copied
 * into another transaction they match nobody.
 */
const CHECKSUM_BYTES = 8;
const OWN_AT = CHECKSUM_BYTES;
export const OWN_MARK_BYTES = 8;
const CHECKS_AT = OWN_AT + OWN_MARK_BYTES;
export const CHECK_BYTES = 3;
export const MAIN_OUTPUTS = 4;
const KIND_AT = CHECKS_AT + MAIN_OUTPUTS * CHECK_BYTES;
/** As much of the first nullifier as the marks are tied to. */
export const SALT_BYTES = 8;

/**
 * - own: a deposit or a withdrawal, which the pool shows anyway. It pays nobody else inside the pool.
 * - payment: at most one output goes to someone else, and that is the first.
 * - wide: any main output may.
 *
 * A later version that needs other marks takes a new number; to this one its transactions have none.
 */
export const MARK_KINDS = ['own', 'payment', 'wide'] as const;
export type MarkKind = (typeof MARK_KINDS)[number];
/** One in this many payments says it is wide, or saying so would tell that several are paid. */
const WIDE_ONE_IN = 8;

const encoder = new TextEncoder();
const CHECKSUM_PERSONALIZATION = encoder.encode('MOOR_v1_MarkSum_');
const OWN_KEY_PERSONALIZATION = encoder.encode('MOOR_v1_MarkKey_');
const OWN_MARK_PERSONALIZATION = encoder.encode('MOOR_v1_OwnMark_');
const CHECK_PERSONALIZATION = encoder.encode('MOOR_v1_NoteChck');
const COVER_PERSONALIZATION = encoder.encode('MOOR_v1_MarkWide');

export interface Marks {
  own: Uint8Array;
  /** One for each main output. */
  checks: Uint8Array[];
  kind: MarkKind;
}

export const ownMarkKey = (ovk: Uint8Array): Uint8Array =>
  blake2b(ovk, { dkLen: 32, personalization: OWN_KEY_PERSONALIZATION });

export const ownMark = (key: Uint8Array, salt: Uint8Array): Uint8Array =>
  blake2b(concatBytes(key, salt), {
    dkLen: OWN_MARK_BYTES,
    personalization: OWN_MARK_PERSONALIZATION,
  });

export const saltOf = (nullifier: bigint): Uint8Array =>
  bigIntToBytesLE(nullifier, 32).subarray(0, SALT_BYTES);

const noteCheck = (noteKey: Uint8Array, salt: Uint8Array, slot: number): Uint8Array =>
  blake2b(concatBytes(noteKey, salt, Uint8Array.of(slot)), {
    dkLen: CHECK_BYTES,
    personalization: CHECK_PERSONALIZATION,
  });

/** Whether the output in this slot is for the holder of `ivk`; one in 16 million others passes too. */
export function seesCheck(
  ivk: bigint,
  { epk, salt, slot, check }: Record<'epk' | 'salt' | 'check', Uint8Array> & { slot: number },
): boolean {
  const key = noteKeyOf(epk, ivk);
  return key !== undefined && bytesEqual(noteCheck(key, salt, slot), check);
}

/**
 * What a transaction says it is. `paid` has the slots that go to someone else. The answer is the same whenever the
 * same notes are spent, since a relayer that saw two different ones would know which was for cover.
 */
export function markKindOf(
  isPublic: boolean,
  paid: readonly number[],
  { ovk, nullifier }: { ovk: Uint8Array; nullifier: bigint },
): MarkKind {
  if (isPublic) {
    if (paid.length > 0) throw new Error('a deposit or withdrawal pays nobody inside the pool');
    return 'own';
  }
  if (paid.length > 1) return 'wide';
  if (paid.length === 1 && paid[0] !== 0) throw new Error('a single payment belongs in slot 0');
  const [draw] = blake2b(concatBytes(ownMarkKey(ovk), saltOf(nullifier)), {
    dkLen: 1,
    personalization: COVER_PERSONALIZATION,
  });
  return draw! < 256 / WIDE_ONE_IN ? 'wide' : 'payment';
}

function checksum(nullifier: bigint, firstEpk: Uint8Array, rest: Uint8Array): Uint8Array {
  return blake2b(concatBytes(bigIntToBytesLE(nullifier, 32), firstEpk, rest), {
    dkLen: CHECKSUM_BYTES,
    personalization: CHECKSUM_PERSONALIZATION,
  });
}

/** Puts the marks into the last of a transaction's five ciphertexts. `nullifier` is its first. */
export function withMarks(
  sealed: readonly { ciphertext: Uint8Array; key: Uint8Array }[],
  { ovk, nullifier, kind }: { ovk: Uint8Array; nullifier: bigint; kind: MarkKind },
): Uint8Array[] {
  const main = sealed.slice(0, MAIN_OUTPUTS);
  const last = sealed[MAIN_OUTPUTS]!.ciphertext;
  const salt = saltOf(nullifier);
  const known = concatBytes(
    ownMark(ownMarkKey(ovk), salt),
    ...main.map(({ key }, slot) => noteCheck(key, salt, slot)),
    Uint8Array.of(MARK_KINDS.indexOf(kind)),
  );
  const spare = last.length - NOTE_PART_END - CHECKSUM_BYTES - known.length;
  const rest = concatBytes(known, randomBytes(spare));
  const sum = checksum(nullifier, main[0]!.ciphertext.subarray(0, EPK_BYTES), rest);
  return [
    ...main.map(({ ciphertext }) => ciphertext),
    concatBytes(last.subarray(0, NOTE_PART_END), sum, rest),
  ];
}

/** The marks of a transaction with these ciphertexts; undefined when it was made without, or by a later version. */
export function readMarks(
  nullifier: bigint,
  ciphertexts: readonly Uint8Array[],
): Marks | undefined {
  const area = ciphertexts[MAIN_OUTPUTS]!.subarray(NOTE_PART_END);
  const sum = checksum(
    nullifier,
    ciphertexts[0]!.subarray(0, EPK_BYTES),
    area.subarray(CHECKSUM_BYTES),
  );
  const kind = MARK_KINDS[area[KIND_AT]!];
  if (kind === undefined || !bytesEqual(sum, area.subarray(0, CHECKSUM_BYTES))) return undefined;
  return {
    own: area.slice(OWN_AT, CHECKS_AT),
    checks: Array.from({ length: MAIN_OUTPUTS }, (_, i) =>
      area.slice(CHECKS_AT + i * CHECK_BYTES, CHECKS_AT + (i + 1) * CHECK_BYTES),
    ),
    kind,
  };
}
