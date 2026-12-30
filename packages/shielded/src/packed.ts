import { TREE_DEPTH } from '@moor/circuits';

import { fieldBytes } from './field-bytes';
import { NoteTree, nodesOver } from './note-tree';
import { isOutput, packEvents } from './pool-page';
import { slowKernel } from './scan-kernel';
import type { ScanKernel } from './scan-kernel';
import type { PoolEvent } from './scanner';

/** Whole blocks of a pool that come with the app, following the ones before them. */
export interface PackedPart {
  /** The last block it covers. */
  to: bigint;
  /** The leaves the pool had by then, and the root of its tree. */
  leaves: number;
  root: bigint;
  /** Its events (pool-page.ts). */
  load: () => Promise<Uint8Array>;
}

/** Outputs after which a part ends with its block: about 500 transactions, a megabyte. */
const PART_OUTPUTS = 2_560;

/**
 * Cuts a pool's history from its first block into parts. A longer history has the same parts but for the last one, so
 * what someone has of them already stays good.
 */
export async function packHistory(
  events: readonly PoolEvent[],
  to: bigint,
  kernel: ScanKernel = slowKernel,
  partOutputs = PART_OUTPUTS,
): Promise<(Omit<PackedPart, 'load'> & { bytes: Uint8Array })[]> {
  const cuts: PoolEvent[][] = [[]];
  let outputs = 0;
  events.forEach((event, i) => {
    if (outputs >= partOutputs && event.blockNumber !== events[i - 1]!.blockNumber) {
      cuts.push([]);
      outputs = 0;
    }
    cuts.at(-1)!.push(event);
    if (isOutput(event)) outputs++;
  });
  const tree = new NoteTree();
  const parts = [];
  for (const [i, cut] of cuts.entries()) {
    const leaves = fieldBytes(cut.filter(isOutput).map(({ commitment }) => commitment));
    const nodes = await nodesOver(tree.size, leaves, TREE_DEPTH, (l, row) =>
      kernel.parents(l, row),
    );
    tree.append({ leaves, nodes });
    parts.push({
      to: i === cuts.length - 1 ? to : cut.at(-1)!.blockNumber,
      leaves: tree.size,
      root: tree.root,
      bytes: packEvents(cut),
    });
  }
  return parts;
}
