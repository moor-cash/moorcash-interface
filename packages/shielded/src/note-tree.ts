import { hashNode, rootFromPath, zeroHashes } from '@moor/circuits';
import type { MerklePath } from '@moor/circuits';

import { FIELD_BYTES, fieldAt, writeField } from './field-bytes';

/** Nodes from this height up are kept. The ones below are hashed again from their 32 leaves when a path needs them. */
export const KEPT_FROM = 5;
const BLOCK = 2 ** KEPT_FROM;

/** A stretch of leaves with the kept nodes it completes, lowest height first, 32 bytes little-endian each. */
export interface TreePart {
  leaves: Uint8Array;
  nodes: Uint8Array;
}

/** Hashes a row of nodes at `level` two and two. */
export type Parents = (level: number, nodes: Uint8Array) => Uint8Array | Promise<Uint8Array>;

/** The kept nodes that lie wholly over `leaves`, of which the first has index `first`: what a tree can be handed. */
export async function nodesOver(
  first: number,
  leaves: Uint8Array,
  depth: number,
  parents: Parents,
): Promise<Uint8Array> {
  const kept: Uint8Array[] = [];
  let row = leaves;
  for (let [level, start] = [0, first]; level < depth; level++) {
    const skipped = start % 2;
    const pairs = Math.floor((row.length / FIELD_BYTES - skipped) / 2);
    if (pairs < 1) break;
    row = await parents(
      level,
      row.subarray(skipped * FIELD_BYTES, (skipped + 2 * pairs) * FIELD_BYTES),
    );
    start = Math.ceil(start / 2);
    if (level + 1 >= KEPT_FROM) kept.push(row);
  }
  const nodes = new Uint8Array(kept.reduce((size, { length }) => size + length, 0));
  let at = 0;
  for (const row of kept) {
    nodes.set(row, at);
    at += row.length;
  }
  return nodes;
}

/**
 * The local copy of a pool's note tree, for pools of any size: leaves as plain bytes, and of the nodes only one in
 * sixteen. Most hashing happens before it, off this thread (`nodesOver`), and a saved tree comes back without any.
 */
export class NoteTree {
  readonly zeros: readonly bigint[];
  #leaves = new Uint8Array(BLOCK * FIELD_BYTES);
  #size = 0;
  /** Finished nodes by height, from KEPT_FROM. */
  readonly #kept: bigint[][];
  /** The one unfinished node of each height from KEPT_FROM up to the root, for the size they were hashed at. */
  #edge: { size: number; nodes: bigint[] } | undefined;

  constructor(readonly depth = 32) {
    if (!Number.isInteger(depth) || depth < KEPT_FROM || depth > 32) {
      throw new RangeError(`depth must be ${KEPT_FROM} to 32`);
    }
    this.zeros = zeroHashes(depth);
    this.#kept = Array.from({ length: depth + 1 }, () => []);
  }

  get size(): number {
    return this.#size;
  }

  get root(): bigint {
    return this.#size === 2 ** this.depth
      ? this.#kept[this.depth]![0]!
      : this.#unfinished(this.depth);
  }

