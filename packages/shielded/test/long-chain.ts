import { expect } from 'vitest';

import {
  MemoryStore,
  Scanner,
  deriveShieldedKeys,
  encodeAddress,
  newPaymentAddress,
} from '../src/index';
import type {
  PoolEvent,
  PreparedTransaction,
  ScannerOptions,
  ShieldedKeys,
  ShieldedStore,
  ViewingKeys,
} from '../src/index';
import { GROUP_LEAVES } from '../src/note-tree';
import { fieldBytes } from '../src/field-bytes';
import { FILE_GROUPS, NAME_GROUPS } from '../src/list-reader';
import type { ListHead, ListSource } from '../src/list-reader';
import { GroupBuilder, listDigest, piecesOf } from '../src/pool-list';
import { listSearch } from '../src/scan-kernel';
import type { ListedTransaction, PoolList } from '../src/transaction-list';
import {
  DAI,
  FakeChain,
  USDC,
  accountOn,
  chain,
  compiledKernel,
  domain,
  quickFinder,
  usdcAsset,
} from './fake-chain';

/** A pool with thousands of transactions of other people, which are made of noise and cost next to nothing. */
export class LongChain extends FakeChain {
  readonly #roots = new Set<bigint>();
  #seed = 7;

  #noise(bytes: number): Uint8Array {
    const out = new Uint8Array(bytes);
    for (let i = 0; i < bytes; i++) {
      this.#seed = (this.#seed * 48_271) % 2_147_483_647;
      out[i] = this.#seed >> 8;
    }
    return out;
  }

  /** One transaction for each number, of so many leaves, ten blocks apart. The pool knows the root after the last. */
  strangers(leafCounts: readonly number[]): void {
    const all: bigint[] = [];
    let leafIndex = this.tree.size;
    for (const leaves of leafCounts) {
      this.block += 10n;
      const at = {
        blockNumber: this.block,
        blockTimestamp: FakeChain.timeOf(this.block),
        transactionHash: FakeChain.hashOf(this.block),
      };
      let logIndex = 0;
      const number = () => BigInt(`0x${Buffer.from(this.#noise(31)).toString('hex')}`);
      for (let i = 0; i < 3; i++) {
        this.log.push({ ...at, type: 'nullifier', logIndex: logIndex++, nullifier: number() });
      }
      const [tokenIn, tokenOut] = [`0x${'1'.repeat(40)}`, `0x${'2'.repeat(40)}`] as const;
      const swap = { tokenIn, tokenOut, amountIn: 2n, amountOut: 2n, minOut: 1n, swapFee: 0n };
      if (leaves === 6) this.log.push({ ...at, ...swap, type: 'swap', logIndex: logIndex++ });
      const commitments = Array.from({ length: leaves }, number);
      all.push(...commitments);
      commitments.forEach((commitment, i) => {
        const output = { ...at, logIndex: logIndex++, leafIndex: leafIndex++, commitment };
        const ciphertext = this.#noise(348);
        const assetId = OTHER_ASSET;
        this.log.push(
          i === 5
            ? { ...output, ciphertext, type: 'surplus', value: 1n, assetId }
            : { ...output, ciphertext, type: 'commitment' },
        );
      });
    }
    this.tree.insertMany(all);
    this.#roots.add(this.tree.root);
  }

  /** The same blocks as another chain's. */
  adopt(log: readonly PoolEvent[]): void {
    this.log.push(...log);
    this.tree.insertMany(log.flatMap((e) => ('commitment' in e ? [e.commitment] : [])));
    this.#roots.add(this.tree.root);
    this.block = log.at(-1)!.blockNumber;
  }

  /** The chain had this root at a time it did not write down. */
  remember(root: bigint): void {
    this.#roots.add(root);
  }

  /** Strangers until the next transaction begins at `leaf`. */
  strangersTo(leaf: number): void {
    const missing = leaf - this.tree.size;
    const sixes = missing % 5;
    if (missing < sixes * 6) throw new Error(`there is no way to leaf ${leaf}`);
    this.strangers([
      ...Array.from({ length: sixes }, () => 6),
      ...Array.from({ length: (missing - sixes * 6) / 5 }, () => 5),
    ]);
  }

  /** The forwarder pays out a one-time address, in a block of its own. */
  payOut(account: `0x${string}`): void {
    this.block += 1n;
    this.log.push({ type: 'settled', account, blockNumber: this.block, logIndex: 0 });
  }

  override async isKnownRoot(root: bigint): Promise<boolean> {
    return (await super.isKnownRoot(root)) || this.#roots.has(root);
  }

  leafCount(block: bigint): Promise<number> {
    const isLeaf = (e: PoolEvent) => e.type === 'commitment' || e.type === 'surplus';
    return Promise.resolve(this.log.filter((e) => isLeaf(e) && e.blockNumber <= block).length);
  }
}

