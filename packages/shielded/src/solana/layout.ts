import { bigIntToBytesBE, bytesToBigIntBE } from '@moor/circuits';

import { concatBytes, toHex } from '../bytes';
import { solanaAddress, keyBytes } from './address';
import type { SolanaAddress } from './address';

/** Reads a program's bytes in order: integers little-endian, field elements and hashes big-endian. */
export class Reader {
  private at = 0;

  constructor(private readonly bytes: Uint8Array) {}

  take(length: number): Uint8Array {
    const end = this.at + length;
    if (end > this.bytes.length) throw new RangeError('the data is shorter than its layout');
    const part = this.bytes.slice(this.at, end);
    this.at = end;
    return part;
  }

  skip(length: number): this {
    this.take(length);
    return this;
  }

  u8(): number {
    return this.take(1)[0]!;
  }

  u32(): number {
    return Number(this.uint(4));
  }

  u64(): bigint {
    return this.uint(8);
  }

  /** A field element or a hash. */
  word(): bigint {
    return bytesToBigIntBE(this.take(32));
  }

  address(): SolanaAddress {
    return solanaAddress(toHex(this.take(32)));
  }

  rest(): Uint8Array {
    return this.take(this.bytes.length - this.at);
  }

  private uint(length: number): bigint {
    return bytesToBigIntBE(this.take(length).reverse());
  }
}

export const u8 = (value: number) => Uint8Array.of(value);
export const u16 = (value: number) => bigIntToBytesBE(BigInt(value), 2).reverse();
export const u64 = (value: bigint) => {
  if (value < 0n || value >= 1n << 64n) throw new RangeError(`${value} does not fit in 64 bits`);
  return bigIntToBytesBE(value, 8).reverse();
};
export const word = (value: bigint) => bigIntToBytesBE(value, 32);
export const address = (value: SolanaAddress) => keyBytes(value);
export { concatBytes };
