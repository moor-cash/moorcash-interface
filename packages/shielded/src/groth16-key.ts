// What the prover reads out of the files of a Groth16 circuit, in the layout snarkjs gives them.

/** Sizes in bytes. Numbers are little-endian, coordinates in Montgomery form. */
export const G1_BYTES = 96;
export const G2_BYTES = 192;
export const SCALAR_BYTES = 32;
export const COEFFICIENT_BYTES = 44;

export interface ProvingKey {
  signals: number;
  publicSignals: number;
  /** Rows of the constraint system, rounded up to a power of two. */
  domain: number;
  /** alpha1, beta1, beta2, gamma2, delta1 and delta2, then a point for the constant 1 and each public signal. */
  points: Uint8Array;
  coefficients: Uint8Array;
  a: Uint8Array;
  b1: Uint8Array;
  b2: Uint8Array;
  c: Uint8Array;
  h: Uint8Array;
}

/** The numbered sections of a file, which starts with its name, a version and how many there are. */
function sections(file: Uint8Array): (id: number) => Uint8Array {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const found = new Map<number, Uint8Array>();
  for (let i = 0, at = 12; i < view.getUint32(8, true); i++) {
    const length = Number(view.getBigUint64(at + 4, true));
    found.set(view.getUint32(at, true), file.subarray(at + 12, at + 12 + length));
    at += 12 + length;
  }
  return (id) => {
    const bytes = found.get(id);
    if (!bytes) throw new Error('a proving file has a part missing');
    return bytes;
  };
}

/** Reads a zkey for BLS12-381. Its SHA-256 was checked before, so only its layout is looked at. */
export function readProvingKey(file: Uint8Array): ProvingKey {
  const section = sections(file);
  // The two field sizes, each before its modulus: 48 bytes for the curve, 32 for the scalars.
  const header = section(2);
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (view.getUint32(0, true) !== 48 || view.getUint32(52, true) !== 32) {
    throw new Error('not a BLS12-381 proving key');
  }
  return {
    signals: view.getUint32(88, true),
    publicSignals: view.getUint32(92, true),
    domain: view.getUint32(96, true),
    points: concat([header.subarray(100), section(3)]),
    coefficients: section(4).subarray(4),
    a: section(5),
    b1: section(6),
    b2: section(7),
    c: section(8),
    h: section(9),
  };
}

/** The values in a witness file: 32 bytes for each signal, the first being 1. */
export function readWitness(file: Uint8Array): Uint8Array {
  return sections(file)(2);
}

export function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

/** Little-endian numbers of `size` bytes each, in decimal. */
export function decimals(bytes: Uint8Array, size: number): string[] {
  return Array.from({ length: bytes.length / size }, (_, i) => {
    const digits = Array.from(bytes.subarray(i * size, (i + 1) * size), (byte) =>
      byte.toString(16).padStart(2, '0'),
    );
    return BigInt(`0x${digits.reverse().join('')}`).toString();
  });
}
