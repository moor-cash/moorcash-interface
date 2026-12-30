// The heavy arithmetic of a scan: compiled (../scan-kernel), or in JavaScript where that does not run.
import {
  POSEIDON2_T3_ROUND_CONSTANTS,
  TREE_DEPTH,
  domainValue,
  hashNode,
  nodeTag,
  noteCommitment,
  outputRho,
} from '@moor/circuits';

import { bytesEqual, concatBytes } from './bytes';
import { evmChain } from './chain';
import { encryptNote, isEncryptedTo, isSentBy, sealNote } from './encryption';
import { FIELD_BYTES, fieldAt, fieldBytes } from './field-bytes';
import { deriveShieldedKeys, newPaymentAddress } from './keys';
import type { ViewingKeys } from './keys';
import { breather } from './pace';
import { ownMarkKey, withMarks } from './marks';
import type { MarkKind } from './marks';
import { GROUP_LEAVES } from './note-tree';
import {
  GROUP_HEADER_BYTES,
  ROW_COUNT_AT,
  readOpenGroup,
  rowOf,
  searchGroup,
  waysOf,
} from './pool-list';
import type { ListSearch, SearchedGroup } from './pool-list';
import { OUTPUT_BYTES, RECEIVED, SENT } from './pool-page';

export type FinderKeys = Pick<ViewingKeys, 'ivk' | 'ovk'>;

export interface ScanKernel {
  /** The ways each output opens with these keys: RECEIVED, SENT, both added up, or 0. OUTPUT_BYTES each. */
  find(keys: FinderKeys, outputs: Uint8Array): Uint8Array | Promise<Uint8Array>;
  /** The ways each row of a group of the short list (pool-list.ts) is an account's own, in the same manner. */
  search(keys: FinderKeys, group: Uint8Array): Uint8Array | Promise<Uint8Array>;
  /** Hashes a row of tree nodes at `level` two and two. */
  parents(level: number, nodes: Uint8Array): Uint8Array | Promise<Uint8Array>;
}

/** Looks through groups of the short list with a kernel. */
export const listSearch =
  (keys: FinderKeys, kernel: Pick<ScanKernel, 'search'>): ListSearch =>
  async (groups, known) => {
    const searched: SearchedGroup[] = [];
    for (const [i, group] of groups.entries()) {
      const ways = await kernel.search(keys, group);
      searched.push(searchGroup(group, ways, known - i * GROUP_LEAVES));
    }
    return searched;
  };

/** About a hundred times slower than the compiled one, with pauses for whatever else the thread has to do. */
export const slowKernel: ScanKernel = {
  async find({ ivk, ovk }, outputs) {
    const pause = breather();
    const found = new Uint8Array(outputs.length / OUTPUT_BYTES);
    for (let i = 0; i < found.length; i++) {
      const output = outputs.subarray(i * OUTPUT_BYTES, (i + 1) * OUTPUT_BYTES);
      const ciphertext = output.subarray(FIELD_BYTES);
      found[i] =
        (isEncryptedTo(ciphertext, ivk) ? RECEIVED : 0) |
        (isSentBy(ciphertext, ovk, fieldAt(output, 0)) ? SENT : 0);
      await pause();
    }
    return found;
  },
  async search(keys, group) {
    const pause = breather();
    const { rows } = readOpenGroup(group);
    const found = new Uint8Array(rows.length);
    for (const [i, row] of rows.entries()) {
      found[i] = waysOf(row, keys);
      await pause();
    }
    return found;
  },
  async parents(level, nodes) {
    const pause = breather();
    const out: bigint[] = [];
    for (let i = 0; i < nodes.length / FIELD_BYTES; i += 2) {
      out.push(hashNode(level, fieldAt(nodes, i), fieldAt(nodes, i + 1)));
      await pause();
    }
    return fieldBytes(out);
  },
};

/** What scan-kernel/src/lib.rs exports. Every argument is an address or a count. */
interface Exports {
  memory: WebAssembly.Memory;
  allocate(size: number): number;
  release(at: number, size: number): void;
  find(keys: number, outputs: number, count: number, out: number): void;
  search(keys: number, rows: number, size: number, count: number, out: number): number;
  hasher(constants: number): number;
  parents(hasher: number, level: number, nodes: number, count: number, out: number): number;
}

/** The tree hash of the compiled kernel alone, for a server that makes the roots of a pool's groups. */
export function treeHasher(module: WebAssembly.Module): CompiledKernel['parents'] {
  const kernel = new CompiledKernel(new WebAssembly.Instance(module));
  if (!hashesRight(kernel)) throw new Error('the kernel does not compute what it should');
  return (level, nodes) => kernel.parents(level, nodes);
}

function hashesRight(kernel: CompiledKernel): boolean {
  const nodes = fieldBytes([1n, 2n, 3n, 4n]);
  return bytesEqual(
    kernel.parents(7, nodes),
    fieldBytes([hashNode(7, 1n, 2n), hashNode(7, 3n, 4n)]),
  );
}

class CompiledKernel implements ScanKernel {
  readonly #wasm: Exports;
  readonly #hasher: number;

  constructor(instance: WebAssembly.Instance) {
    this.#wasm = instance.exports as unknown as Exports;
    const constants = [
      ...POSEIDON2_T3_ROUND_CONSTANTS.flat(),
      ...Array.from({ length: TREE_DEPTH }, (_, level) => nodeTag(level)),
    ];
    let hasher = 0;
    this.#run([fieldBytes(constants)], 0, (at) => (hasher = this.#wasm.hasher(at)));
    if (hasher === 0) throw new Error('the kernel refused the constants of the tree hash');
    this.#hasher = hasher;
  }

