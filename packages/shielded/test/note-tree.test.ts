import { describe, expect, it } from 'vitest';

import { BLS12_381_R, IncrementalMerkleTree, hashNode } from '@moor/circuits';

import { fieldAt, fieldBytes } from '../src/field-bytes';
import { GROUP_HEIGHT, GROUP_LEAVES, NoteTree, groupRoot, nodesOver } from '../src/note-tree';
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
  it.each([[[0]], [[3]], [[31]], [[64, 5]], [[GROUP_LEAVES]], [[GROUP_LEAVES - 2]]])(
    'proves against a few leaves more than it has, after %j',
    async (sizes) => {
      const { tree, reference } = await grown(sizes);
      const [size, root] = [tree.size, tree.root];
      for (const more of [1, 6, 40]) {
        const added = Array.from({ length: more }, (_, i) => leaf(size + i));
        const larger = tree.with(added);
        const plain = new IncrementalMerkleTree(32);
        plain.insertMany(Array.from({ length: size + more }, (_, i) => leaf(i)));
        expect(larger.root).toBe(plain.root);
        for (const i of [0, Math.max(0, size - 1), size + more - 1])
          expect(larger.path(i)).toEqual(plain.path(i));
      }
      expect([tree.size, tree.root]).toEqual([size, root]);
      expect(reference.root).toBe(root);
    },
  );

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

describe('NoteTree with groups it has only the root of', () => {
  const [DENSE, BARE] = [GROUP_LEAVES, 3 * GROUP_LEAVES];
  const all = Array.from({ length: BARE + 40 }, (_, i) => leaf(i));
  const reference = new IncrementalMerkleTree();
  reference.insertMany(all);
  const part = async (first: number, end: number) => {
    const leaves = fieldBytes(all.slice(first, end));
    return { leaves, nodes: await nodesOver(first, leaves, 32, parents) };
  };
  const roots = async (from: number, to: number) => {
    const groups = new Uint8Array((to - from) * 32);
    for (let g = from; g < to; g++) {
      const leaves = fieldBytes(all.slice(g * GROUP_LEAVES, (g + 1) * GROUP_LEAVES));
      groups.set(await groupRoot(leaves, parents), (g - from) * 32);
    }
    const nodes = await nodesOver(from, groups, 32, parents, GROUP_HEIGHT);
    return { leaves: new Uint8Array(), groups, nodes };
  };
  const below = (index: number) => reference.path(index).pathElements.slice(0, GROUP_HEIGHT);

  /** One group in full, two as their roots, and the start of a fourth. */
  async function mixed() {
    const tree = new NoteTree();
    const saved: TreePart[] = [];
    for (const added of [await part(0, DENSE), await roots(1, 3), await part(BARE, BARE + 40)])
      saved.push({ ...added, nodes: tree.append(added) });
    return { tree, saved };
  }

  it('has the root of the whole tree, and the paths of what it has in full', async () => {
    const { tree } = await mixed();
    expect(tree.size).toBe(BARE + 40);
    expect(tree.root).toBe(reference.root);
    for (const i of [0, DENSE - 1, BARE, BARE + 39])
      expect(tree.path(i)).toEqual(reference.path(i));
  });

  it('gives the path of a leaf in such a group once it is told the way up to the root', async () => {
    const { tree } = await mixed();
    const index = DENSE + 700;
    expect(tree.hasPath(index)).toBe(false);
    expect(() => tree.path(index)).toThrow('no path');
    expect(() => tree.hold(index, leaf(index + 1), below(index))).toThrow('group');
    expect(tree.hasPath(index)).toBe(false);
    tree.hold(index, leaf(index), below(index));
    expect(tree.hasPath(index)).toBe(true);
    expect(tree.path(index)).toEqual(reference.path(index));
  });

  it('comes back from what was saved', async () => {
    const { tree, saved } = await mixed();
    const back = new NoteTree();
    for (const p of saved) back.restore(p);
    expect(back.root).toBe(tree.root);
    expect(back.path(BARE + 3)).toEqual(reference.path(BARE + 3));
  });

  it('says what it has in as few parts as can be, whatever it was given', async () => {
    const { tree, saved } = await mixed();
    expect(tree.parts()).toEqual(saved);
    tree.append(
      await part(BARE, BARE + 40).then(({ leaves }) => ({ leaves, nodes: new Uint8Array() })),
    );
    const [, , last] = tree.parts();
    expect(last!.leaves.length).toBe(80 * 32);
    const back = new NoteTree();
    for (const p of tree.parts()) back.restore(p);
    expect(back.root).toBe(tree.root);
  });

  it('takes such groups only where one begins', async () => {
    const tree = new NoteTree();
    tree.append(await part(0, 5));
    const bare = await roots(1, 2);
    expect(() => tree.append(bare)).toThrow('group');
  });

  it('can go back to the end of a group and take the rest in as roots', async () => {
    const { tree } = await mixed();
    tree.hold(DENSE + 7, leaf(DENSE + 7), below(DENSE + 7));
    tree.cut(2);
    expect(tree.size).toBe(2 * GROUP_LEAVES);
    tree.append(await roots(2, 3));
    tree.append(await part(BARE, BARE + 40));
    expect(tree.root).toBe(reference.root);
    expect(tree.path(DENSE + 7)).toEqual(reference.path(DENSE + 7));
    expect(tree.path(3)).toEqual(reference.path(3));
    tree.cut(1);
    expect(tree.hasPath(DENSE + 7)).toBe(false);
    expect(tree.hasPath(3)).toBe(true);
    expect(() => tree.cut(2)).toThrow(RangeError);
  });
});
