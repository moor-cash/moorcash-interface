import { hashNode, rootFromPath, zeroHashes } from '@moor/circuits';
import type { MerklePath } from '@moor/circuits';

import { FIELD_BYTES, fieldAt, fieldBytes, writeField } from './field-bytes';

/** Nodes from this height up are kept. The ones below are hashed again from their 32 leaves when a path needs them. */
export const KEPT_FROM = 5;
const BLOCK = 2 ** KEPT_FROM;

/** A group is a subtree of this height. The tree can do with its root when nothing in it is this account's. */
export const GROUP_HEIGHT = 10;
export const GROUP_LEAVES = 2 ** GROUP_HEIGHT;

/** A stretch of leaves with the kept nodes it completes, lowest height first, 32 bytes little-endian each. */
export interface TreePart {
  leaves: Uint8Array;
  nodes: Uint8Array;
  /** In place of leaves: the roots of whole groups, with only the nodes above those. */
  groups?: Uint8Array;
}

/** Hashes a row of nodes at `level` two and two. */
export type Parents = (level: number, nodes: Uint8Array) => Uint8Array | Promise<Uint8Array>;

/**
 * The kept nodes that lie wholly over `below`, a row of leaves, or of nodes at `height`, of which the first has index
 * `first`: what a tree can be handed.
 */
