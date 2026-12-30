import { describe, expect, it, vi } from 'vitest';

import {
  TransactionBuilder,
  deriveShieldedKeys,
  encodeAddress,
  newPaymentAddress,
} from '../src/index';
import type { PreparedTransaction, ShieldedKeys } from '../src/index';
import {
  MARK_KINDS,
  markKindOf,
  ownMark,
  ownMarkKey,
  readMarks,
  saltOf,
  seesCheck,
} from '../src/marks';
import { ciphertextsOf } from './calldata';
import { DAI, FakeChain, USDC, accountOn, chain, poolContext, stubProver } from './fake-chain';

const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);
const bob = deriveShieldedKeys(new Uint8Array(64).fill(2), chain);
const carol = deriveShieldedKeys(new Uint8Array(64).fill(3), chain);
const addressOf = (keys: ShieldedKeys) => encodeAddress(newPaymentAddress(keys));

const marksOf = (tx: PreparedTransaction) => readMarks(tx.nullifiers[0], ciphertextsOf(tx));
/** Main outputs whose check these keys recognise. */
function recognised(tx: PreparedTransaction, keys: ShieldedKeys): number[] {
  const marks = marksOf(tx)!;
  return ciphertextsOf(tx)
    .slice(0, 4)
    .flatMap((ciphertext, slot) =>
      seesCheck(keys.ivk, {
        ...{ epk: ciphertext.subarray(0, 32), salt: saltOf(tx.nullifiers[0]) },
        ...{ slot, check: marks.checks[slot]! },
      })
        ? [slot]
        : [],
    );
}

describe('a transaction while the history is still being read', () => {
  it('is built without asking the tree for the way to a note that is made up', async () => {
    const { builder, scanner } = await accountOn(new FakeChain(), alice);
    // As large as a pool can get, so that every made-up note has its place inside the tree.
    Object.defineProperty(scanner.tree, 'size', { value: 2 ** 32 });
    const path = vi.spyOn(scanner.tree, 'path').mockImplementation((index) => {
      throw new Error(`no path is known for leaf ${index}`);
    });
    await builder.deposit({ token: USDC, amount: 1_000_000n });
    expect(path).not.toHaveBeenCalled();
  });

  it('leaves a note held that has not been found yet', async () => {
    const { scanner } = await accountOn(new FakeChain(), alice);
    const later = BigInt(Math.floor(Date.now() / 1000) + 600);
    const builder = new TransactionBuilder({
      ...{ keys: alice, pool: poolContext, scanner, prover: stubProver },
      holds: new Map([[12345n, later]]),
    });
    const deposit = await builder.deposit({ token: USDC, amount: 1_000_000n });
    expect(builder.hold(deposit)).toBe(true);
    expect([...builder.holds]).toEqual([[12345n, later]]);
  });
});

