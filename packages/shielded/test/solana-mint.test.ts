import { concatBytes } from 'viem';
import { describe, expect, it } from 'vitest';

import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../src/solana/address';
import { readSwapMint } from '../src/solana/venues/mint';

/** What a mint says about its token, beyond what a swap has to know. */

const MINT = `0x${'c0'.repeat(32)}` as const;
const key = new Uint8Array(32).fill(7);
const none = new Uint8Array(32);
const number = (value: bigint, bytes: number) =>
  Uint8Array.from({ length: bytes }, (_, i) => Number((value >> BigInt(8 * i)) & 255n));

/** The 82 bytes both programs begin a mint with, with or without somebody who may freeze its accounts. */
function plain(canFreeze = false) {
  const data = new Uint8Array(82);
  data.set([6, 1], 44);
  if (canFreeze) data.set([1, 0, 0, 0, ...key], 46);
  return data;
}

type Extension = readonly [type: number, value: Uint8Array];
const newer = (...extensions: Extension[]) => ({
  owner: TOKEN_2022_PROGRAM,
  data: concatBytes([
    plain(),
    new Uint8Array(83),
    Uint8Array.of(1),
    ...extensions.flatMap(([type, value]) => [
      number(BigInt(type), 2),
      number(BigInt(value.length), 2),
      value,
    ]),
  ]),
});
/** A fee of `now` basis points, and of `later` from a coming epoch on. */
const fee = (now: bigint, later: bigint): Extension => {
  const schedule = (since: bigint, points: bigint) =>
    concatBytes([number(since, 8), number(10n ** 9n, 8), number(points, 2)]);
  return [1, concatBytes([new Uint8Array(72), schedule(0n, now), schedule(900n, later)])];
};
const read = (...extensions: Extension[]) => readSwapMint(MINT, newer(...extensions))!;

describe('a token', () => {
  it('with nothing special about it says so', () => {
    const coin = readSwapMint(MINT, { owner: TOKEN_PROGRAM, data: plain() })!;
    expect(coin).toMatchObject({
      ...{ usable: true, isScaled: false, keepsPart: false },
      ...{ canFreeze: false, canTakeBack: false },
    });
  });

  it('that earns interest or has a multiplier shows other amounts than it moves', () => {
    expect(read([10, new Uint8Array(52)]).isScaled).toBe(true);
    expect(read([25, new Uint8Array(56)]).isScaled).toBe(true);
    expect(read([18, new Uint8Array(64)]).isScaled).toBe(false);
  });

  it('keeps part of what moves, also when that only starts in a later epoch', () => {
    expect(read(fee(0n, 0n)).keepsPart).toBe(false);
    expect(read(fee(50n, 0n)).keepsPart).toBe(true);
    expect(read(fee(0n, 50n)).keepsPart).toBe(true);
  });

  it('can be frozen or taken back while somebody holds that right', () => {
    const frozen = readSwapMint(MINT, { owner: TOKEN_PROGRAM, data: plain(true) })!;
    expect(frozen).toMatchObject({ canFreeze: true, canTakeBack: false });
    expect(read([26, concatBytes([key, Uint8Array.of(0)])]).canFreeze).toBe(true);
    expect(read([26, new Uint8Array(33)]).canFreeze).toBe(false);
    expect(read([12, key]).canTakeBack).toBe(true);
    expect(read([12, none]).canTakeBack).toBe(false);
  });
});
