import { beforeAll, describe, expect, it } from 'vitest';

import { MemoryStore, saveOf } from '../src/index';
import type { ScanState, ShieldedKeys } from '../src/index';
import { GROUP_HEIGHT } from '../src/note-tree';
import { POOL, usdcAsset } from './fake-chain';
import {
  List,
  LongChain,
  alice,
  bob,
  busyPool,
  byList,
  inFull,
  listOptions,
  scan,
  story,
} from './long-chain';

const stateOf = async (source: LongChain, keys: ShieldedKeys): Promise<ScanState> => {
  const { findNotes } = await listOptions(keys, new List());
  return (await (await scan(source, keys, { findNotes })).store.load())!;
};

// Thousands of leaves are hashed in JavaScript to make the pool.
describe('a save', { timeout: 60_000 }, () => {
  const save = saveOf(alice, POOL);
  let source: LongChain;
  let list: List;
  let state: ScanState;
  beforeAll(async () => {
    source = await busyPool();
    list = await List.of(source);
    state = await stateOf(source, alice);
  }, 60_000);

  it('holds all but the tree, and a way through its group for each note', async () => {
    const opened = (await save.open((await save.seal(state))!))!;
    const { tree: _, nextBlock: __, notes, ...rest } = state;
    expect(opened).toEqual({
      ...rest,
      tree: [],
      nextBlock: 0n,
      known: source.tree.size,
      notes: notes.map((note) => expect.objectContaining(note) as unknown),
    });
    const last = Math.floor(source.tree.size / 2 ** GROUP_HEIGHT);
    for (const { spent, position, siblings } of opened.notes)
      expect(siblings?.length).toBe(
        spent || position >= last * 2 ** GROUP_HEIGHT ? undefined : 32 * GROUP_HEIGHT,
      );
  });

  it('is what a new device goes on from', async () => {
    const early = new LongChain();
    const half = source.log[Math.floor(source.log.length / 2)]!.blockNumber;
    early.adopt(source.log.filter((e) => e.blockNumber <= half));
    source.remember(early.tree.root);
    for (const keys of [alice, bob]) {
      const theirs = saveOf(keys, POOL);
      const saved = await theirs.open((await theirs.seal(await stateOf(early, keys)))!);
      const store = new MemoryStore();
      const options = await listOptions(keys, list);
      source.requests.length = 0;
      const { scanner } = await byList(source, keys, list, {
        ...options,
        store,
        list: { ...options.list, saved: () => Promise.resolve(saved) },
      });
      expect(story(scanner)).toEqual(await inFull(source, keys));
      expect(list.asked).toContain('roots 0+5');
    }
  });

  it('that is further than the list, keeps what lies between', async () => {
    const early = new LongChain();
    const half = source.log[Math.floor(source.log.length / 2)]!.blockNumber;
    early.adopt(source.log.filter((e) => e.blockNumber <= half));
    const shorter = await List.of(early);
    const saved = (await save.open((await save.seal(state))!))!;
    const end = Math.floor(early.tree.size / 2 ** GROUP_HEIGHT) * 2 ** GROUP_HEIGHT;
    expect(saved.notes.some((n) => !n.spent && n.siblings && n.position >= end)).toBe(true);
    const options = await listOptions(alice, shorter);
    source.requests.length = 0;
    const { scanner } = await byList(source, alice, shorter, {
      ...options,
      list: { ...options.list, saved: () => Promise.resolve(saved) },
    });
    expect(story(scanner)).toEqual(await inFull(source, alice));
    const owned = saved.notes.filter((note) => !note.spent);
    for (const { position } of owned) expect(scanner.tree.hasPath(position)).toBe(true);
  });

  it('that is not of this pool, is left aside', async () => {
    const other = new LongChain();
    other.fund(alice, [[9n, usdcAsset]]);
    other.strangersTo(2_000);
    const saved = await save.open((await save.seal(await stateOf(other, alice)))!);
    expect(saved!.notes).toHaveLength(1);
    const options = await listOptions(alice, list);
    const { scanner } = await byList(source, alice, list, {
      ...options,
      list: { ...options.list, saved: () => Promise.resolve(saved) },
    });
    expect(story(scanner)).toEqual(await inFull(source, alice));
  });

  it('is of no use when it does not come or is older than what is here', async () => {
    const options = await listOptions(alice, list);
    const saved = () => Promise.reject(new Error('down'));
    const { scanner } = await byList(source, alice, list, {
      ...options,
      list: { ...options.list, saved },
    });
    expect(story(scanner)).toEqual(await inFull(source, alice));
  });

  it('opens for its account and pool only, and whole', async () => {
    const sealed = (await save.seal(state))!;
    expect(await saveOf(bob, POOL).open(sealed)).toBeUndefined();
    const elsewhere = `0x${'9'.repeat(40)}` as const;
    expect(await saveOf(alice, elsewhere).open(sealed)).toBeUndefined();
    for (const at of [0, 30, sealed.length - 1]) {
      const damaged = sealed.slice();
      damaged[at]! ^= 1;
      expect(await save.open(damaged)).toBeUndefined();
    }
    expect(await save.open(sealed.slice(0, 20))).toBeUndefined();
    expect(await save.open(new Uint8Array())).toBeUndefined();
  });

  it('tells its size in five steps only, and is not made when it is too long', async () => {
    const lengthOf = async (sent: number) =>
      (await save.seal({ ...state, sent: many(state, sent) }))?.length;
    expect(await lengthOf(0)).toBe(4 * 1_024);
    expect(await lengthOf(1)).toBe(4 * 1_024);
    expect(await lengthOf(100)).toBe(16 * 1_024);
    expect(await lengthOf(8_000)).toBe(1_024 * 1_024);
    expect(await lengthOf(40_000)).toBeUndefined();
  });

  it('lies at the hash of what it takes to write it, the same on each device', async () => {
    const digest = await crypto.subtle.digest('SHA-256', save.token as BufferSource);
    expect(await save.id()).toBe(Buffer.from(digest).toString('hex'));
    expect(save.token).toEqual(saveOf(alice, POOL).token);
    expect(save.token).not.toEqual(saveOf(bob, POOL).token);
    expect(save.token).not.toEqual(saveOf(alice, `0x${'9'.repeat(40)}`).token);
  });
});

/** Payments nothing can compress. */
function many(state: ScanState, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    ...state.sent[0]!,
    position: i,
    commitment: BigInt(
      `0x${Buffer.from(crypto.getRandomValues(new Uint8Array(31))).toString('hex')}`,
    ),
  }));
}
