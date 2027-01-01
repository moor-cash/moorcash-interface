import { zeroAddress } from 'viem';

import { concatBytes, toHex } from '../bytes';
import { COMPUTE_BUDGET_PROGRAM, SYSTEM_PROGRAM, keyBytes } from './address';
import type { SolanaAddress } from './address';
import type { LookupTable } from './lookup';

export interface AccountMeta {
  address: SolanaAddress;
  signer?: boolean;
  writable?: boolean;
}

export interface Instruction {
  program: SolanaAddress;
  accounts: readonly AccountMeta[];
  data: Uint8Array;
}

export interface MessageLimits {
  /** Compute units the transaction may use. */
  units: number;
  /** What it pays for a place in the block, in lamports, on top of the fee per signature. */
  priorityFee?: bigint;
  /** Bytes of accounts it may load. */
  loadedBytes?: number;
}

export interface MessageParams {
  payer: SolanaAddress;
  instructions: readonly Instruction[];
  /** A recent block's hash. The transaction can only land in the 150 blocks after it. */
  blockhash: Uint8Array;
  limits: MessageLimits;
}

/** The format every wallet signs. */
export const LEGACY_TRANSACTION_BYTES = 1_232;
/** Version 1 (SIMD-0385), which holds a proof and its encrypted notes. Not every wallet signs it. */
export const LARGE_TRANSACTION_BYTES = 4_096;

const SIGNATURE_BYTES = 64;
const MAX_KEYS = 64;
const V0_PREFIX = 0x80;
const V1_PREFIX = 0x81;

const le = (value: bigint | number, length: number) => {
  const out = new Uint8Array(length);
  let v = BigInt(value);
  for (let i = 0; i < length; i++, v >>= 8n) out[i] = Number(v & 0xffn);
  return out;
};

/** Solana's length prefix: seven bits a byte. */
export function compactLength(length: number): Uint8Array {
  const out: number[] = [];
  let rest = length;
  do {
    out.push((rest & 0x7f) | (rest > 0x7f ? 0x80 : 0));
    rest >>= 7;
  } while (rest > 0);
  return Uint8Array.from(out);
}

interface Compiled {
  keys: SolanaAddress[];
  /** Places in the table of what is taken from it, instead of being among `keys`. */
  looked: { writable: number[]; readonly: number[] };
  header: Uint8Array;
  instructions: { program: number; accounts: Uint8Array; data: Uint8Array }[];
}

/** The library writes the all-zero address the short way, as on every chain; as an account it is the system program. */
const accountOf = (address: SolanaAddress) => (address === zeroAddress ? SYSTEM_PROGRAM : address);

/**
 * Every address once, in the order the format asks for: signers first, the writable ones first among each kind. Within
 * a kind they are sorted, as Solana's own tools do it, so that the order says nothing about who built the transaction.
 */
function compile(
  payer: SolanaAddress,
  instructions: readonly Instruction[],
  table: readonly SolanaAddress[] = [],
): Compiled {
  const seen = new Map<SolanaAddress, { signer: boolean; writable: boolean }>();
  const payerKey = accountOf(payer);
  const add = ({ address: named, signer = false, writable = false }: AccountMeta) => {
    const address = accountOf(named);
    const known = seen.get(address);
    seen.set(address, {
      signer: signer || (known?.signer ?? false),
      writable: writable || (known?.writable ?? false),
    });
  };
  add({ address: payerKey, signer: true, writable: true });
  for (const { program, accounts } of instructions) {
    accounts.forEach(add);
    add({ address: program });
  }
  const kind = (signer: boolean, writable: boolean) =>
    [...seen]
      .filter(([, k]) => k.signer === signer && k.writable === writable)
      .map(([address]) => address)
      .sort((a, b) => (a === payerKey ? -1 : b === payerKey ? 1 : a < b ? -1 : 1));
  if (seen.size > MAX_KEYS)
    throw new RangeError(`a transaction names ${MAX_KEYS} accounts at most`);
  // Signers and the programs called have to be in the transaction itself.
  const called = new Set(instructions.map(({ program }) => accountOf(program)));
  const place = new Map(table.map((key, i) => [accountOf(key), i]));
  const isLooked = (key: SolanaAddress) => place.has(key) && !called.has(key);
  const [writable, readonly] = [kind(false, true), kind(false, false)];
  const looked = { writable: writable.filter(isLooked), readonly: readonly.filter(isLooked) };
  const groups = [
    kind(true, true),
    kind(true, false),
    writable.filter((key) => !isLooked(key)),
    readonly.filter((key) => !isLooked(key)),
  ] as const;
  const keys = groups.flat();
  const at = new Map([...keys, ...looked.writable, ...looked.readonly].map((key, i) => [key, i]));
  const places = (from: SolanaAddress[]) => from.map((key) => place.get(key)!);
  return {
    keys,
    looked: { writable: places(looked.writable), readonly: places(looked.readonly) },
    header: Uint8Array.of(groups[0].length + groups[1].length, groups[1].length, groups[3].length),
    instructions: instructions.map(({ program, accounts, data }) => ({
      program: at.get(accountOf(program))!,
      accounts: Uint8Array.from(accounts, (a) => at.get(accountOf(a.address))!),
      data,
    })),
  };
}

function budget({ units, priorityFee, loadedBytes }: MessageLimits): Instruction[] {
  const instruction = (data: Uint8Array): Instruction => ({
    program: COMPUTE_BUDGET_PROGRAM,
    accounts: [],
    data,
  });
  return [
    instruction(concatBytes(Uint8Array.of(2), le(units, 4))),
    // This format prices each unit, in millionths of a lamport.
    ...(priorityFee
      ? [
          instruction(
            concatBytes(Uint8Array.of(3), le((priorityFee * 1_000_000n) / BigInt(units), 8)),
          ),
        ]
      : []),
    ...(loadedBytes ? [instruction(concatBytes(Uint8Array.of(4), le(loadedBytes, 4)))] : []),
  ];
}

