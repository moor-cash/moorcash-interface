import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { bigIntToBytesLE } from '@moor/circuits';
import { blake2b } from '@noble/hashes/blake2';
import { randomBytes } from '@noble/hashes/utils';
import type { Address } from 'viem';

import { concatBytes } from './bytes';
import { fieldBytes } from './field-bytes';
import type { ViewingKeys } from './keys';
import { knownLeaves } from './list-reader';
import { GROUP_HEIGHT, GROUP_LEAVES, NoteTree } from './note-tree';
import {
  decodeNote,
  decodeSent,
  decodeStamp,
  decodeSwap,
  decodeTransfer,
  decodeWithdrawal,
  json,
  parse,
} from './record-codec';
import type { Fields } from './record-codec';
import type { OwnedNote, ScanState } from './store';

/**
 * An account's scan without the pool's tree, sealed for a server to keep (ADR-0071): a device that starts from it reads
 * only what came after. The server can tell its size in five steps and nothing else about it.
 */
export interface AccountSave {
  /** Undefined when it is too long to be kept, or the browser cannot compress. */
  seal(state: ScanState): Promise<Uint8Array | undefined>;
  /** Undefined for anything that is not this account's save of this pool. */
  open(sealed: Uint8Array): Promise<ScanState | undefined>;
  /** Where it lies: the hash of the token, so whoever can find it cannot write it. */
  id(): Promise<string>;
  token: Uint8Array;
}

const FORMAT = 1;
const NONCE_BYTES = 24;
const TAG_BYTES = 16;
const LENGTH_BYTES = 4;
const SIZES = [4, 16, 64, 256, 1_024].map((kilobytes) => kilobytes * 1_024);

const encoder = new TextEncoder();
const PERSONALIZATION = encoder.encode('MOOR_v1_SaveKeys');

export function saveOf(keys: ViewingKeys, pool: Address): AccountSave {
  const scope = `${keys.chain.chainFamily}:${keys.chain.chainId}:${pool.toLowerCase()}`;
  const derived = blake2b(
    concatBytes(keys.ovk, bigIntToBytesLE(keys.ivk, 32), encoder.encode(scope)),
    { dkLen: 64, personalization: PERSONALIZATION },
  );
  const [key, token] = [derived.slice(0, 32), derived.slice(32)];

  return {
    token,

    async id() {
      const digest = await crypto.subtle.digest('SHA-256', token);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    },

    async seal(state) {
      if (typeof CompressionStream === 'undefined') return undefined;
      const packed = await through(new CompressionStream('gzip'), json(contentOf(state)));
      const overhead = 1 + NONCE_BYTES + TAG_BYTES;
      const size = SIZES.find((s) => s >= overhead + LENGTH_BYTES + packed.length);
      if (size === undefined) return undefined;
      const plain = new Uint8Array(size - overhead);
      new DataView(plain.buffer).setUint32(0, packed.length, true);
      plain.set(packed, LENGTH_BYTES);
      const head = concatBytes(Uint8Array.of(FORMAT), randomBytes(NONCE_BYTES));
      return concatBytes(head, xchacha20poly1305(key, head.slice(1), head).encrypt(plain));
    },

    async open(sealed) {
      try {
        const head = sealed.slice(0, 1 + NONCE_BYTES);
        if (head[0] !== FORMAT) return undefined;
        const plain = xchacha20poly1305(key, head.slice(1), head).decrypt(
          sealed.slice(head.length),
        );
        const length = new DataView(plain.buffer, plain.byteOffset).getUint32(0, true);
        const packed = plain.slice(LENGTH_BYTES, LENGTH_BYTES + length);
        return stateOf(parse(await through(new DecompressionStream('gzip'), packed)));
      } catch {
        // Damaged, another account's or a later version's: the chain has it all.
        return undefined;
      }
    },
  };
}

function contentOf(state: ScanState) {
  const { notes, sent, swaps, transfers, withdrawals, list } = state;
  const tree = new NoteTree();
  for (const part of state.tree) tree.restore(part);
  const whole = Math.floor(tree.size / GROUP_LEAVES) * GROUP_LEAVES;
  // The way up to the root of its group never changes again. One in the group still being filled is found with it.
  const withPath = (note: OwnedNote): OwnedNote => {
    const { siblings: _, ...rest } = note;
    if (note.spent || note.position >= whole) return rest;
    if (note.siblings) return note;
    const { pathElements } = tree.path(note.position);
    return { ...rest, siblings: fieldBytes(pathElements.slice(0, GROUP_HEIGHT)) };
  };
  return {
    known: knownLeaves(state),
    ...(list && { list }),
    notes: notes.map(withPath),
    sent,
    swaps,
    transfers,
    withdrawals,
  };
}

function stateOf(v: Fields): ScanState {
  const each = <T>(field: unknown, read: (v: Fields) => T): T[] => (field as Fields[]).map(read);
  const known = Number(v.known);
  if (!Number.isSafeInteger(known) || known < 0) throw new RangeError('no leaf');
  return {
    nextBlock: 0n,
    known,
    ...(v.list !== undefined && { list: decodeStamp(v.list as Fields) }),
    tree: [],
    notes: each(v.notes, (note) => ({
      ...decodeNote(note),
      spent: note.spent === true,
      ...(note.spentTime !== undefined && { spentTime: BigInt(note.spentTime as string) }),
    })),
    sent: each(v.sent, decodeSent),
    swaps: each(v.swaps, decodeSwap),
    transfers: each(v.transfers, decodeTransfer),
    withdrawals: each(v.withdrawals, decodeWithdrawal),
  };
}

async function through(
  stream: CompressionStream | DecompressionStream,
  bytes: Uint8Array,
): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}
