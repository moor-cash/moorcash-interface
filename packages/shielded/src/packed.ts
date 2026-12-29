import { bytesToHex, hexToBytes, isHex } from 'viem';

import type { PoolEvent } from './scanner';

/** A pool's first events as they come with the app, so that a node is asked only for what followed them. */
export interface PackedHistory {
  /** The last block they cover. */
  to: bigint;
  /** The leaves the pool had by then. */
  leaves: number;
  /** The events from `from` on, or from before it. */
  load(from: bigint): Promise<PoolEvent[]>;
}

const BYTES = 'bytes:';
const BIG = /^\d+n$/;

/** Events as text. Everything in them is public. */
export const packEvents = (events: readonly PoolEvent[]): string =>
  JSON.stringify(events, (_key, value: unknown) => {
    if (typeof value === 'bigint') return `${value}n`;
    return value instanceof Uint8Array ? `${BYTES}${bytesToHex(value)}` : value;
  });

export function unpackEvents(text: string): PoolEvent[] {
  const events: unknown = JSON.parse(text, (_key, value: unknown) => {
    if (typeof value !== 'string') return value;
    if (BIG.test(value)) return BigInt(value.slice(0, -1));
    const bytes = value.startsWith(BYTES) ? value.slice(BYTES.length) : '';
    return isHex(bytes) ? hexToBytes(bytes) : value;
  });
  if (!Array.isArray(events)) throw new Error('This text is not a packed history.');
  return events as PoolEvent[];
}