/** The id the asset of `strangers`' swaps has. */
export const OTHER_ASSET = 1n;

/** What a builder makes of the chain as it is, and serves. */
export class List implements ListSource {
  blobs: Uint8Array[] = [];
  transactions: ListedTransaction[] = [];
  /** The last block the builder has read. */
  newestTo = 0n;
  rootsOf = new Uint8Array();
  /** What was asked for. */
  readonly asked: string[] = [];
  down = false;

  static async of(chain: LongChain): Promise<List> {
    const list = new List();
    await list.follow(chain);
    return list;
  }

  async follow(chain: LongChain): Promise<void> {
    this.blobs = new GroupBuilder().add(chain.log);
    this.newestTo = chain.block;
    let count = 0;
    this.transactions = chain.log.flatMap((e, i) => {
      if ('commitment' in e) count++;
      if (chain.log[i + 1]?.blockNumber === e.blockNumber || !e.transactionHash) return [];
      return { block: Number(e.blockNumber), leaves: count, hash: e.transactionHash };
    });
    const kernel = await compiledKernel();
    const commitments = chain.log.flatMap((e) => ('commitment' in e ? [e.commitment] : []));
    const leaves = fieldBytes(commitments.slice(0, this.blobs.length * GROUP_LEAVES));
    let row = leaves;
    for (let level = 0; level < 10; level++) row = await kernel.parents(level, row);
    this.rootsOf = row.slice();
  }

  async head(): Promise<ListHead | undefined> {
    this.asked.push('head');
    if (this.down) throw new Error('down');
    const pieces = await piecesOf(this.blobs);
    return { groups: this.blobs.length, pieces, digest: await listDigest(pieces) };
  }

  groups(first: number, count: number): Promise<Uint8Array[]> {
    this.asked.push(`groups ${first}+${count}`);
    if (Math.floor(first / FILE_GROUPS) !== Math.floor((first + count - 1) / FILE_GROUPS))
      throw new Error('groups of two files');
    if (this.down) return Promise.reject(new Error('down'));
    return Promise.resolve(this.blobs.slice(first, first + count));
  }

  /** Those with leaves from `first` groups on, and the one that ends there. */
  #from(first: number) {
    return this.transactions.filter(({ leaves }) => leaves >= first * GROUP_LEAVES);
  }

  names(first: number, count: number): Promise<ListedTransaction[]> {
    this.asked.push(`names ${first}+${count}`);
    if (first % NAME_GROUPS !== 0 || count > NAME_GROUPS) throw new Error('not a file of names');
    if (this.down) return Promise.reject(new Error('down'));
    const end = this.#from(first + count)[0]?.leaves ?? Infinity;
    return Promise.resolve(this.#from(first).filter(({ leaves }) => leaves <= end));
  }

  newest(): Promise<PoolList | undefined> {
    this.asked.push('newest');
    if (this.down) return Promise.reject(new Error('down'));
    const transactions = this.#from(this.blobs.length - 1);
    return Promise.resolve({ to: Number(this.newestTo), transactions });
  }

  roots(first: number, count: number): Promise<Uint8Array> {
    this.asked.push(`roots ${first}+${count}`);
    if (this.down) return Promise.reject(new Error('down'));
    return Promise.resolve(this.rootsOf.slice(first * 32, (first + count) * 32));
  }
}

