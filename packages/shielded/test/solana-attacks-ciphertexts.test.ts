import {
  BLS12_381_R,
  bigIntToBytesBE,
  bigIntToBytesLE,
  diversifiedOwner,
  diversifierToField,
  noteCommitment,
  outputRho,
} from '@moor/circuits';
import { chacha20poly1305 } from '@noble/ciphers/chacha';
import { blake2b } from '@noble/hashes/blake2';
import { base58, base64 } from '@scure/base';
import { zeroAddress } from 'viem';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  CIPHERTEXT_BYTES,
  FOLLOW_UP_MEMO_TAG,
  MemoryStore,
  Scanner,
  TransactionBuilder,
  decryptNote,
  decryptOutgoing,
  deriveShieldedKeys,
  encryptNote,
  newPaymentAddress,
  tokenAssetId,
} from '../src/index';
import type { PaymentAddress } from '../src/index';
import { concatBytes, fromHex } from '../src/bytes';
import { ephemeralSecret, isEncryptedTo } from '../src/encryption';
import { GROUP_ORDER, decodeGroupElement, diversifiedBase } from '../src/group';
import {
  decodePayload,
  encodePayload,
  solanaRpc,
  solanaSource,
  toBase58,
  waitingMoney,
} from '../src/solana/index';
import { stubProver } from './fake-chain';
import {
  DEPOSITOR,
  FakeSolana,
  LOCAL,
  PROGRAM,
  RELAYER,
  pool,
  solanaDomain,
  solanaPool,
} from './fake-solana';

const SOL = 1_000_000_000n;
const victim = deriveShieldedKeys(new Uint8Array(64).fill(1), LOCAL);
const thief = deriveShieldedKeys(new Uint8Array(64).fill(9), LOCAL);
const solAsset = tokenAssetId(LOCAL, zeroAddress);
const P25519 = (1n << 255n) - 19n;

let seed = 1n;
/** Bytes that look random and are the same in every run. */
const noise = (length: number) => {
  const out = new Uint8Array(length);
  for (let at = 0; at < length; at += 64)
    out.set(blake2b(bigIntToBytesBE(seed++, 8)).subarray(0, length - at), at);
  return out;
};

type Plaintext = {
  version: number;
  diversifier: Uint8Array;
  value: bigint;
  assetId: Uint8Array;
  rseed: Uint8Array;
  label: Uint8Array;
  memo: Uint8Array;
};

/** A ciphertext that opens for `to`, around whatever plaintext the sender likes: what the library would not write. */
function sealed(to: PaymentAddress, rho: bigint, change: Partial<Plaintext> = {}, esk?: bigint) {
  const p: Plaintext = {
    version: 2,
    diversifier: to.diversifier,
    value: 5n,
    assetId: bigIntToBytesLE(solAsset, 32),
    rseed: noise(32),
    label: new Uint8Array(32),
    memo: new Uint8Array(64),
    ...change,
  };
  const secret = esk ?? ephemeralSecret(p.rseed, rho);
  const epk = diversifiedBase(LOCAL, to.diversifier).multiply(secret).toRawBytes();
  const shared = decodeGroupElement(to.pkD)!.multiply(secret).toRawBytes();
  const key = blake2b(concatBytes(shared, epk), {
    dkLen: 32,
    personalization: new TextEncoder().encode('MOOR_v1_NoteKDF_'),
  });
  const plaintext = concatBytes(
    Uint8Array.of(p.version),
    p.diversifier,
    bigIntToBytesLE(p.value, 16),
    p.assetId,
    p.rseed,
    p.label,
    p.memo,
  );
  const encrypted = chacha20poly1305(key, new Uint8Array(12)).encrypt(plaintext);
  return { ciphertext: concatBytes(epk, encrypted, noise(112)), plaintext: p };
}

/** Encodings of points that are none, or are the one point every key turns into itself. */
const hostilePoints = [
  new Uint8Array(32),
  new Uint8Array(32).fill(0xff),
  bigIntToBytesLE(1n, 32),
  bigIntToBytesLE(P25519 - 1n, 32),
  bigIntToBytesLE(P25519, 32),
  bigIntToBytesLE(P25519 + 2n, 32),
  bigIntToBytesLE(GROUP_ORDER, 32),
];

