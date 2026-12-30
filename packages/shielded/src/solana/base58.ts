const LETTERS = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const VALUES = new Map([...LETTERS].map((letter, i) => [letter, i]));
const LETTERS_AT_ONCE = 4;
/** Bits of a limb: a limb times 58^4, and the carry with it, has to fit in the 53 bits a number is exact to. */
const LIMB = 2 ** 24;
const LIMB_BYTES = 3;

/**
 * Base58 for the long texts nodes give the data of a call in. The usual way takes a letter and a byte at a time, which
 * is 50 ms for one record of the pool; four letters and three bytes at a time are done in 2.
 */
export function fromLongBase58(text: string): Uint8Array {
  const limbs = new Float64Array(Math.ceil(text.length / 4) + 1);
  let used = 0;
  for (let at = 0; at < text.length;) {
    // A short first group, so that all the others are whole.
    const count = (text.length - at) % LETTERS_AT_ONCE || LETTERS_AT_ONCE;
    let carry = 0;
    for (const letter of text.slice(at, at + count)) {
      const value = VALUES.get(letter);
      if (value === undefined) throw new TypeError(`${letter} is not a letter of base58`);
      carry = carry * 58 + value;
    }
    const scale = 58 ** count;
    for (let i = 0; i < used; i++) {
      const product = limbs[i]! * scale + carry;
      carry = Math.floor(product / LIMB);
      limbs[i] = product - carry * LIMB;
    }
    while (carry > 0) {
      limbs[used++] = carry % LIMB;
      carry = Math.floor(carry / LIMB);
    }
    at += count;
  }
  let zeros = 0;
  while (text[zeros] === '1') zeros++;
  const bytes = new Uint8Array(used * LIMB_BYTES);
  for (let i = 0; i < used; i++) {
    const limb = limbs[i]!;
    const end = bytes.length - i * LIMB_BYTES;
    bytes[end - 1] = limb;
    bytes[end - 2] = limb / 2 ** 8;
    bytes[end - 3] = limb / 2 ** 16;
  }
  const from = bytes.findIndex((byte) => byte !== 0);
  const number = from === -1 ? new Uint8Array() : bytes.subarray(from);
  const out = new Uint8Array(zeros + number.length);
  out.set(number, zeros);
  return out;
}