  /** Adds leaves, with the nodes `nodesOver` made of them, and returns every kept node they complete. */
  append({ leaves, nodes }: TreePart): Uint8Array {
    const before = this.#size;
    this.#push(leaves);
    const completed: bigint[] = [];
    let at = 0;
    for (let height = KEPT_FROM; height <= this.depth; height++) {
      const span = 2 ** height;
      const row = this.#kept[height]!;
      const end = Math.floor(this.#size / span);
      const whole = Math.ceil(before / span);
      for (let position = Math.floor(before / span); position < end; position++) {
        const given = position >= whole;
        row[position] = given ? fieldAt(nodes, at++) : this.#hashed(height, position);
        completed.push(row[position]!);
      }
    }
    if (at * FIELD_BYTES !== nodes.length)
      throw new RangeError('these nodes are not of these leaves');
    const out = new Uint8Array(completed.length * FIELD_BYTES);
    completed.forEach((node, i) => writeField(out, i, node));
    return out;
  }

  /** Takes back what a tree of this size was given, with what `append` returned for it. */
  restore({ leaves, nodes }: TreePart): void {
    const before = this.#size;
    this.#push(leaves);
    let at = 0;
    for (let height = KEPT_FROM; height <= this.depth; height++) {
      const span = 2 ** height;
      const end = Math.floor(this.#size / span);
      for (let position = Math.floor(before / span); position < end; position++) {
        this.#kept[height]![position] = fieldAt(nodes, at++);
      }
    }
    if (at * FIELD_BYTES !== nodes.length)
      throw new RangeError('these nodes are not of these leaves');
  }

  /** Throws when the kept nodes do not lead to the root, so that a damaged copy cannot end up in a proof. */
  path(index: number): MerklePath {
    if (!Number.isInteger(index) || index < 0 || index >= this.#size) {
      throw new RangeError(`no leaf at index ${index}`);
    }
    const rows = this.#block(Math.floor(index / BLOCK));
    const pathElements: bigint[] = [];
    const pathIndices: (0 | 1)[] = [];
    for (let height = 0; height < this.depth; height++) {
      const position = Math.floor(index / 2 ** height);
      const bit = (position % 2) as 0 | 1;
      const sibling = bit === 1 ? position - 1 : position + 1;
      pathIndices.push(bit);
      pathElements.push(
        height < KEPT_FROM
          ? rows[height]![sibling % (BLOCK >> height)]!
          : this.#node(height, sibling),
      );
    }
    const leaf = fieldAt(this.#leaves, index);
    if (rootFromPath(leaf, pathElements, pathIndices) !== this.root) {
      throw new Error('the local copy of the note tree is damaged');
    }
    return { leaf, index, pathElements, pathIndices };
  }

  #push(leaves: Uint8Array): void {
    if (leaves.length % FIELD_BYTES !== 0) throw new RangeError('leaves are 32 bytes each');
    const size = this.#size + leaves.length / FIELD_BYTES;
    if (size > 2 ** this.depth) throw new RangeError('tree is full');
    if (size * FIELD_BYTES > this.#leaves.length) {
      const larger = new Uint8Array(Math.max(2 * this.#leaves.length, size * FIELD_BYTES));
      larger.set(this.#leaves.subarray(0, this.#size * FIELD_BYTES));
      this.#leaves = larger;
    }
    this.#leaves.set(leaves, this.#size * FIELD_BYTES);
    this.#size = size;
  }

  /** The leaves of a block of 32 and the nodes over them, by height; empty places hold the zero hashes. */
  #block(position: number): bigint[][] {
    const first = position * BLOCK;
    const rows = [
      Array.from({ length: BLOCK }, (_, i) =>
        first + i < this.#size ? fieldAt(this.#leaves, first + i) : this.zeros[0]!,
      ),
    ];
    for (let height = 0; height < KEPT_FROM; height++) {
      const [row, zero] = [rows[height]!, this.zeros[height]!];
      rows.push(
        Array.from({ length: row.length / 2 }, (_, i) =>
          row[2 * i] === zero && row[2 * i + 1] === zero
            ? this.zeros[height + 1]!
            : hashNode(height, row[2 * i]!, row[2 * i + 1]!),
        ),
      );
    }
    return rows;
  }

  #hashed(height: number, position: number): bigint {
    if (height === KEPT_FROM) return this.#block(position)[KEPT_FROM]![0]!;
    const below = this.#kept[height - 1]!;
    return hashNode(height - 1, below[2 * position]!, below[2 * position + 1]!);
  }

  #node(height: number, position: number): bigint {
    const end = Math.floor(this.#size / 2 ** height);
    if (position < end) return this.#kept[height]![position]!;
    return position === end ? this.#unfinished(height) : this.zeros[height]!;
  }

  #unfinished(height: number): bigint {
    if (this.#edge?.size !== this.#size) {
      const nodes: bigint[] = [];
      nodes[KEPT_FROM] =
        this.#size % BLOCK === 0
          ? this.zeros[KEPT_FROM]!
          : this.#block(Math.floor(this.#size / BLOCK))[KEPT_FROM]![0]!;
      for (let h = KEPT_FROM; h < this.depth; h++) {
        const [node, zero] = [nodes[h]!, this.zeros[h]!];
        const position = Math.floor(this.#size / 2 ** h);
        if (position % 2 === 1) nodes[h + 1] = hashNode(h, this.#kept[h]![position - 1]!, node);
        else nodes[h + 1] = node === zero ? this.zeros[h + 1]! : hashNode(h, node, zero);
      }
      this.#edge = { size: this.#size, nodes };
    }
    return this.#edge.nodes[height]!;
  }
}