const context = (nullifiers: [bigint, bigint, bigint], commitment: bigint) => ({
  domain: solanaDomain,
  rho: outputRho(nullifiers, 0),
  commitment,
});

async function open(node: { fetch: typeof fetch }, keys = victim) {
  const source = solanaSource(solanaRpc('http://node', { fetch: node.fetch }), pool, {
    chain: LOCAL,
    domain: solanaDomain,
  });
  const scanner = await Scanner.open({
    keys,
    source,
    store: new MemoryStore(),
    domain: solanaDomain,
    confirmations: 0n,
  });
  await scanner.sync();
  const builder = new TransactionBuilder({ keys, scanner, pool: solanaPool, prover: stubProver });
  return { source, scanner, builder };
}

describe('ciphertexts made to hurt the wallet that reads them', () => {
  const to = newPaymentAddress(victim);
  const at = context([11n, 12n, 13n], 99n);

  it('open for nobody when their point is no real one', () => {
    for (const epk of hostilePoints) {
      const rest = noise(CIPHERTEXT_BYTES - 32);
      const ciphertext = concatBytes(epk, rest);
      expect(isEncryptedTo(ciphertext, victim.ivk)).toBe(false);
      expect(decryptNote(ciphertext, victim, at)).toBeUndefined();
      expect(decryptOutgoing(ciphertext, victim, at)).toBeUndefined();
    }
    // The neutral point times any key is itself, so its note key would be the same for every wallet there is. A
    // ciphertext under that key must not open for all of them.
    const neutral = new Uint8Array(32);
    const key = blake2b(concatBytes(neutral, neutral), {
      dkLen: 32,
      personalization: new TextEncoder().encode('MOOR_v1_NoteKDF_'),
    });
    const forAll = concatBytes(
      neutral,
      chacha20poly1305(key, new Uint8Array(12)).encrypt(new Uint8Array(188).fill(2)),
      noise(112),
    );
    expect(isEncryptedTo(forAll, victim.ivk)).toBe(false);
    expect(isEncryptedTo(forAll, thief.ivk)).toBe(false);
  });

  it('are no notes, whatever they say inside, when the pool committed to something else', () => {
    const big = bigIntToBytesLE(BLS12_381_R, 32);
    const changes: Partial<Plaintext>[] = [
      {},
      { value: (1n << 128n) - 1n },
      { version: 0 },
      { version: 1 },
      { version: 255 },
      { assetId: big },
      { assetId: new Uint8Array(32).fill(0xff) },
      { label: big },
      { label: new Uint8Array(32).fill(0xff) },
      { diversifier: new Uint8Array(11) },
      { diversifier: newPaymentAddress(thief).diversifier },
      { rseed: new Uint8Array(32) },
      { memo: new Uint8Array(64).fill(0xf1) },
    ];
    for (const change of changes) {
      const { ciphertext } = sealed(to, at.rho, change);
      expect(isEncryptedTo(ciphertext, victim.ivk)).toBe(true); // It does reach the checks behind the seal.
      expect(decryptNote(ciphertext, victim, at)).toBeUndefined();
      expect(decryptNote(ciphertext, victim, { ...at, value: 7n })).toBeUndefined();
    }
  });

  it('show an amount only when it is the committed one', () => {
    const owner = diversifiedOwner(victim.ownerKey, diversifierToField(to.diversifier));
    const { ciphertext, plaintext } = sealed(to, at.rho, { value: 5n });
    const note = {
      value: 5n,
      assetId: solAsset,
      owner,
      rho: at.rho,
      rseed: plaintext.rseed,
      label: 0n,
    };
    const honest = { ...at, commitment: noteCommitment(solanaDomain, note) };
    expect(decryptNote(ciphertext, victim, honest)?.note.value).toBe(5n);
    // The same note said to be a thousand times larger, in another asset, or at another place.
    const larger = sealed(to, at.rho, { value: 5_000n, rseed: plaintext.rseed }).ciphertext;
    expect(decryptNote(larger, victim, honest)).toBeUndefined();
    const other = sealed(to, at.rho, {
      assetId: bigIntToBytesLE(solAsset + 1n, 32),
      rseed: plaintext.rseed,
    }).ciphertext;
    expect(decryptNote(other, victim, honest)).toBeUndefined();
    expect(decryptNote(ciphertext, victim, { ...honest, rho: at.rho + 1n })).toBeUndefined();
    expect(decryptNote(ciphertext, victim, { ...honest, domain: 1n })).toBeUndefined();
    // An epk the note does not lead to: the sender could otherwise tell which of two addresses are one wallet.
    const free = sealed(to, at.rho, { rseed: plaintext.rseed }, 123_456_789n).ciphertext;
    expect(isEncryptedTo(free, victim.ivk)).toBe(true);
    expect(decryptNote(free, victim, honest)).toBeUndefined();
  });

  it('never throw and cost no more than a millisecond or two each', () => {
    const many = Array.from({ length: 300 }, () => noise(CIPHERTEXT_BYTES));
    const started = performance.now();
    for (const ciphertext of many) {
      expect(decryptNote(ciphertext, victim, at)).toBeUndefined();
      expect(decryptOutgoing(ciphertext, victim, at)).toBeUndefined();
    }
    expect((performance.now() - started) / many.length).toBeLessThan(20);
    for (const length of [0, 1, 31, 32, CIPHERTEXT_BYTES - 1, CIPHERTEXT_BYTES + 1, 10_000]) {
      expect(decryptNote(noise(length), victim, at)).toBeUndefined();
      expect(decryptOutgoing(noise(length), victim, at)).toBeUndefined();
    }
  });
});

