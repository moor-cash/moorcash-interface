import type { Hex } from 'viem';

import { concatBytes, fromHex, toHex } from '../bytes';
import {
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  fromBase58,
  keyBytes,
  programAddress,
} from './address';
import type { SolanaAddress } from './address';
import { compactLength } from './message';
import type { AccountInfo } from './rpc';
import { transferSol } from './tokens';

/**
 * What the bridge's own program on Solana knows about an order (ADR-0058), and how one that nobody fills is cancelled
 * there. Only the order's key can do that, and it holds no SOL, so a wallet pays.
 */
export const BRIDGE_PROGRAM = fromBase58('dst5MGcFPoBeREFAA5E3tU5ij8m5uVYwkzkSAbsLbNo');

/**
 * What the wallet hands to the order's key: 0.0334 SOL is what a real cancellation cost its signer, and an account may
 * not be left with less than its own rent.
 */
export const CANCEL_LAMPORTS = 36_000_000n;
/** The most a cancellation may pay for its place in the block. */
const MAX_PRIORITY_LAMPORTS = 2_000_000n;

const STATE_ACCOUNT = '0x2aa95a78469f6f77';
const CANCEL = '0x5f81edf00831df84';
const PREPARE = '0xb164f4c37e63392b';
const SEND_CANCEL = '0x28c80b44d62db5ac';
const V0_PREFIX = 0x80;

/** Where the program keeps what became of an order. It is there once the order was paid out or cancelled. */
export const bridgeOrderAccount = (orderId: Hex): SolanaAddress =>
  programAddress(BRIDGE_PROGRAM, ['TAKE_ORDER_STATE', fromHex(orderId)]).address;

/** Null while neither has happened, or when the account is not what it should be. */
export function bridgeOrderState(
  account: Pick<AccountInfo, 'owner' | 'data'> | null,
): 'delivered' | 'cancelled' | null {
  if (account?.owner !== BRIDGE_PROGRAM) return null;
  if (toHex(account.data.subarray(0, 8)) !== STATE_ACCOUNT) return null;
  // Fulfilled and on its way to the solver; cancelled and on its way back.
  const state = account.data[8];
  if (state === 4 || state === 1) return 'delivered';
  return state === 2 || state === 3 ? 'cancelled' : null;
}

export interface CancelParams {
  /** As the bridge's server prepared it for the order's own key. */
  transaction: Uint8Array;
  orderId: Hex;
  orderKey: SolanaAddress;
  /** Where the order says a cancelled one's money goes, on the chain it came from. */
  refundTo: Hex;
  /** The wallet that pays. */
  payer: SolanaAddress;
  blockhash: Uint8Array;
  /** What is in the lookup tables it names (`lookupTables`), as the chain has them. */
  tables: ReadonlyMap<SolanaAddress, readonly SolanaAddress[]>;
}

interface Call {
  program: number;
  accounts: Uint8Array;
  data: Uint8Array;
}

const refused = () =>
  new Error('The bridge sent something other than this cancellation, so it was not signed.');

/** Reads a version 0 message, and refuses one that ends early or late. */
function parse(message: Uint8Array) {
  let at = 0;
  const take = (length: number) => {
    if (at + length > message.length) throw refused();
    return message.subarray(at, (at += length));
  };
  const byte = () => take(1)[0]!;
  const length = () => {
    const low = byte();
    return low < 0x80 ? low : (low & 0x7f) | (byte() << 7);
  };
  if (byte() !== V0_PREFIX) throw refused();
  const [signers, readonlySigners, readonly] = take(3);
  const keys = Array.from({ length: length() }, () => toHex(take(32)));
  take(32);
  const calls = Array.from({ length: length() }, (): Call => ({
    program: byte(),
    accounts: take(length()),
    data: take(length()),
  }));
  const lookups = Array.from({ length: length() }, () => ({
    table: toHex(take(32)),
    writable: [...take(length())],
    readonly: [...take(length())],
  }));
  if (at !== message.length) throw refused();
  return { signers, readonlySigners, readonly: readonly!, keys, calls, lookups };
}

/** A version 0 transaction of one signer, taken apart. */
export const messageIn = (transaction: Uint8Array) => {
  if (transaction[0] !== 1) throw refused();
  return parse(transaction.subarray(1 + 64));
};

/** The tables a transaction takes addresses from, for the caller to read. */
export const lookupTables = (transaction: Uint8Array): SolanaAddress[] =>
  messageIn(transaction).lookups.map((l) => l.table);

