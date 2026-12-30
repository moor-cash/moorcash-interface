import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { GroupRoots, loadParents } from '../src/roots';
import { groupRoots } from './bytes';

const kernel = new URL('../../../packages/shielded/src/scan-kernel.wasm', import.meta.url);

it('makes the roots of the groups a few leaves at a time, and goes on from what it kept', async () => {
  const parents = loadParents(new WebAssembly.Module(readFileSync(kernel)));
  const leaves = Array.from({ length: 2_100 }, (_, i) => BigInt(i) * 7_919n ** 5n + 1n);
  const roots: Uint8Array[] = [];
  let builder = new GroupRoots(parents);
  for (let at = 0, size = 1; at < leaves.length; at += size, size = (size * 5) % 113) {
    roots.push(...builder.add(leaves.slice(at, at + size)));
    builder = new GroupRoots(parents, builder.leaves, builder.nodes);
  }
  expect(roots).toEqual(await groupRoots(leaves, parents));
  expect(builder.leaves).toBe(2_100);
});