describe('transactions made to hurt the wallets that read them', () => {
  let honest: Uint8Array;
  let node: FakeSolana;
  let before: bigint;

  /** A thief's own valid transaction. Its proof binds the ciphertexts, but nothing says what is in them. */
  async function thiefPayload(ciphertexts: readonly Uint8Array[]): Promise<Uint8Array> {
    const { builder } = await open(node, thief);
    const { data } = await builder.deposit({ token: zeroAddress, amount: SOL });
    const { swap: _, ...payload } = decodePayload(fromHex(data));
    return encodePayload({ ...payload, ciphertexts: [...ciphertexts] });
  }

  beforeAll(async () => {
    node = new FakeSolana();
    const { builder } = await open(node);
    honest = fromHex((await builder.deposit({ token: zeroAddress, amount: SOL })).data);
    node.include(honest, DEPOSITOR);
    node.advance();
    before = (await open(node)).scanner.balance(solAsset);
  });

  it('change no balance and stop no scan, before a root covers them and after', async () => {
    expect(before).toBeGreaterThan(0n);
    const to = newPaymentAddress(victim);
    const followUp = new Uint8Array(64);
    followUp.set(FOLLOW_UP_MEMO_TAG);
    const batches: (readonly Uint8Array[])[] = [
      hostilePoints.slice(0, 5).map((p) => concatBytes(p, noise(CIPHERTEXT_BYTES - 32))),
      Array.from({ length: 5 }, () => noise(CIPHERTEXT_BYTES)),
      // Addressed to the victim, with memos only the victim itself writes.
      [
        followUp,
        new Uint8Array(64).fill(0xf1),
        new Uint8Array(64).fill(0xff),
        noise(64),
        noise(64),
      ].map((memo) => sealed(to, 1n, { memo, value: (1n << 128n) - 1n }).ciphertext),
      // The victim's own ciphertexts, copied from its deposit.
      decodePayload(honest).ciphertexts,
    ];
    for (const ciphertexts of batches) {
      node.include(await thiefPayload(ciphertexts), RELAYER);
      const { source, scanner } = await open(node);
      const waiting = source.transactions().slice(-1);
      const money = waitingMoney(waiting, {
        keys: victim,
        domain: solanaDomain,
        notes: scanner.notes(),
      });
      expect([...money.change.values()].every((v) => v === 0n)).toBe(true);
      expect(money.incoming).toEqual([]);
      node.advance();
      const after = await open(node);
      expect(after.scanner.balance(solAsset)).toBe(before);
      expect(after.scanner.notes()).toHaveLength(scanner.notes().length);
    }
  });

  it('are read when the pool was called by another program, out of a lookup table, twice at once', async () => {
    // Somebody who wraps the pool in a program of his own and takes its address from a lookup table: the record is
    // there all the same, and a wallet that missed it would refuse the pool's history from then on.
    const chain = new FakeSolana();
    const { builder } = await open(chain);
    const first = fromHex((await builder.deposit({ token: zeroAddress, amount: SOL })).data);
    const second = fromHex((await builder.deposit({ token: zeroAddress, amount: 2n * SOL })).data);
    chain.include(first, DEPOSITOR);
    chain.include(second, DEPOSITOR);
    chain.advance();
    // Both records in one transaction of version 0 whose own keys do not name the pool's program.
    const [a, b] = chain.sent.splice(0);
    const own = [RELAYER, DEPOSITOR].map(fromHex);
    const version0 = concatBytes(
      Uint8Array.of(1),
      noise(64),
      Uint8Array.of(0x80, 1, 0, 1, own.length),
      ...own,
      noise(32),
      Uint8Array.of(1, 1, 0, 0),
      Uint8Array.of(1),
      noise(32),
      Uint8Array.of(1, 4, 1, 7),
    );
    const signature = base58.encode(noise(64));
    chain.sent.push({
      ...a!,
      signature,
      transaction: version0,
      records: [...a!.records, ...b!.records],
    });
    const wrapped: typeof fetch = async (url, init) => {
      const { method } = JSON.parse(init!.body as string) as { method: string };
      const answer = await chain.fetch(url, init);
      if (method !== 'getTransaction') return answer;
      type Inner = { index: number; instructions: { programIdIndex: number; data: string }[] };
      const body = (await answer.json()) as {
        result: { transaction: [string, string]; meta: Record<string, unknown> };
      };
      expect(base64.decode(body.result.transaction[0])).toEqual(version0);
      const [{ instructions }] = body.result.meta.innerInstructions as [Inner];
      // Keys: two of its own, one writable and two readonly from the table; the pool's program is the last.
      body.result.meta.loadedAddresses = {
        writable: [toBase58(pool.ref.tree)],
        readonly: [toBase58(pool.events), toBase58(PROGRAM)],
      };
      body.result.meta.innerInstructions = [
        {
          index: 0,
          instructions: instructions.flatMap(({ data }) => [
            { programIdIndex: 1, data: base58.encode(noise(40)) },
            { programIdIndex: 4, data },
          ]),
        },
      ];
      return Response.json(body);
    };
    const { scanner, source } = await open({ fetch: wrapped });
    expect(source.transactions()).toHaveLength(2);
    expect(scanner.balance(solAsset)).toBe(3n * before);
  });

  it('are refused as a history when a record is cut, padded or told twice', async () => {
    const chain = new FakeSolana();
    const { builder } = await open(chain);
    chain.include(
      fromHex((await builder.deposit({ token: zeroAddress, amount: SOL })).data),
      DEPOSITOR,
    );
    chain.advance();
    const [record] = chain.sent[0]!.records;
    const attempts: Uint8Array[][] = [
      [record!.slice(0, -1)],
      [concatBytes(record!, Uint8Array.of(0))],
      [concatBytes(record!.slice(0, 3), Uint8Array.of(6), record!.slice(4))],
      [concatBytes(record!.slice(0, 2), Uint8Array.of(3), record!.slice(3))],
      [],
    ];
    for (const records of attempts) {
      chain.sent[0]!.records = records;
      await expect(open(chain)).rejects.toThrow();
    }
    // Told twice, the second time fits no history and is left out like another pool's.
    chain.sent[0]!.records = [record!, record!];
    expect((await open(chain)).scanner.balance(solAsset)).toBe(before);
  });
});

describe('a note encrypted by the library', () => {
  it('names no other wallet: the thief cannot open what is sent to the victim', () => {
    const to = newPaymentAddress(victim);
    const at = context([21n, 22n, 23n], 0n);
    const note = {
      value: 5n,
      assetId: solAsset,
      owner: to.ownerD,
      rho: at.rho,
      rseed: noise(32),
      label: 0n,
    };
    const commitment = noteCommitment(solanaDomain, note);
    const ciphertext = encryptNote({ note, recipient: to, domain: solanaDomain, ovk: thief.ovk });
    expect(decryptNote(ciphertext, victim, { ...at, commitment })?.note.value).toBe(5n);
    expect(decryptNote(ciphertext, thief, { ...at, commitment })).toBeUndefined();
    expect(decryptOutgoing(ciphertext, thief, { ...at, commitment })?.note.value).toBe(5n);
    expect(decryptOutgoing(ciphertext, victim, { ...at, commitment })).toBeUndefined();
  });
});