/** Where the addresses begin in a lookup table's account. */
const TABLE_HEAD = 56;
export const tableAddresses = (data: Uint8Array): SolanaAddress[] =>
  Array.from({ length: Math.floor(Math.max(data.length - TABLE_HEAD, 0) / 32) }, (_, i) =>
    toHex(data.subarray(TABLE_HEAD + 32 * i, TABLE_HEAD + 32 * (i + 1))),
  );

const littleEndian = (bytes: Uint8Array) =>
  bytes.reduceRight((value, byte) => (value << 8n) | BigInt(byte), 0n);

/**
 * The bytes for the wallet and the order's key to sign. The server's transaction is taken apart first: that key can also
 * lower what the order asks for, and the wallet holds more than this costs, so nothing but this order's cancellation may
 * be in it, and nothing in it may name the wallet.
 */
export function cancelMessage(params: CancelParams): Uint8Array {
  const { orderId, orderKey, refundTo, payer, blockhash } = params;
  const { signers, readonlySigners, readonly, keys, calls, lookups } = messageIn(
    params.transaction,
  );
  const named = (kind: 'writable' | 'readonly') =>
    lookups.flatMap((l) => l[kind].map((i) => params.tables.get(l.table)?.[i]));
  const all = [...keys, ...named('writable'), ...named('readonly')];
  if (signers !== 1 || readonlySigners !== 0 || keys[0] !== orderKey) throw refused();
  if (all.includes(undefined) || all.includes(payer)) throw refused();

  const state = bridgeOrderAccount(orderId);
  const seen: Hex[] = [];
  let units = 0n;
  let unitPrice = 0n;
  for (const { program, accounts, data } of calls) {
    if (keys[program] === COMPUTE_BUDGET_PROGRAM) {
      if (data[0] === 2 && data.length === 5) units = littleEndian(data.subarray(1));
      else if (data[0] === 3 && data.length === 9) unitPrice = littleEndian(data.subarray(1));
      else throw refused();
      continue;
    }
    if (keys[program] !== BRIDGE_PROGRAM) throw refused();
    const name = toHex(data.subarray(0, 8));
    seen.push(name);
    if (name === PREPARE && data.length === 8) continue;
    if (keys[accounts[0]!] !== state) throw refused();
    if (name === CANCEL) continue;
    const asked = concatBytes(fromHex(orderId), Uint8Array.of(20, 0, 0, 0), fromHex(refundTo));
    if (name !== SEND_CANCEL || toHex(data.subarray(8, 8 + asked.length)) !== toHex(asked))
      throw refused();
  }
  const once = (name: Hex) => seen.filter((n) => n === name).length === 1;
  if (!once(CANCEL) || !once(SEND_CANCEL)) throw refused();
  if (units * unitPrice > MAX_PRIORITY_LAMPORTS * 1_000_000n) throw refused();

  // The wallet comes first, and the system program after the others. A program that is called may not come from a table,
  // and no address may be there twice, so it is taken out of the table if it is in one.
  const system = all.lastIndexOf(SYSTEM_PROGRAM);
  if (system >= 0 && system < keys.length) throw refused();
  const moved = (i: number) => {
    if (i < keys.length) return i + 1;
    if (all[i] === SYSTEM_PROGRAM) return keys.length + 1;
    return i + 2 - all.slice(keys.length, i).filter((a) => a === SYSTEM_PROGRAM).length;
  };
  const kept = ({ table, writable, readonly }: (typeof lookups)[number]) => {
    const [write, read] = [writable, readonly].map((places) =>
      places.filter((i) => params.tables.get(table)![i] !== SYSTEM_PROGRAM),
    ) as [number[], number[]];
    return concatBytes(
      keyBytes(table),
      ...[write, read].flatMap((places) => [compactLength(places.length), Uint8Array.from(places)]),
    );
  };
  const { data } = transferSol(payer, orderKey, CANCEL_LAMPORTS);
  const gift: Call = { program: keys.length + 1, accounts: Uint8Array.of(0, 1), data };
  const own = [
    gift,
    ...calls.map((c) => ({ ...c, program: moved(c.program), accounts: c.accounts.map(moved) })),
  ];
  return concatBytes(
    Uint8Array.of(V0_PREFIX, 2, 0, readonly + 1),
    compactLength(keys.length + 2),
    ...[payer, ...keys, SYSTEM_PROGRAM].map(keyBytes),
    blockhash,
    compactLength(own.length),
    ...own.map((c) =>
      concatBytes(
        Uint8Array.of(c.program),
        compactLength(c.accounts.length),
        c.accounts,
        compactLength(c.data.length),
        c.data,
      ),
    ),
    compactLength(lookups.length),
    ...lookups.map(kept),
  );
}
