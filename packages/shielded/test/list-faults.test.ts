import { beforeAll, describe, expect, it } from 'vitest';

import { MemoryStore } from '../src/index';
import { GROUP_HEIGHT, GROUP_LEAVES, nodesOver } from '../src/note-tree';
import { listDigest, piecesOf, readGroup } from '../src/pool-list';
import { compiledKernel, usdcAsset } from './fake-chain';
import {
  List,
  LongChain,
  bob,
  busyPool,
  byList,
  inFull,
  listOptions,
  scan,
  story,
  tryList,
} from './long-chain';

const over = async (roots: Uint8Array) => {
  const kernel = await compiledKernel();
  return nodesOver(0, roots, 32, (level, row) => kernel.parents(level, row), GROUP_HEIGHT);
};

// Thousands of leaves are hashed in JavaScript to make the pool.
describe('a short list with something wrong', { timeout: 60_000 }, () => {
  let source: LongChain;
  let list: List;
  beforeAll(async () => {
    source = await busyPool();
    list = await List.of(source);
    expect(list.blobs).toHaveLength(5);
  }, 60_000);

  const tampered = (change: (list: List) => void) => {
    const other = new List();
    other.blobs = list.blobs.map((blob) => blob.slice());
    other.rootsOf = list.rootsOf.slice();
    change(other);
    return Promise.resolve(other);
  };
  /** A list whose head says something else than its groups. */
  const lying = async (change: (list: List) => void) => {
    const other = await tampered(change);
    const head = await list.head();
    other.head = () => Promise.resolve(head);
    return other;
  };
  const rowsAt = (blob: Uint8Array) => readGroup(blob).rows.map(({ bytes }) => bytes);
  const without = (blob: Uint8Array, row: number) => {
    const rows = rowsAt(blob);
    const out = Buffer.concat([blob.subarray(0, 51), ...rows.filter((_, i) => i !== row)]);
    out.writeUInt16LE(rows.length - 1, 17);
    return new Uint8Array(out);
  };
  const hit = () => readGroup(list.blobs[1]!).rows.findIndex(({ kind }) => kind !== 'unmarked');

  it.each<[string, RegExp, () => Promise<List>]>([
    ['a row is changed', /not what its head says/, () => lying((l) => (l.blobs[2]![100]! ^= 1))],
    [
      'a row is left out',
      /not what its head says/,
      () => lying((l) => (l.blobs[1] = without(l.blobs[1]!, hit()))),
    ],
    [
      'two groups change places',
      /not what its head says/,
      () => lying((l) => l.blobs.splice(1, 2, l.blobs[2]!, l.blobs[1]!)),
    ],
    ['a group is missing', /not what its head says/, () => lying((l) => l.blobs.splice(2, 1))],
    [
      'both builders leave a row out of a group that is read',
      /cannot be searched/,
      () => tampered((l) => (l.blobs[1] = without(l.blobs[1]!, 3))),
    ],
    [
      'both builders have a row wrong in a group that is read',
      /is not on the chain what the list says/,
      // The last bytes are those of a stranger's output.
      () => tampered((l) => (l.blobs[1]![l.blobs[1]!.length - 1]! ^= 1)),
    ],
    [
      'a root is missing',
      /another number of roots/,
      () => tampered((l) => (l.rootsOf = l.rootsOf.slice(32))),
    ],
    ['the server is down', /head did not come/, () => tampered((l) => (l.down = true))],
    [
      'the server stops halfway',
      /a part of it did not come/,
      () => lying((l) => (l.groups = () => Promise.reject(new Error('down')))),
    ],
    [
      'the list is from further on than the node',
      /the node is behind it/,
      () =>
        tampered((l) => {
          const last = l.blobs.at(-1)!;
          new DataView(last.buffer).setBigUint64(8, 10_000_000n, true);
        }),
    ],
  ])('reads it all from the chain when %s', async (_, why, make) => {
    const other = await make();
    const { scanner, used } = await tryList(source, bob, other);
    expect(used).toBeUndefined();
    expect(scanner.listError?.message).toMatch(why);
    expect(other.asked.length).toBeGreaterThan(0);
    expect(story(scanner)).toEqual(await inFull(source, bob));
    expect(source.requests.at(-1)![0]).toBeLessThan(200n);
  });

  describe('on a node that gets a payment wrong', () => {
    /** The chain, with a byte of the payment changed that no row shows, in so many answers. */
    const mistaken = (times: number) => {
      const other = new LongChain();
      other.adopt(source.log);
      other.events = async (from, to) => {
        const events = await source.events(from, to);
        const paid = events.findIndex((e) => 'leafIndex' in e && e.leafIndex === bobsLeaf);
        const event = events[paid];
        if (event?.type !== 'commitment' || times-- <= 0) return events;
        const ciphertext = event.ciphertext.slice();
        ciphertext[100]! ^= 1;
        return events.with(paid, { ...event, ciphertext });
      };
      return other;
    };
    let bobsLeaf: number;
    beforeAll(async () => {
      bobsLeaf = (await scan(source, bob)).scanner.notes()[0]!.position;
    });

    it('once, asks for that group again', async () => {
      const { scanner } = await byList(mistaken(1), bob, list);
      expect(scanner.listError).toBeUndefined();
      expect(story(scanner)).toEqual(await inFull(source, bob));
    });

    it('every time, does not go by the list', async () => {
      const { scanner, used } = await tryList(mistaken(Infinity), bob, list);
      expect(used).toBeUndefined();
      expect(scanner.listError?.message).toMatch(/is not on the chain what the list says/);
    });
  });

  it('takes no root for right that the pool never had, in groups it does not read too', async () => {
    const why = new Set<string>();
    for (let group = 0; group < 5; group++) {
      const other = await tampered((l) => (l.rootsOf[group * 32]! ^= 1));
      const { scanner, used } = await tryList(source, bob, other);
      expect(used).toBeUndefined();
      why.add(scanner.listError!.message.replace(/\d/, 'n'));
      expect(scanner.balance(usdcAsset)).toBe(2_500_000_000n);
    }
    expect([...why].sort()).toEqual([
      'group n is not on the chain what the list says',
      'the local tree root is not a root the pool has had',
    ]);
  });

  it('notices a search that passes over a row', async () => {
    const options = await listOptions(bob, list);
    const { search } = options.list;
    options.list.search = async (groups, known) => {
      const found = await search(groups, known);
      for (const { ways } of found) ways.fill(0);
      // Group 1 is read all the same.
      found.forEach(({ ways }, i) => (ways[0] = i === 1 ? 1 : 0));
      return found;
    };
    source.requests.length = 0;
    const { scanner } = await scan(source, bob, options);
    expect(scanner.balance(usdcAsset)).toBe(2_500_000_000n);
    expect(source.requests.some(([from, to]) => to - from > 9_000n)).toBe(true);
  });

  it('starts over when the list no longer begins the way it did', async () => {
    const { store } = await byList(source, bob, list);
    const state = (await store.load())!;
    expect(state.list!.groups).toBe(5);
    const early = { ...state, notes: [], list: { ...state.list!, digest: new Uint8Array(32) } };
    // A scan from another list, which had missed a payment and is far behind by now.
    const tree = [
      {
        ...state.tree[0]!,
        groups: list.rootsOf.slice(0, 64),
        nodes: await over(list.rootsOf.slice(0, 64)),
      },
    ];
    const old = { ...early, nextBlock: 4_000n, known: 2 * GROUP_LEAVES, tree };
    const other = new MemoryStore();
    await other.replace(old);
    const { scanner } = await byList(source, bob, list, { store: other });
    expect(story(scanner)).toEqual(await inFull(source, bob));

    // With the right digest it goes on, and what the first list missed stays missing: that is what the digest is for.
    const pieces = await piecesOf(list.blobs.slice(0, 2));
    const right = { version: 1, groups: 2, digest: await listDigest(pieces) };
    await other.replace({ ...old, list: right });
    expect((await byList(source, bob, list, { store: other })).scanner.notes()).toEqual([]);
    await other.replace({ ...old, list: { ...right, version: 0 } });
    expect((await byList(source, bob, list, { store: other })).scanner.notes()).toHaveLength(1);
  });
});
