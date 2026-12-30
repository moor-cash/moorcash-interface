/** Bytes of a number of the circuit's field: little-endian, as the pool's ciphertexts and the kernel have them. */
export const FIELD_BYTES = 32;

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The number at place `i` of a row of them. */
export function fieldAt(bytes: Uint8Array, i: number): bigint {
  const words = view(bytes);
  const at = i * FIELD_BYTES;
  return (
    words.getBigUint64(at, true) |
    (words.getBigUint64(at + 8, true) << 64n) |
    (words.getBigUint64(at + 16, true) << 128n) |
    (words.getBigUint64(at + 24, true) << 192n)
  );
}

export function writeField(bytes: Uint8Array, i: number, value: bigint): void {
  const words = view(bytes);
  const at = i * FIELD_BYTES;
  words.setBigUint64(at, value, true);
  words.setBigUint64(at + 8, value >> 64n, true);
  words.setBigUint64(at + 16, value >> 128n, true);
  words.setBigUint64(at + 24, value >> 192n, true);
}

/** Numbers in a row, 32 bytes each. */
export function fieldBytes(values: readonly bigint[]): Uint8Array {
  const bytes = new Uint8Array(values.length * FIELD_BYTES);
  values.forEach((value, i) => writeField(bytes, i, value));
  return bytes;
}
