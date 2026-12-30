import type { PoolEvent } from '@moor/shielded';
import { hexToBytes } from '@noble/hashes/utils';

import type { Chain } from './platform';

/** A log as a node writes it. */
export interface RawLog {
  address: string;
  topics: readonly string[];
  data: string;
  blockNumber: string;
  logIndex: string;
  transactionHash: string;
}

/** The hashes the list's events go by. */
export const EVENTS = {
  NullifierSpent: '0xb7517d93585257c6e03d2d3d0126dfb8f9290e9bd3e8d2582f2977bd85c5dbe9',
  NoteCommitted: '0x120cfe52b9703fcae0a8c1e79a03a9c61f9adada5a85d2c3fdde36d21a3bff84',
  SurplusNoteCommitted: '0x09dc69dc7b22cc4a50d167f99c8c439568b3634cfe4f0e47b57e0784779b6427',
  Released: '0xcec7ec0688d8880302b42952ce4eb1ff4f138b9b6008299bef14526eb6a07f87',
  Claimed: '0x913c992353dc81b7a8ba31496c484e9b6306bd2f6c509a649a38fdf5e1c953b2',
};

/** The `n`th 32 bytes of a log's data. */
const word = (data: string, n: number) => `0x${data.slice(2 + n * 64, 2 + (n + 1) * 64)}`;

/** Bytes that lie where the `n`th word of the data says, after their length. */
function bytesAt(data: string, n: number): Uint8Array {
  const at = Number(word(data, n)) / 32;
  const start = 2 + (at + 1) * 64;
  return hexToBytes(data.slice(start, start + 2 * Number(word(data, at))));
}

/**
 * The event of a log that has a place in the list, or undefined. The logs come with a fixed layout, and reading them by
 * hand takes a small part of the time a general decoder does.
 */
export function eventOf(log: RawLog, { pool, forwarder }: Chain): PoolEvent | undefined {
  const [hash, first] = log.topics;
  const at = { blockNumber: BigInt(log.blockNumber), logIndex: Number(log.logIndex) };
  const address = log.address.toLowerCase();
  if (address === forwarder.toLowerCase()) {
    if (hash !== EVENTS.Released && hash !== EVENTS.Claimed) return undefined;
    return { ...at, type: 'settled', account: `0x${first!.slice(26)}` };
  }
  if (address !== pool.toLowerCase()) return undefined;
  if (hash === EVENTS.NullifierSpent)
    return { ...at, type: 'nullifier', nullifier: BigInt(first!) };
  const number = (n: number) => BigInt(word(log.data, n));
  if (hash === EVENTS.NoteCommitted) {
    const output = { leafIndex: Number(first), commitment: number(0) };
    return { ...at, type: 'commitment', ...output, ciphertext: bytesAt(log.data, 1) };
  }
  if (hash !== EVENTS.SurplusNoteCommitted) return undefined;
  const output = { leafIndex: Number(first), commitment: number(0) };
  const known = { value: number(1), assetId: number(2) };
  return { ...at, type: 'surplus', ...output, ...known, ciphertext: bytesAt(log.data, 3) };
}
