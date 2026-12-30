import { sha256 } from '@noble/hashes/sha2';

import { breather } from './pace';
import { leadingZeroBits } from './work';

/** The only lengths a sealed save has. */
export const SAVE_SIZES: readonly number[] = [4, 16, 64, 256, 1_024].map((kb) => kb * 1_024);
export const SAVE_TOKEN_BYTES = 32;
export const SAVE_NONCE_BYTES = 8;

/** Bits of work the server asks for the smallest save. */
export const LEAST_SAVE_WORK = 16;

const SLICE = 1_000;

/** Some computing for each save that is written, twice as much for the next larger size. */
export const saveWorkBits = (size: number, least: number): number =>
  least + SAVE_SIZES.indexOf(size);

/** What the work is made for: this save under this token. */
export async function saveWorkFor(token: Uint8Array, sealed: Uint8Array): Promise<Uint8Array> {
  const both = new Uint8Array(token.length + sealed.length);
  both.set(token);
  both.set(sealed, token.length);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', both));
}

/** Tries so many nonces from `from` on, and returns the first that is good or null to go on later. */
export function saveWork(
  job: Uint8Array,
  bits: number,
  from: number,
  attempts: number,
): Uint8Array | null {
  const input = new Uint8Array(job.length + SAVE_NONCE_BYTES);
  input.set(job);
  const view = new DataView(input.buffer, job.length);
  for (let i = from; i < from + attempts; i++) {
    view.setBigUint64(0, BigInt(i));
    if (leadingZeroBits(sha256(input)) >= bits) return input.slice(job.length);
  }
  return null;
}

/** Finds the nonce, handing the thread back every few milliseconds. */
export async function doSaveWork(job: Uint8Array, bits: number): Promise<Uint8Array> {
  const pause = breather();
  for (let from = 0; ; from += SLICE) {
    const nonce = saveWork(job, bits, from, SLICE);
    if (nonce) return nonce;
    await pause();
  }
}

export function checkSaveWork(job: Uint8Array, bits: number, nonce: Uint8Array): boolean {
  const input = new Uint8Array(job.length + SAVE_NONCE_BYTES);
  input.set(job);
  input.set(nonce, job.length);
  return leadingZeroBits(sha256(input)) >= bits;
}