export async function listOptions(keys: ViewingKeys, source: ListSource, worthFrom = 0) {
  const kernel = await compiledKernel();
  return {
    findNotes: quickFinder(keys),
    list: { source, search: listSearch(keys, kernel), kernel: compiledKernel, worthFrom },
  };
}

export const [alice, bob, carol, dave] = [1, 2, 3, 4].map((seed) =>
  deriveShieldedKeys(new Uint8Array(64).fill(seed), chain),
) as [ShieldedKeys, ShieldedKeys, ShieldedKeys, ShieldedKeys];
export const to = (keys: ShieldedKeys) => encodeAddress(newPaymentAddress(keys));

export async function scan(
  source: LongChain,
  keys: ShieldedKeys,
  options: Partial<ScannerOptions> = {},
) {
  const store = options.store ?? new MemoryStore();
  const base = { confirmations: 0n, keys, domain, source, store };
  const scanner = await Scanner.open({ ...base, pageSize: 1_000_000n, ...options });
  const result = await scanner.sync();
  return { scanner, store, result };
}

/** All an account has to show, whatever way it was read. */
export function story(scanner: Scanner) {
  const notes = scanner.notes({ includeSpent: true }).map(({ siblings: _, ...note }) => note);
  return {
    notes,
    paths: scanner.notes().map(({ position }) => scanner.tree.path(position)),
    root: scanner.tree.root,
    sent: scanner.sent(),
    swaps: scanner.swaps(),
    transfers: scanner.transfers(),
    withdrawals: scanner.openWithdrawals(),
  };
}

export const inFull = async (source: LongChain, keys: ShieldedKeys) => {
  const { findNotes } = await listOptions(keys, new List());
  return story((await scan(source, keys, { findNotes })).scanner);
};
/** A scan that may use the list, and whether it did. */
export async function tryList(
  source: LongChain,
  keys: ShieldedKeys,
  list: List,
  options: Partial<ScannerOptions> = {},
) {
  const scanned = await scan(source, keys, { ...(await listOptions(keys, list)), ...options });
  // The scan says so itself: what it goes on from has the stamp of the list.
  const { store } = scanned.scanner as unknown as { store: ShieldedStore };
  return { ...scanned, used: (await store.load())?.list?.groups };
}

/** A scan by the whole list. Falling back to the chain would come to the same and hide a fault. */
export async function byList(...args: Parameters<typeof tryList>) {
  const scanned = await tryList(...args);
  expect(scanned.used).toBe(args[2].blobs.length);
  return scanned;
}

/** Five groups and a bit, with four of the account's transactions in them, two payments to it, and a swap. */
export async function busyPool() {
  const source = new LongChain();
  const { findNotes } = await listOptions(alice, new List());
  const { builder, scanner } = await accountOn(source, alice, {
    findNotes,
    // The chain knows its root at the ends of what is added at once, so nothing is asked in between.
    pageSize: 1_000_000n,
  });
  const include = async (tx: PreparedTransaction) => {
    source.include(tx);
    builder.release(tx);
    await scanner.sync();
  };
  source.strangersTo(700);
  await scanner.sync();
  await include(await builder.deposit({ token: USDC, amount: 1_000_000n }));
  source.strangersTo(GROUP_LEAVES + 500);
  await scanner.sync();
  await include(await builder.send({ to: to(bob), token: USDC, amount: 2_500_000_000n }));
  source.strangersTo(3 * GROUP_LEAVES + 11);
  source.fund(carol, [[7n, usdcAsset]]);
  await scanner.sync();
  await include(
    await builder.swap({
      ...{ tokenIn: USDC, tokenOut: DAI, amount: 1_000n, minOut: 500n },
      route: { fees: [500] },
      recipients: [{ to: to(carol), amount: 200n }],
    }),
  );
  source.strangersTo(5 * GROUP_LEAVES + 90);
  return source;
}
