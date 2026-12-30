import { treeHasher } from '@moor/shielded/scan-kernel';

export { treeHasher as loadParents };
type Parents = ReturnType<typeof treeHasher>;

const NODE_BYTES = 32;
/** Levels below the root of a group of 1,024 leaves. */
const LEVELS = 10;

/**
 * The root of each group, worked out as its leaves come in: a whole group at once would take longer than one run may.
 * All it has to keep is the node of each level that still waits for the one beside it.
 */
export class GroupRoots {
  constructor(
    private readonly parents: Parents,
    public leaves = 0,
    readonly nodes = new Uint8Array(LEVELS * NODE_BYTES),
  ) {}

  /** Takes in the leaves that follow, and returns the roots of the groups they fill. */
  add(commitments: readonly bigint[]): Uint8Array[] {
    let index = this.leaves;
    let nodes = leafBytes(commitments);
    this.leaves += commitments.length;
    for (let level = 0; level < LEVELS; level++) {
      const waiting = this.nodes.subarray(level * NODE_BYTES, (level + 1) * NODE_BYTES);
      if (nodes.length > 0 && index % 2 === 1) {
        nodes = joined(waiting, nodes);
        index--;
      }
      if (nodes.length % (2 * NODE_BYTES) !== 0) {
        waiting.set(nodes.subarray(-NODE_BYTES));
        nodes = nodes.subarray(0, -NODE_BYTES);
      }
      if (nodes.length > 0) nodes = this.parents(level, nodes);
      index = Math.floor(index / 2);
    }
    return Array.from({ length: nodes.length / NODE_BYTES }, (_, i) =>
      nodes.slice(i * NODE_BYTES, (i + 1) * NODE_BYTES),
    );
  }
}

function joined(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/** 32 bytes each, little-endian. */
function leafBytes(commitments: readonly bigint[]): Uint8Array {
  const out = new Uint8Array(commitments.length * NODE_BYTES);
  const view = new DataView(out.buffer);
  commitments.forEach((commitment, i) => {
    for (let word = 0; word < 4; word++) {
      const at = i * NODE_BYTES + word * 8;
      view.setBigUint64(at, BigInt.asUintN(64, commitment >> BigInt(word * 64)), true);
    }
  });
  return out;
}
