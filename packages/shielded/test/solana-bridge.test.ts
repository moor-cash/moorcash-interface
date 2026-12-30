import { ed25519 } from '@noble/curves/ed25519';
import { readFileSync } from 'node:fs';
import { hexToBytes, toHex, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';

import {
  BRIDGE_PROGRAM,
  CANCEL_LAMPORTS,
  SYSTEM_PROGRAM,
  bridgeOrderAccount,
  bridgeOrderState,
  cancelMessage,
  fromBase58,
  lookupTables,
  tableAddresses,
  transactionBytes,
} from '../src/solana/index';

/** A cancellation as the bridge's server writes it (2026-12-31), with this test's own order, key and address in it. */
const SERVED = hexToBytes(
  `0x${readFileSync(new URL('fixtures/bridge-cancel.txt', import.meta.url), 'utf8').trim()}`,
);
const orderId: Hex = `0x${'ab'.repeat(32)}`;
const orderKey = toHex(ed25519.getPublicKey(new Uint8Array(32).fill(9)));
const refundTo: Hex = '0x00000000000000000000000000000000000000a1';
const payer = toHex(ed25519.getPublicKey(new Uint8Array(32).fill(3)));
const blockhash = new Uint8Array(32).fill(5);
const [TABLE] = lookupTables(SERVED);
const made = (i: number): Hex => toHex(i + 1, { size: 32 });
/** The bridge's table, with made-up addresses in it. */
const table = Array.from({ length: 64 }, (_, i) => made(i));
const terms = {
  transaction: SERVED,
  orderId,
  orderKey,
  refundTo,
  payer,
  blockhash,
  tables: new Map([[TABLE!, table]]),
};

/** Every call with its accounts by name; those of a lookup table by their place in it. */
function read(message: Uint8Array) {
  let at = 1;
  const [signers, , readonly] = message.subarray(at, (at += 3));
  const keys = Array.from({ length: message[at++]! }, () =>
    toHex(message.subarray(at, (at += 32))),
  );
  const hash = message.subarray(at, (at += 32));
  const name = (i: number) => keys[i] ?? `table ${i - keys.length}`;
  const length = () => {
    const low = message[at++]!;
    return low < 0x80 ? low : (low & 0x7f) | (message[at++]! << 7);
  };
  const part = () => {
    const size = length();
    return message.subarray(at, (at += size));
  };
  const calls = Array.from({ length: message[at++]! }, () => ({
    program: name(message[at++]!),
    accounts: [...part()].map(name),
    data: toHex(part()),
  }));
  return { signers, readonly, keys, hash, calls, tables: toHex(message.subarray(at)) };
}
const served = read(SERVED.subarray(65));
const changed = (from: Hex, to: Hex) => {
  const text = toHex(SERVED);
  expect(text).toContain(from.slice(2));
  return { ...terms, transaction: hexToBytes(text.replace(from.slice(2), to.slice(2)) as Hex) };
};
const REFUSED = 'something other than this cancellation';

describe('cancelling an order at the bridge', () => {
  it('lets a wallet pay for what the order’s own key signs', () => {
    const message = cancelMessage(terms);
    const own = read(message);
    expect(own.signers).toBe(2);
    expect(own.keys.slice(0, 2)).toEqual([payer, orderKey]);
    expect(own.keys.at(-1)).toBe(SYSTEM_PROGRAM);
    expect(own.readonly).toBe(served.readonly! + 1);
    expect(own.hash).toEqual(blockhash);
    const [transfer] = own.calls.splice(
      own.calls.findIndex((c) => c.program === SYSTEM_PROGRAM),
      1,
    );
    expect(transfer!.accounts).toEqual([payer, orderKey]);
    expect(BigInt(`0x${transfer!.data.slice(10).match(/../g)!.reverse().join('')}`)).toBe(
      CANCEL_LAMPORTS,
    );
    expect(own.calls).toEqual(served.calls);
    expect(own.tables).toBe(served.tables);
    expect(transactionBytes(message)).toBeLessThanOrEqual(1_232);
  });

  it('takes the system program out of the bridge’s table, since it calls it', () => {
    // One list of places it writes to and one it only reads, each after its length. This is the second of the latter.
    const at = SERVED.length - 9;
    const systemAt = SERVED[at]!;
    const withSystem = table.with(systemAt, SYSTEM_PROGRAM);
    const message = cancelMessage({ ...terms, tables: new Map([[TABLE!, withSystem]]) });
    const own = read(message);
    expect(own.keys).toEqual([payer, ...served.keys, SYSTEM_PROGRAM]);
    expect([...message.subarray(-10)]).toEqual([
      9,
      ...[...SERVED.subarray(-10)].filter((place) => place !== systemAt),
    ]);
    const [transfer, ...rest] = own.calls;
    expect(transfer).toMatchObject({ program: SYSTEM_PROGRAM, accounts: [payer, orderKey] });
    // Seven places it writes to, then those it reads: the second of them is number 8, and the ones after it move up.
    const renamed = (name: string) => {
      const place = Number(/^table (\d+)$/.exec(name)?.[1] ?? -1);
      if (place === 8) return SYSTEM_PROGRAM;
      return place > 8 ? `table ${place - 1}` : name;
    };
    expect(rest).toEqual(served.calls.map((c) => ({ ...c, accounts: c.accounts.map(renamed) })));
  });

  it('is not signed when a table is missing, too short, or has the wallet in it', () => {
    for (const listed of [[], table.slice(0, 2), table.map(() => payer)])
      expect(() => cancelMessage({ ...terms, tables: new Map([[TABLE!, listed]]) })).toThrow(
        REFUSED,
      );
    expect(() => cancelMessage({ ...terms, tables: new Map() })).toThrow(REFUSED);
  });

  it('reads a table as the chain keeps it', () => {
    const data = new Uint8Array(56 + 64).fill(7, 56, 88).fill(8, 88);
    expect(tableAddresses(data)).toEqual([`0x${'07'.repeat(32)}`, `0x${'08'.repeat(32)}`]);
    expect(tableAddresses(new Uint8Array(10))).toEqual([]);
  });

  it.each<[string, Hex, Hex]>([
    ['lowers what the order asks for instead', '0x5f81edf00831df84', '0x0102030405060708'],
    [
      'is for another order',
      `0x28c80b44d62db5ac${'ab'.repeat(32)}`,
      `0x28c80b44d62db5ac${'cd'.repeat(32)}`,
    ],
    [
      'sends the money elsewhere',
      `${`0x${'ab'.repeat(32)}`}14000000${refundTo.slice(2)}` as Hex,
      `${`0x${'ab'.repeat(32)}`}14000000${'00'.repeat(19)}a2` as Hex,
    ],
    [
      'calls another program',
      fromBase58('dst5MGcFPoBeREFAA5E3tU5ij8m5uVYwkzkSAbsLbNo'),
      `0x${'44'.repeat(32)}`,
    ],
    [
      'acts on another order’s account',
      bridgeOrderAccount(`0x${'ab'.repeat(32)}`),
      `0x${'45'.repeat(32)}`,
    ],
    [
      'takes a fortune for its place in the block',
      '0x090350c3000000000000',
      '0x090350c3000000ff0000',
    ],
    ['counts on the wallet that pays', bridgeOrderAccount(`0x${'ab'.repeat(32)}`), payer],
  ])('is not signed when it %s', (_, from, to) => {
    expect(() => cancelMessage(changed(from, to))).toThrow(REFUSED);
  });

  it('is not signed when it is no transaction at all', () => {
    for (const transaction of [new Uint8Array(), SERVED.subarray(0, 300), new Uint8Array(900)])
      expect(() => cancelMessage({ ...terms, transaction })).toThrow(REFUSED);
    expect(() => cancelMessage({ ...terms, orderKey: payer, payer: orderKey })).toThrow(REFUSED);
  });
});

describe('what Solana says about an order', () => {
  const account = (state: number) => ({
    owner: BRIDGE_PROGRAM,
    data: hexToBytes(`0x2aa95a78469f6f77${toHex(state, { size: 1 }).slice(2)}${'00'.repeat(97)}`),
  });
  it('is read from the bridge’s own account for it', () => {
    expect([4, 1, 2, 3, 9].map((s) => bridgeOrderState(account(s)))).toEqual([
      'delivered',
      'delivered',
      'cancelled',
      'cancelled',
      null,
    ]);
    expect(bridgeOrderState(null)).toBeNull();
    expect(bridgeOrderState({ ...account(4), owner: SYSTEM_PROGRAM })).toBeNull();
    expect(bridgeOrderState({ ...account(4), data: new Uint8Array(106) })).toBeNull();
  });
});