  find({ ivk, ovk }: FinderKeys, outputs: Uint8Array): Uint8Array {
    const count = outputs.length / OUTPUT_BYTES;
    if (!Number.isInteger(count) || ovk.length !== 32) throw new RangeError('malformed outputs');
    const keys = concatBytes(fieldBytes([ivk]), ovk);
    return this.#run([keys, outputs], count, (key, at, out) =>
      this.#wasm.find(key, at, count, out),
    );
  }

  search({ ivk, ovk }: FinderKeys, group: Uint8Array): Uint8Array {
    const keys = concatBytes(fieldBytes([ivk]), ownMarkKey(ovk));
    const rows = group.subarray(GROUP_HEADER_BYTES);
    const count = group[ROW_COUNT_AT]! | (group[ROW_COUNT_AT + 1]! << 8);
    return this.#run([keys, rows], count, (key, at, out) => {
      if (this.#wasm.search(key, at, rows.length, count, out) === 0) {
        throw new RangeError('a group of the list has a wrong length');
      }
    });
  }

  parents(level: number, nodes: Uint8Array): Uint8Array {
    const count = nodes.length / (2 * FIELD_BYTES);
    if (!Number.isInteger(count) || level < 0 || level >= TREE_DEPTH) {
      throw new RangeError('malformed nodes');
    }
    return this.#run([nodes], count * FIELD_BYTES, (at, out) => {
      if (this.#wasm.parents(this.#hasher, level, at, count, out) === 0) {
        throw new RangeError('a node is not a field element');
      }
    });
  }

  /** Puts the inputs into the kernel's memory, and takes `size` bytes out of it. */
  #run(inputs: Uint8Array[], size: number, job: (...at: number[]) => void): Uint8Array {
    const sizes = [...inputs.map(({ length }) => length), size];
    const places: number[] = [];
    try {
      for (const length of sizes) {
        const at = this.#wasm.allocate(length);
        if (at === 0) throw new Error('the kernel is out of memory');
        places.push(at);
      }
      const memory = () => new Uint8Array(this.#wasm.memory.buffer);
      inputs.forEach((input, i) => memory().set(input, places[i]));
      job(...places);
      const out = places[inputs.length]!;
      return memory().slice(out, out + size);
    } finally {
      places.forEach((at, i) => this.#wasm.release(at, sizes[i]!));
    }
  }
}

const madeUpKeys = () =>
  [1, 2].map((seed) => deriveShieldedKeys(new Uint8Array(64).fill(seed), evmChain(1n)));

/** A group with a row of each kind the search tells apart: sent by an account, paying it, wide, and neither. */
function sampleRows() {
  const [own, other] = madeUpKeys();
  const domain = domainValue(1, 1n, new Uint8Array(32));
  const row = (nullifier: bigint, from: ViewingKeys, to: ViewingKeys[], kind: MarkKind) => {
    const sealed = to.map((keys, i) => {
      const recipient = newPaymentAddress(keys);
      const rho = outputRho([nullifier, 2n, 3n], i);
      const rseed = new Uint8Array(32).fill(i);
      const note = { value: 1n, assetId: 2n, owner: recipient.ownerD, rho, rseed, label: 3n };
      return sealNote({ note, recipient, domain, ovk: from.ovk });
    });
    const ciphertexts = withMarks(sealed, { ovk: from.ovk, nullifier, kind });
    return rowOf(
      nullifier,
      ciphertexts.map((ciphertext) => ({ ciphertext })),
    );
  };
  const [us, them] = [own!, other!];
  const rows = [
    row(1n, us, [us, us, us, us, us], 'own'),
    row(2n, them, [us, them, them, them, them], 'payment'),
    row(3n, them, [them, them, them, us, them], 'wide'),
    row(4n, them, [them, us, them, them, them], 'payment'),
  ];
  const header = new Uint8Array(GROUP_HEADER_BYTES);
  header[ROW_COUNT_AT] = rows.length;
  return { keys: us, group: concatBytes(header, ...rows) };
}

/** Outputs to and from an account made up for the purpose, and one that is not its own. */
function sample() {
  const [own, other] = madeUpKeys();
  const domain = domainValue(1, 1n, new Uint8Array(32));
  const outputs = [
    { to: own!, from: other! },
    { to: other!, from: own! },
    { to: own!, from: own! },
    { to: other!, from: other! },
  ].map(({ to, from }, i) => {
    const recipient = newPaymentAddress(to);
    const rseed = new Uint8Array(32).fill(i);
    const rho = outputRho([1n, 2n, 3n], i);
    const note = { value: 1n, assetId: 2n, owner: recipient.ownerD, rho, rseed, label: 3n };
    return concatBytes(
      fieldBytes([noteCommitment(domain, note)]),
      encryptNote({ note, recipient, domain, ovk: from.ovk }),
    );
  });
  return { keys: own!, outputs: concatBytes(...outputs) };
}

/**
 * The compiled kernel, once it has shown on this device that it finds what it should: an output it overlooks would be
 * money its owner does not see.
 */
export async function loadScanKernel(wasm: BufferSource): Promise<ScanKernel> {
  const { instance } = await WebAssembly.instantiate(wasm);
  const kernel = new CompiledKernel(instance);
  const { keys, outputs } = sample();
  const rows = sampleRows();
  const right =
    bytesEqual(kernel.find(keys, outputs), Uint8Array.of(RECEIVED, SENT, RECEIVED | SENT, 0)) &&
    bytesEqual(kernel.search(rows.keys, rows.group), Uint8Array.of(SENT, RECEIVED, RECEIVED, 0)) &&
    hashesRight(kernel);
  if (!right) throw new Error('the kernel does not compute what it should');
  return kernel;
}