describe('the marks in a transaction', () => {
  it('are recognised by the sender and by nobody else', async () => {
    const { builder } = await accountOn(new FakeChain(), alice);
    const tx = await builder.send({ to: addressOf(bob), token: USDC, amount: 5n });
    const marks = marksOf(tx)!;
    const salt = saltOf(tx.nullifiers[0]);
    expect(marks.own).toEqual(ownMark(ownMarkKey(alice.ovk), salt));
    expect(marks.own).not.toEqual(ownMark(ownMarkKey(bob.ovk), salt));
  });

  it('tell the recipient, who is always in the first slot', async () => {
    const { builder } = await accountOn(new FakeChain(), alice);
    for (let i = 0; i < 6; i++) {
      const tx = await builder.swap({
        ...{ tokenIn: USDC, tokenOut: DAI, amount: 1_000n, minOut: 500n },
        route: { fees: [500] },
        recipients: [{ to: addressOf(bob), amount: 200n }],
      });
      expect(recognised(tx, bob)).toEqual([0]);
      expect(recognised(tx, carol)).toEqual([]);
      expect(recognised(tx, alice)).toEqual([1, 2, 3]);
      builder.release(tx);
    }
  });

  it('put a payment first that goes out beside one to an address of the sender', async () => {
    const { builder } = await accountOn(new FakeChain(), alice);
    const tx = await builder.sendMany({
      token: USDC,
      payments: [alice, bob].map((keys) => ({ to: addressOf(keys), amount: 3n })),
    });
    expect(recognised(tx, bob)).toEqual([0]);
  });

  it('match nobody in another transaction, or another slot of the same', async () => {
    const { builder } = await accountOn(new FakeChain(), alice);
    const tx = await builder.send({ to: addressOf(bob), token: USDC, amount: 5n });
    const seen = {
      ...{ epk: ciphertextsOf(tx)[0]!.subarray(0, 32), salt: saltOf(tx.nullifiers[0]) },
      ...{ slot: 0, check: marksOf(tx)!.checks[0]! },
    };
    expect(seesCheck(bob.ivk, seen)).toBe(true);
    expect(seesCheck(bob.ivk, { ...seen, salt: saltOf(tx.nullifiers[1]) })).toBe(false);
    expect(seesCheck(bob.ivk, { ...seen, slot: 1 })).toBe(false);
  });

  it('say the same each time the same notes are spent', () => {
    const { ovk } = alice;
    const kinds = Array.from({ length: 400 }, (_, i) =>
      markKindOf(false, [0], { ovk, nullifier: BigInt(i) }),
    );
    kinds.forEach((kind, i) =>
      expect(markKindOf(false, [0], { ovk, nullifier: BigInt(i) })).toBe(kind),
    );
    const wide = kinds.filter((kind) => kind === 'wide').length;
    expect(wide).toBeGreaterThan(20);
    expect(wide).toBeLessThan(90);
    expect(() => markKindOf(false, [1], { ovk, nullifier: 1n })).toThrow(/slot 0/);
    expect(() => markKindOf(true, [0], { ovk, nullifier: 1n })).toThrow(/pays nobody/);
  });

  it('say what a transaction is only where that is public', async () => {
    const { builder } = await accountOn(new FakeChain(), alice);
    const deposit = await builder.deposit({ token: USDC, amount: 1_000_000n });
    const withdrawal = await builder.withdraw({ recipient: USDC, token: USDC, amount: 1_000_000n });
    expect([marksOf(deposit)!.kind, marksOf(withdrawal)!.kind]).toEqual(['own', 'own']);
    const both = await builder.sendMany({
      token: USDC,
      payments: [bob, carol].map((keys) => ({ to: addressOf(keys), amount: 3n })),
    });
    expect(marksOf(both)!.kind).toBe('wide');
    builder.release(both);
    // The same notes, so what it says does not change either.
    const kinds = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const tx = await builder.send({ to: addressOf(bob), token: USDC, amount: 5n });
      kinds.add(marksOf(tx)!.kind);
      builder.release(tx);
    }
    expect(kinds.size).toBe(1);
    expect(MARK_KINDS).toEqual(['own', 'payment', 'wide']);
  });

  it('are not there in a transaction made without them, or changed on the way', async () => {
    const { builder } = await accountOn(new FakeChain(), alice);
    const tx = await builder.send({ to: addressOf(bob), token: USDC, amount: 5n });
    const [nullifier, ciphertexts] = [tx.nullifiers[0], ciphertextsOf(tx)];
    expect(readMarks(nullifier + 1n, ciphertexts)).toBeUndefined();
    for (const [slot, byte] of [
      [0, 3],
      [4, 236],
      [4, 245],
      [4, 260],
      [4, 347],
    ] as const) {
      const changed = ciphertexts.map((c) => c.slice());
      changed[slot]![byte]! ^= 1;
      expect(readMarks(nullifier, changed)).toBeUndefined();
    }
  });
});
