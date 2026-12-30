import { describe, expect, it } from 'vitest';

import { BLS12_381_R, IncrementalMerkleTree, hashNode } from '@moor/circuits';

import { fieldAt, fieldBytes } from '../src/field-bytes';
import { NoteTree, nodesOver } from '../src/note-tree';
import type { TreePart } from '../src/note-tree';

const parents = (level: number, nodes: Uint8Array) =>
  fieldBytes(
    Array.from({ length: nodes.length / 64 }, (_, i) =>
      hashNode(level, fieldAt(nodes, 2 * i), fieldAt(nodes, 2 * i + 1)),
    ),
  );

const leaf = (i: number) =>
  (BigInt(i + 1) * 0x9e3779b97f4a7c15f39cc0605cedc834n ** 2n) % BLS12_381_R;

/** The tree after stretches of these sizes, the tree it has to agree with, and what it said to save. */
async function grown(sizes: number[], depth = 32) {
  const [tree, reference] = [new NoteTree(depth), new IncrementalMerkleTree(depth)];
  const saved: TreePart[] = [];
  for (const size of sizes) {
    const added = Array.from({ length: size }, (_, i) => leaf(tree.size + i));
    const leaves = fieldBytes(added);
    const nodes = await nodesOver(tree.size, leaves, depth, parents);
    saved.push({ leaves, nodes: tree.append({ leaves, nodes }) });
    reference.insertMany(added);
    expect(tree.root).toBe(reference.root);
  }
  return { tree, reference, saved };
}

describe('NoteTree', () => {
  it('has the root and the paths of the plain tree, however the leaves come in', async () => {
    const { tree, reference } = await grown([1, 4, 26, 1, 1, 31, 64, 5, 200, 0, 3]);
    expect(tree.size).toBe(reference.size);
    for (let i = 0; i < tree.size; i += 7) expect(tree.path(i)).toEqual(reference.path(i));
    expect(tree.path(tree.size - 1)).toEqual(reference.path(tree.size - 1));
    expect(() => tree.path(tree.size)).toThrow(RangeError);
    expect(() => tree.path(-1)).toThrow(RangeError);
  });

  it('is empty at first', () => {
    expect(new NoteTree().root).toBe(new IncrementalMerkleTree().root);
  });

  it('can be filled to the last leaf', async () => {
    const { tree, reference } = await grown([60, 60, 8], 7);
    for (let i = 0; i < 128; i++) expect(tree.path(i)).toEqual(reference.path(i));
    expect(() => tree.append({ leaves: fieldBytes([1n]), nodes: new Uint8Array() })).toThrow(
      'full',
    );
  });

  it('comes back from what was saved, and goes on from there', async () => {
    const { tree, reference, saved } = await grown([5, 90, 33, 170]);
    const back = new NoteTree();
    for (const part of saved) back.restore(part);
    expect(back.root).toBe(tree.root);
    expect(back.path(100)).toEqual(tree.path(100));
    const more = Array.from({ length: 50 }, (_, i) => leaf(1_000 + i));
    const leaves = fieldBytes(more);
    back.append({ leaves, nodes: await nodesOver(back.size, leaves, 32, parents) });
    reference.insertMany(more);
    expect(back.root).toBe(reference.root);
    expect(back.path(290)).toEqual(reference.path(290));
  });

  it('refuses nodes of other leaves, and gives no path through a damaged one', async () => {
    const { saved } = await grown([64, 64, 3]);
    const short = new NoteTree();
    expect(() => short.restore({ ...saved[0]!, nodes: saved[0]!.nodes.subarray(32) })).toThrow();
    expect(() => new NoteTree().append({ ...saved[0]!, nodes: new Uint8Array(32) })).toThrow();
    const damaged = new NoteTree();
    const nodes = saved[0]!.nodes.slice();
    nodes[0]! ^= 1;
    damaged.restore({ ...saved[0]!, nodes });
    damaged.restore(saved[1]!);
    expect(() => damaged.path(40)).toThrow('damaged');
  });
});