/** What the two older formats have in common. */
const smallMessage = (
  { keys, header, instructions: compiled }: Compiled,
  blockhash: Uint8Array,
): Uint8Array =>
  concatBytes(
    header,
    compactLength(keys.length),
    ...keys.map(keyBytes),
    blockhash,
    compactLength(compiled.length),
    ...compiled.map((i) =>
      concatBytes(
        Uint8Array.of(i.program),
        compactLength(i.accounts.length),
        i.accounts,
        compactLength(i.data.length),
        i.data,
      ),
    ),
  );

/** The bytes that are signed, in the format every wallet knows. */
export const legacyMessage = ({
  payer,
  instructions,
  blockhash,
  limits,
}: MessageParams): Uint8Array =>
  smallMessage(compile(payer, [...budget(limits), ...instructions]), blockhash);

/** The same for a version 0 transaction, which takes from `table` every address it can. */
export function tableMessage({
  payer,
  instructions,
  blockhash,
  limits,
  table,
}: MessageParams & { table: LookupTable }): Uint8Array {
  const compiled = compile(payer, [...budget(limits), ...instructions], table.addresses);
  const { writable, readonly } = compiled.looked;
  const taken = writable.length + readonly.length > 0;
  return concatBytes(
    Uint8Array.of(V0_PREFIX),
    smallMessage(compiled, blockhash),
    compactLength(taken ? 1 : 0),
    ...(taken
      ? [
          keyBytes(table.address),
          ...[writable, readonly].flatMap((at) => [compactLength(at.length), Uint8Array.from(at)]),
        ]
      : []),
  );
}

/** The bytes that are signed for a version 1 transaction. */
export function largeMessage({
  payer,
  instructions,
  blockhash,
  limits,
}: MessageParams): Uint8Array {
  const { keys, header, instructions: compiled } = compile(payer, instructions);
  const { units, priorityFee, loadedBytes } = limits;
  const mask = (priorityFee ? 0b11 : 0) | 0b100 | (loadedBytes ? 0b1000 : 0);
  return concatBytes(
    Uint8Array.of(V1_PREFIX),
    header,
    le(mask, 4),
    blockhash,
    Uint8Array.of(compiled.length, keys.length),
    ...keys.map(keyBytes),
    ...(priorityFee ? [le(priorityFee, 8)] : []),
    le(units, 4),
    ...(loadedBytes ? [le(loadedBytes, 4)] : []),
    ...compiled.map((i) =>
      concatBytes(Uint8Array.of(i.program, i.accounts.length), le(i.data.length, 2)),
    ),
    ...compiled.map((i) => concatBytes(i.accounts, i.data)),
  );
}

export const isLarge = (message: Uint8Array) => message[0] === V1_PREFIX;

/** A signed transaction as nodes take it: the format of the two puts the signatures at opposite ends. */
export function signedTransaction(
  message: Uint8Array,
  signatures: readonly Uint8Array[],
): Uint8Array {
  const bytes = isLarge(message)
    ? concatBytes(message, ...signatures)
    : concatBytes(compactLength(signatures.length), ...signatures, message);
  const limit = isLarge(message) ? LARGE_TRANSACTION_BYTES : LEGACY_TRANSACTION_BYTES;
  if (bytes.length > limit) {
    throw new RangeError(`the transaction has ${bytes.length} bytes, more than ${limit}`);
  }
  return bytes;
}

/** How many bytes the transaction will have once every signer has signed. */
export function transactionBytes(message: Uint8Array): number {
  const signers = message[isLarge(message) || message[0] === V0_PREFIX ? 1 : 0]!;
  return message.length + SIGNATURE_BYTES * signers + (isLarge(message) ? 0 : 1);
}

/** The first signature of a transaction, which is its id. */
export function firstSignature(transaction: Uint8Array): Uint8Array {
  if (!isLarge(transaction)) return transaction.slice(1, 1 + SIGNATURE_BYTES);
  return transaction
    .slice(transaction.length - SIGNATURE_BYTES * transaction[1]!)
    .slice(0, SIGNATURE_BYTES);
}

/** The signed part of a transaction somebody handed over, to compare with what was asked for. */
export function messageOf(transaction: Uint8Array): Uint8Array {
  if (isLarge(transaction)) {
    return transaction.slice(0, transaction.length - SIGNATURE_BYTES * transaction[1]!);
  }
  return transaction.slice(1 + SIGNATURE_BYTES * transaction[0]!);
}

/**
 * The addresses a transaction names itself, in the order its instructions count them. Those that a version 0 transaction
 * takes from lookup tables come after them; the node lists them apart.
 */
/** Who signed it; the first one pays. */
export function signersOf(transaction: Uint8Array): SolanaAddress[] {
  const message = messageOf(transaction);
  const isSmall = !isLarge(message) && message[0] !== V0_PREFIX;
  return accountKeys(transaction).slice(0, message[isSmall ? 0 : 1]);
}

export function accountKeys(transaction: Uint8Array): SolanaAddress[] {
  const message = messageOf(transaction);
  let at = 3;
  if (isLarge(message)) at = 1 + 3 + 4 + 32 + 1;
  else if (message[0] === V0_PREFIX) at = 1 + 3;
  let count = message[at++]!;
  if (count >= 0x80) count = (count & 0x7f) | (message[at++]! << 7);
  return Array.from({ length: count }, (_, i) =>
    toHex(message.slice(at + 32 * i, at + 32 * (i + 1))),
  );
}
