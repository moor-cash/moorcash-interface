import { zeroAddress, zeroHash, pad } from 'viem';
import type { Hex } from 'viem';
import { describe, expect, it } from 'vitest';

import { crossingStage, evmDoor, solanaDoor } from '../src/crossing-state';
import type { Door } from '../src/crossing-state';
import { ed25519 } from '@noble/curves/ed25519';
import { toHex } from '../src/bytes';
import { TOKEN_PROGRAM, WRAPPED_SOL, tokenAccountOf } from '../src/solana/address';
import type { SolanaAddress } from '../src/solana/address';
import { sponsoredTransaction } from '../src/solana/crossing';
import { largeMessage, signedTransaction, signersOf } from '../src/solana/message';
import { transferSol } from '../src/solana/tokens';

const COIN: Hex = pad('0xc1');
const GIVEN: Hex = pad('0xc2');
/** A door with so much of each token behind it, and whether its key has been used. */
const door = (held: Record<Hex, bigint>, used = false): Door => ({
  held: (_, tokens) =>
    Promise.resolve(tokens.map((token) => ({ token, amount: held[token] ?? 0n }))),
  used: () => Promise.resolve(used),
});
const empty = door({});
const gone = door({}, true);
const stage = (from: Door, to: Door, more: Partial<Parameters<typeof crossingStage>[0]> = {}) =>
  crossingStage({
    departure: { door: from, account: pad('0x01'), tokens: [COIN, GIVEN] },
    arrival: { door: to, account: pad('0x02'), tokens: [COIN] },
    toOneself: true,
    ...more,
  });

describe('where the money of a crossing is', () => {
  it('is said by what waits at its two accounts', async () => {
    expect(await stage(door({ [COIN]: 5n }), empty)).toEqual({
      ...{ stage: 'waiting', held: [{ token: COIN, amount: 5n }] },
    });
    expect(await stage(gone, empty)).toEqual({ stage: 'crossing', held: [] });
    expect(await stage(gone, door({ [COIN]: 4n }))).toEqual({
      ...{ stage: 'arrived', held: [{ token: COIN, amount: 4n }] },
    });
    expect(await stage(gone, gone)).toEqual({ stage: 'done', held: [] });
    expect(await stage(door({ [GIVEN]: 3n }, true), empty)).toEqual({
      ...{ stage: 'returned', held: [{ token: GIVEN, amount: 3n }] },
    });
  });

  it('is not guessed when a node has not seen it leave yet', async () => {
    expect((await stage(empty, empty)).stage).toBe('unknown');
  });

  it('is with the bridge or past it when it goes to an address, which no account here can tell', async () => {
    expect((await stage(gone, empty, { toOneself: false })).stage).toBe('sent');
    expect((await stage(door({ [COIN]: 5n }), empty, { toOneself: false })).stage).toBe('waiting');
  });

  it('is not what a stranger left there', async () => {
    const worth = (_: string, { amount }: { amount: bigint }) => amount > 2n;
    expect((await stage(gone, door({ [COIN]: 1n }), { worth })).stage).toBe('crossing');
    expect((await stage(door({ [COIN]: 1n }, true), gone, { worth })).stage).toBe('done');
    expect((await stage(door({ [COIN]: 1n }), empty, { worth })).stage).toBe('unknown');
  });

  it('has not come back because of a little money where it left from', async () => {
    const isBack = (held: readonly { amount: bigint }[]) => held.some(({ amount }) => amount > 2n);
    const dusty = door({ [GIVEN]: 1n }, true);
    expect(await stage(dusty, empty, { isBack })).toEqual({ stage: 'crossing', held: [] });
    expect((await stage(dusty, door({ [COIN]: 4n }), { isBack })).stage).toBe('arrived');
    expect((await stage(door({ [GIVEN]: 3n }, true), empty, { isBack })).stage).toBe('returned');
    // Before it left, whatever is there is what is to be sent.
    expect((await stage(door({ [GIVEN]: 1n }), empty, { isBack })).stage).toBe('waiting');
  });

  it('fails as a whole when one of the chains does not answer', async () => {
    const silent: Door = { ...empty, held: () => Promise.reject(new Error('no answer')) };
    await expect(stage(gone, silent)).rejects.toThrow('no answer');
    await expect(stage(silent, door({ [COIN]: 1n }))).rejects.toThrow('no answer');
  });
});

describe('an account on an EVM chain', () => {
  const account = pad('0xaa');
  const at = evmDoor({
    getBalance: ({ address }) => Promise.resolve(BigInt(address) === 0xaan ? 7n : 0n),
    getCode: ({ address }) => Promise.resolve(BigInt(address) === 0xaan ? '0x36' : undefined),
    readContract: ({ address, args: [owner] }) =>
      Promise.resolve(BigInt(address) === 0xc1n && BigInt(owner) === 0xaan ? 9n : 0n),
  });
  it('holds tokens and the native coin, and has code once its key has been used', async () => {
    expect(await at.held(account, [zeroHash, COIN, GIVEN])).toEqual([
      { token: zeroHash, amount: 7n },
      { token: COIN, amount: 9n },
      { token: GIVEN, amount: 0n },
    ]);
    expect(await at.used(account)).toBe(true);
    expect(await at.used(pad('0xbb'))).toBe(false);
  });
});

describe('a key on Solana', () => {
  const secret = new Uint8Array(32).fill(7);
  const key = toHex(ed25519.getPublicKey(secret));
  const other: SolanaAddress = pad('0x5a');
  const common = { blockhash: new Uint8Array(32).fill(1), limits: { units: 1 } };
  const byKey = sponsoredTransaction({
    ...{ secret, payer: other, ...common },
    instructions: [transferSol(key, other, 1n)],
  });
  const toKey = signedTransaction(
    largeMessage({ payer: other, ...common, instructions: [transferSol(other, key, 1n)] }),
    [new Uint8Array(64)],
  );
  const tokens = (amount: number) => {
    const data = new Uint8Array(165);
    data[64] = amount;
    return { lamports: 2_039_280n, owner: TOKEN_PROGRAM, data };
  };
  const node = (list: { signature: string; err?: unknown }[]) =>
    solanaDoor({
      accounts: (addresses) =>
        Promise.resolve(
          addresses.map((a) =>
            a === key
              ? { lamports: 5n, owner: zeroAddress, data: new Uint8Array() }
              : a === tokenAccountOf(key, WRAPPED_SOL)
                ? tokens(3)
                : null,
          ),
        ),
      signatures: () =>
        Promise.resolve(list.map(({ signature, err = null }) => ({ signature, slot: 1, err }))),
      transaction: (signature) =>
        Promise.resolve({ signers: signersOf(signature === 'own' ? byKey : toKey) }),
    });

  it('holds tokens and SOL', async () => {
    expect(await node([]).held(key, [zeroHash, WRAPPED_SOL, COIN])).toEqual([
      { token: zeroHash, amount: 5n },
      { token: WRAPPED_SOL, amount: 3n },
      { token: COIN, amount: 0n },
    ]);
  });

  it('has been used only when it signed something itself that went through', async () => {
    expect(await node([]).used(key)).toBe(false);
    expect(await node([{ signature: 'paid to it' }]).used(key)).toBe(false);
    expect(await node([{ signature: 'paid to it' }, { signature: 'own' }]).used(key)).toBe(true);
    expect(await node([{ signature: 'own', err: 'failed' }]).used(key)).toBe(false);
  });
});