export async function nodesOver(
  first: number,
  below: Uint8Array,
  depth: number,
  parents: Parents,
  height = 0,
): Promise<Uint8Array> {
  const kept: Uint8Array[] = [];
  let row = below;
  for (let [level, start] = [height, first]; level < depth; level++) {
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

const groupOf = (index: number) => Math.floor(index / GROUP_LEAVES);
const siblingOf = (index: number, height: number) => {
  const position = Math.floor(index / 2 ** height);
  return position % 2 === 1 ? position - 1 : position + 1;
};

/** The root of a whole group. */
export async function groupRoot(leaves: Uint8Array, parents: Parents): Promise<Uint8Array> {
  if (leaves.length !== GROUP_LEAVES * FIELD_BYTES) throw new RangeError('a group is 1,024 leaves');
  let row = leaves;
  for (let level = 0; level < GROUP_HEIGHT; level++) row = await parents(level, row);
  return row;
}

/**
 * The local copy of a pool's note tree, for pools of any size: leaves as plain bytes, and of the nodes only one in
 * sixteen. Most hashing happens before it, off this thread (`nodesOver`), and a saved tree comes back without any.
 * Groups can also stand in it as their roots, and then it has a path only for the leaves it was told one for.
 */
export class NoteTree {
  readonly zeros: readonly bigint[];
  /** By group; a group it has only the root of is not there. */
  readonly #leaves = new Map<number, Uint8Array>();
  /** The way up to the root of its group, for leaves in groups that are not there. */
  readonly #held = new Map<number, { leaf: bigint; siblings: readonly bigint[] }>();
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

  /** Adds leaves or groups, with the nodes `nodesOver` made of them, and returns every kept node they complete. */
  append(part: TreePart): Uint8Array {
    const { nodes } = part;
    const before = this.#size;
    const completed: bigint[] = [];
    let at = 0;
    for (let height = this.#take(part); height <= this.depth; height++) {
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
  restore(part: TreePart): void {
    const { nodes } = part;
    const before = this.#size;
    let at = 0;
    for (let height = this.#take(part); height <= this.depth; height++) {
      const span = 2 ** height;
      const end = Math.floor(this.#size / span);
      for (let position = Math.floor(before / span); position < end; position++) {
        this.#kept[height]![position] = fieldAt(nodes, at++);
      }
    }
    if (at * FIELD_BYTES !== nodes.length)
      throw new RangeError('these nodes are not of these leaves');
  }

  /** Everything `restore` needs to make this tree again, short of the paths it was told. */
  parts(): TreePart[] {
    const stretches: { first: number; end: number; whole: boolean }[] = [];
    for (let first = 0; first < this.#size; first += GROUP_LEAVES) {
      const [whole, end] = [
        this.#leaves.has(groupOf(first)),
        Math.min(first + GROUP_LEAVES, this.#size),
      ];
      const last = stretches.at(-1);
      if (last?.whole === whole) last.end = end;
      else stretches.push({ first, end, whole });
    }
    return stretches.map(({ first, end, whole }) => {
      const nodes: bigint[] = [];
      for (let height = whole ? KEPT_FROM : GROUP_HEIGHT + 1; height <= this.depth; height++) {
        const span = 2 ** height;
        nodes.push(...this.#kept[height]!.slice(Math.floor(first / span), Math.floor(end / span)));
      }
      const [from, to] = [groupOf(first), Math.ceil(end / GROUP_LEAVES)];
      if (!whole)
        return {
          leaves: new Uint8Array(),
          nodes: fieldBytes(nodes),
          groups: fieldBytes(this.#kept[GROUP_HEIGHT]!.slice(from, to)),
        };
      const leaves = new Uint8Array((end - first) * FIELD_BYTES);
      for (let group = from; group < to; group++) {
        const at = (group * GROUP_LEAVES - first) * FIELD_BYTES;
        leaves.set(this.#leaves.get(group)!.subarray(0, leaves.length - at), at);
      }
      return { leaves, nodes: fieldBytes(nodes) };
    });
  }

  /** Throws when the kept nodes do not lead to the root, so that a damaged copy cannot end up in a proof. */
  path(index: number): MerklePath {
    if (!Number.isInteger(index) || index < 0 || index >= this.#size) {
      throw new RangeError(`no leaf at index ${index}`);
    }
    const { leaf, siblings } = this.#bottom(index);
    const pathElements = [...siblings];
    const pathIndices = Array.from(
      { length: this.depth },
      (_, height) => (Math.floor(index / 2 ** height) % 2) as 0 | 1,
    );
    for (let height = siblings.length; height < this.depth; height++) {
      pathElements.push(this.#node(height, siblingOf(index, height)));
    }
    if (rootFromPath(leaf, pathElements, pathIndices) !== this.root) {
      throw new Error('the local copy of the note tree is damaged');
    }
    return { leaf, index, pathElements, pathIndices };
  }

  /** A tree with a few more leaves than this one, to prove against while this one stays as it is. */
  with(leaves: readonly bigint[]): NoteTree {
    if (leaves.length === 0) return this;
    const tree = new NoteTree(this.depth);
    // Only the last group is written to: the others can be shared.
    const last = groupOf(this.#size);
    for (const [group, row] of this.#leaves)
      tree.#leaves.set(group, group === last ? row.slice() : row);
    for (const [index, path] of this.#held) tree.#held.set(index, path);
    this.#kept.forEach((row, height) => (tree.#kept[height] = [...row]));
    tree.#size = this.#size;
    tree.#take({ leaves: fieldBytes(leaves), nodes: new Uint8Array() });
    for (let height = KEPT_FROM; height <= this.depth; height++) {
      const end = Math.floor(tree.#size / 2 ** height);
      const from = Math.floor(this.#size / 2 ** height);
      for (let position = from; position < end; position++)
        tree.#kept[height]![position] = tree.#hashed(height, position);
    }
    return tree;
  }

  /** The root of a whole group. */
  groupRoot(group: number): bigint {
    const root = this.#kept[GROUP_HEIGHT]![group];
    if (root === undefined) throw new RangeError(`group ${group} is not whole`);
    return root;
  }

  hasPath(index: number): boolean {
    return index < this.#size && (this.#held.has(index) || this.#leaves.has(groupOf(index)));
  }

  /** The way from a leaf up to the root of its group, which no later leaf changes once the group is whole. */
  siblings(index: number): bigint[] {
    const { siblings } = this.#bottom(index);
    const above = Array.from({ length: GROUP_HEIGHT - siblings.length }, (_, i) =>
      this.#node(siblings.length + i, siblingOf(index, siblings.length + i)),
    );
    return [...siblings, ...above];
  }

  /** Tells the way from a leaf up to the root of its group, for a group that stands here as its root. */
  hold(index: number, leaf: bigint, siblings: readonly bigint[]): void {
    const bits = siblings.map((_, height) => (Math.floor(index / 2 ** height) % 2) as 0 | 1);
    const root = this.#kept[GROUP_HEIGHT]![groupOf(index)];
    if (siblings.length !== GROUP_HEIGHT || rootFromPath(leaf, [...siblings], bits) !== root)
      throw new RangeError(`leaf ${index} is not in its group`);
    this.#held.set(index, { leaf, siblings: [...siblings] });
  }

  /** Forgets everything after this many groups. */
  cut(groups: number): void {
    const size = groups * GROUP_LEAVES;
    if (!Number.isInteger(groups) || groups < 0 || size > this.#size)
      throw new RangeError(`the tree has fewer than ${groups} groups`);
    for (const group of this.#leaves.keys()) if (group >= groups) this.#leaves.delete(group);
    for (const index of this.#held.keys()) if (index >= size) this.#held.delete(index);
    this.#kept.forEach((row, height) => {
      row.length = Math.min(row.length, Math.floor(size / 2 ** height));
    });
    this.#size = size;
    this.#edge = undefined;
  }

  /** Takes in leaves or group roots, and returns the height from which the nodes over them are still to come. */
  #take(part: TreePart): number {
    const [row, span] = part.groups ? [part.groups, GROUP_LEAVES] : [part.leaves, 1];
    if (row.length % FIELD_BYTES !== 0) throw new RangeError('leaves are 32 bytes each');
    const size = this.#size + (row.length / FIELD_BYTES) * span;
    if (size > 2 ** this.depth) throw new RangeError('tree is full');
    if (span === 1) {
      this.#push(row);
      return KEPT_FROM;
    }
    if (this.#size % GROUP_LEAVES !== 0) throw new RangeError('no group begins here');
    const first = groupOf(this.#size);
    for (let i = 0; i < row.length / FIELD_BYTES; i++) {
      this.#kept[GROUP_HEIGHT]![first + i] = fieldAt(row, i);
    }
    this.#size = size;
    return GROUP_HEIGHT + 1;
  }

  #push(leaves: Uint8Array): void {
    for (let at = 0; at < leaves.length;) {
      const group = groupOf(this.#size);
      const row = this.#leaves.get(group) ?? new Uint8Array(GROUP_LEAVES * FIELD_BYTES);
      this.#leaves.set(group, row);
      const start = (this.#size % GROUP_LEAVES) * FIELD_BYTES;
      const some = leaves.subarray(at, at + row.length - start);
      row.set(some, start);
      this.#size += some.length / FIELD_BYTES;
      at += some.length;
    }
  }

  /** A leaf and the lowest part of its path: up to the kept nodes, or to the root of a group that is not here. */
  #bottom(index: number): { leaf: bigint; siblings: readonly bigint[] } {
    const held = this.#held.get(index);
    if (held) return held;
    if (!this.#leaves.has(groupOf(index))) throw new Error(`no path is known for leaf ${index}`);
    const rows = this.#block(Math.floor(index / BLOCK));
    return {
      leaf: rows[0]![index % BLOCK]!,
      siblings: Array.from(
        { length: KEPT_FROM },
        (_, height) => rows[height]![siblingOf(index, height) % (BLOCK >> height)]!,
      ),
    };
  }

  /** The leaves of a block of 32 and the nodes over them, by height; empty places hold the zero hashes. */
  #block(position: number): bigint[][] {
    const first = position * BLOCK;
    const group = this.#leaves.get(groupOf(first))!;
    const rows = [
      Array.from({ length: BLOCK }, (_, i) =>
        first + i < this.#size ? fieldAt(group, (first + i) % GROUP_LEAVES) : this.zeros[0]!,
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
