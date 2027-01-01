import { toHex } from '../bytes';
import { COMPUTE_BUDGET_PROGRAM } from './address';
import type { SolanaAddress } from './address';
import { Reader } from './layout';
import type { Instruction, MessageLimits } from './message';

/** The accounts of one instruction, each with what the transaction as a whole lets a program do with it. */
export interface ReadInstruction extends Instruction {
  accounts: readonly { address: SolanaAddress; signer: boolean; writable: boolean }[];
}

export interface ReadMessage {
  /** The first one pays. */
  signers: SolanaAddress[];
  blockhash: Uint8Array;
  limits: MessageLimits;
  /** Without the ones that only set limits. */
  instructions: ReadInstruction[];
}

const V1 = 0x81;
const LIMIT = { units: 2, price: 3, loaded: 4 } as const;
const PRICE_UNITS = 1_000_000n;

const compact = (read: Reader): number => {
  const first = read.u8();
  return first < 0x80 ? first : (first & 0x7f) | (read.u8() << 7);
};
const u16 = (read: Reader) => read.u8() | (read.u8() << 8);
const listed = <T>(length: number, item: () => T): T[] => Array.from({ length }, item);

/**
 * Reads the signed part of a transaction somebody else wrote, so that whoever is asked to sign it as well knows all of
 * it. One that takes addresses from a table is refused: what stands in the table can change.
 */
export function readMessage(message: Uint8Array): ReadMessage {
  const read = new Reader(message);
  const first = read.u8();
  if (first >= 0x80 && first !== V1) throw new Error('a transaction with a table is not read');
  return first === V1 ? readLarge(read) : readSmall(read, first);
}

interface Header {
  signers: number;
  readonlySigners: number;
  readonlyOthers: number;
}
type Raw = { program: number; accounts: Uint8Array; data: Uint8Array };

function readSmall(read: Reader, signers: number): ReadMessage {
  const header = { signers, readonlySigners: read.u8(), readonlyOthers: read.u8() };
  const keys = listed(compact(read), () => toHex(read.take(32)));
  const blockhash = read.take(32);
  const raw = listed(compact(read), () => ({
    program: read.u8(),
    accounts: read.take(compact(read)),
    data: read.take(compact(read)),
  }));
  const all = named(read, header, keys, raw);
  return {
    signers: keys.slice(0, signers),
    blockhash,
    limits: limitsOf(all.filter((i) => i.program === COMPUTE_BUDGET_PROGRAM)),
    instructions: all.filter((i) => i.program !== COMPUTE_BUDGET_PROGRAM),
  };
}

function readLarge(read: Reader): ReadMessage {
  const header = { signers: read.u8(), readonlySigners: read.u8(), readonlyOthers: read.u8() };
  const mask = read.u32();
  const blockhash = read.take(32);
  const [count, size] = [read.u8(), read.u8()];
  const keys = listed(size, () => toHex(read.take(32)));
  const priced = mask & 0b11;
  // Anything else in the mask is a limit this reader does not know.
  if (mask >> 4 || (priced !== 0 && priced !== 0b11) || !(mask & 0b100)) {
    throw new Error('the limits of the transaction cannot be read');
  }
  const limits = {
    ...(priced && { priorityFee: read.u64() }),
    units: read.u32(),
    ...(mask & 0b1000 && { loadedBytes: read.u32() }),
  };
  const heads = listed(count, () => ({ program: read.u8(), accounts: read.u8(), data: u16(read) }));
  const raw = heads.map(({ program, accounts, data }) => ({
    program,
    accounts: read.take(accounts),
    data: read.take(data),
  }));
  const instructions = named(read, header, keys, raw);
  return { signers: keys.slice(0, header.signers), blockhash, limits, instructions };
}

function named(
  read: Reader,
  { signers, readonlySigners, readonlyOthers }: Header,
  keys: readonly SolanaAddress[],
  raw: readonly Raw[],
): ReadInstruction[] {
  if (read.rest().length > 0) throw new Error('the transaction goes on after its end');
  if (signers > keys.length || readonlySigners >= signers) {
    throw new Error('the transaction has no account that pays');
  }
  const keyAt = (at: number) => {
    const address = keys[at];
    if (address === undefined) throw new Error('an instruction names an account that is not there');
    return address;
  };
  const metaAt = (at: number) => ({
    address: keyAt(at),
    signer: at < signers,
    writable: at < signers ? at < signers - readonlySigners : at < keys.length - readonlyOthers,
  });
  return raw.map(({ program, accounts, data }) => ({
    program: keyAt(program),
    accounts: Array.from(accounts, metaAt),
    data,
  }));
}

function limitsOf(budget: readonly ReadInstruction[]): MessageLimits {
  const valueOf = (tag: number, large = false) => {
    const found = budget.find(({ data }) => data[0] === tag);
    if (!found) return undefined;
    const read = new Reader(found.data).skip(1);
    return large ? read.u64() : BigInt(read.u32());
  };
  const [units, price] = [valueOf(LIMIT.units), valueOf(LIMIT.price, true)];
  const loaded = valueOf(LIMIT.loaded);
  if (units === undefined) throw new Error('the transaction does not say how much it may compute');
  return {
    units: Number(units),
    ...(price && { priorityFee: (price * units + PRICE_UNITS - 1n) / PRICE_UNITS }),
    ...(loaded && { loadedBytes: Number(loaded) }),
  };
}
