import type { SolanaAddress } from '@moor/shielded/solana';

export interface Key {
  address: SolanaAddress;
  sign(message: Uint8Array): Promise<Uint8Array>;
}

const SEED_BYTES = 32;
/** What PKCS #8 has before the 32 secret bytes of an Ed25519 key. */
const PKCS8_HEAD = [48, 46, 2, 1, 0, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32];

const hex = (bytes: Uint8Array): SolanaAddress =>
  `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;

const isByte = (value: unknown) =>
  Number.isInteger(value) && Number(value) >= 0 && Number(value) < 256;

/** Reads a key as Solana's own tools write it: 64 numbers, the secret half and then the address. */
export async function keyOf(text: string): Promise<Key> {
  let numbers: unknown;
  try {
    numbers = JSON.parse(text);
  } catch {
    numbers = undefined;
  }
  if (!Array.isArray(numbers) || numbers.length !== 2 * SEED_BYTES || !numbers.every(isByte))
    throw new Error('the key is not 64 numbers');
  const bytes = Uint8Array.from(numbers as number[]);
  const secret = Uint8Array.of(...PKCS8_HEAD, ...bytes.subarray(0, SEED_BYTES));
  const key = await crypto.subtle.importKey('pkcs8', secret, 'Ed25519', false, ['sign']);
  return {
    address: hex(bytes.subarray(SEED_BYTES)),
    sign: async (message) =>
      new Uint8Array(await crypto.subtle.sign('Ed25519', key, Uint8Array.from(message))),
  };
}
