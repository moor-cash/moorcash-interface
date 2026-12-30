import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { concatHex, getAddress, numberToHex } from 'viem';
import type { Hex } from 'viem';

import {
  NodesDisagreeError,
  IndexedDbStore,
  MemoryStore,
  accountImplementationOf,
  feeAccountAddress,
  witnessedSource,
} from '../src/index';
import type {
  FullSource,
  PoolEvent,
  PreparedTransaction,
  ScannerOptions,
  ShieldedStore,
  Witness,
} from '../src/index';
import { GROUP_LEAVES } from '../src/note-tree';
import { readGroup } from '../src/pool-list';
import { DAI, USDC, WETH, accountOn, usdcAsset } from './fake-chain';
import {
  List,
  LongChain,
  alice,
  bob,
  byList,
  inFull,
  listOptions,
  scan,
  story,
  to,
  tryList,
} from './long-chain';

const PAYEE = getAddress('0x00000000000000000000000000000000000000b0');
const FORWARDER = getAddress('0x00000000000000000000000000000000000000f1');
const forwarder = {
  address: FORWARDER,
  accountImplementation: accountImplementationOf(FORWARDER),
  wrappedNative: WETH,
};

/** Alice's wallet on a long chain, where each of her transactions begins at a leaf of the test's choice. */
async function walletOn(source: LongChain) {
  const { findNotes } = await listOptions(alice, new List());
  const options = { findNotes, pageSize: 1_000_000n };
  const { builder, scanner } = await accountOn(source, alice, options);
  const at = async (leaf: number, make: () => Promise<PreparedTransaction>) => {
    source.strangersTo(leaf);
    await scanner.sync();
    const tx = await make();
    source.include(tx);
    builder.release(tx);
    await scanner.sync();
    return tx;
  };
  return { builder, scanner, at };
}

/** The chain as it was up to a block. */
function until(chain: LongChain, block: bigint): LongChain {
  const early = new LongChain();
  early.adopt(chain.log.filter((e) => e.blockNumber <= block));
  chain.remember(early.tree.root);
  return early;
}

// Thousands of leaves are hashed in JavaScript to make the pools.
describe('reading by the short list', { timeout: 60_000 }, () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['deposit', [1, 2, 3]],
    ['deposit', [4, 5]],
    ['swap', [1, 2, 3]],
    ['swap', [4, 5, 6]],
  ] as const)('keeps a %s whole where the end of a group cuts it: %o', async (kind, befores) => {
    const source = new LongChain();
    const { builder, at } = await walletOn(source);
    const make = () =>
      kind === 'deposit'
        ? builder.deposit({ token: USDC, amount: 1_000_000n })
        : builder.swap({
            ...{ tokenIn: USDC, tokenOut: DAI, amount: 1_000n, minOut: 500n },
            route: { fees: [500] },
            recipients: [{ to: to(bob), amount: 200n }],
          });
    const devices = [alice, bob].map((keys) => {
      return { keys, byChain: new MemoryStore(), byList: new MemoryStore() };
    });
    const list = new List();
    for (const [i, before] of befores.entries()) {
      const end = (i + 1) * GROUP_LEAVES;
      await at(end - before, make);
      source.strangersTo(end + 30);
      await list.follow(source);
      // The transaction ends the list, and the rest of it is only on the chain.
      expect(list.blobs).toHaveLength(i + 1);
      for (const { keys, ...stores } of devices) {
        const { findNotes } = await listOptions(keys, list);
        const { scanner } = await scan(source, keys, { findNotes, store: stores.byChain });
        list.asked.length = 0;
        const other = await byList(source, keys, list, { store: stores.byList });
        expect(story(other.scanner), `${before} before the end`).toEqual(story(scanner));
        expect(list.asked.at(-1)).not.toBe('head');
      }
    }
    // And in the middle of it.
    for (const { keys } of devices)
      expect(story((await byList(source, keys, list)).scanner)).toEqual(await inFull(source, keys));
  });

  it('asks how large the pool is along with its newest block, and only then', async () => {
    const source = new LongChain();
    source.strangersTo(GROUP_LEAVES + 20);
    const asked: string[] = [];
    let isAsked!: () => void;
    const both = new Promise<void>((resolve) => (isAsked = resolve));
    const node: FullSource = {
      ...{ events: (from, to) => source.events(from, to), pageSize: 1_000_000n },
      ...{ isKnownRoot: (root) => source.isKnownRoot(root) },
      latestBlock: async () => {
        asked.push('head');
        if (asked.length === 1) await both;
        return source.latestBlock();
      },
      leavesNow: () => {
        asked.push('leaves now');
        isAsked();
        return Promise.resolve(source.tree.size);
      },
      leafCount: (block) => (asked.push('leaves'), source.leafCount(block)),
    };
    const list = await List.of(source);
    const options = await listOptions(alice, list);
    const { scanner } = await scan(source, alice, {
      ...{ ...options, source: node, list: { ...options.list, worthFrom: 10 * GROUP_LEAVES } },
    });
    expect(scanner.tree.size).toBe(source.tree.size);
    expect(asked.slice(0, 2)).toEqual(['leaves now', 'head']);
    expect(list.asked).toEqual([]);
    source.strangersTo(GROUP_LEAVES + 40);
    asked.length = 0;
    await scanner.sync();
    expect(asked).not.toContain('leaves now');
  });

  it('reads the next group too when a transaction reaches into it', async () => {
    const source = new LongChain();
    const { builder, at } = await walletOn(source);
    const send = { to: to(bob), token: USDC, amount: 2_500_000_000n };
    await at(3 * GROUP_LEAVES - 1, () => builder.send(send));
    source.strangersTo(9 * GROUP_LEAVES + 20);
    const list = await List.of(source);
    source.requests.length = 0;
    const { scanner } = await byList(source, alice, list);
    const starts = list.blobs.map((blob) => readGroup(blob).firstBlock);
    const read = source.requests
      .map(([from]) => starts.indexOf(from))
      .filter((group) => group >= 0);
    // Where she was paid and paid, what is left of that, and two more.
    expect(read).toEqual(expect.arrayContaining([0, 2, 3]));
    expect(read).toHaveLength(5);
    expect(story(scanner)).toEqual(await inFull(source, alice));
  });

  it('asks the pool about the roots also when nothing follows the list', async () => {
    const source = new LongChain();
    source.strangersTo(4 * GROUP_LEAVES);
    const list = await List.of(source);
    expect((await byList(source, bob, list)).scanner.tree.size).toBe(4 * GROUP_LEAVES);
    for (let group = 0; group < 4; group++) {
      list.rootsOf[group * 32]! ^= 1;
      const { scanner, used } = await tryList(source, bob, list);
      expect(used, `with root ${group} wrong`).toBeUndefined();
      expect(await source.isKnownRoot(scanner.tree.root)).toBe(true);
      list.rootsOf[group * 32]! ^= 1;
    }
  });

  it('closes the withdrawals that were passed on, in groups it does not read too', async () => {
    const source = new LongChain();
    const { builder, at } = await walletOn(source);
    const path = concatHex([USDC, numberToHex(3000, { size: 3 }), WETH]).toLowerCase() as Hex;
    const relay = {
      relayerFee: 10n ** 15n,
      fromAmount: { forwarder, sale: { sold: 2_000_000n, path } },
    };
    const accounts: Hex[] = [];
    for (let i = 0; i < 3; i++) {
      const withdraw = { recipient: PAYEE, token: USDC, amount: 40_000_000n, relay };
      const tx = await at(100 + i * 200, () => builder.withdraw(withdraw));
      accounts.push(feeAccountAddress(forwarder, tx.terms!));
    }
    for (let group = 2; group < 8; group++) {
      source.strangersTo(group * GROUP_LEAVES + 100);
      if (group === 3) source.payOut(accounts[0]!);
      if (group === 6) source.payOut(accounts[2]!);
    }
    const list = await List.of(source);
    const { scanner } = await byList(source, alice, list);
    expect(scanner.openWithdrawals().map(({ account }) => account)).toEqual([accounts[1]]);
    expect(story(scanner)).toEqual(await inFull(source, alice));

    // A device that still has them open, and reads on by the list.
    const early = until(source, source.log.find((e) => e.type === 'settled')!.blockNumber - 1n);
    const { findNotes } = await listOptions(alice, new List());
    const { scanner: before, store } = await scan(early, alice, { findNotes });
    expect(before.openWithdrawals()).toHaveLength(3);
    expect(story((await byList(source, alice, list, { store })).scanner)).toEqual(story(scanner));
  });

  describe('with', () => {
    interface Unsure {
      unconfirmedFrom?: bigint;
      recheck?: () => Promise<boolean>;
    }
    async function paidPool() {
      const source = new LongChain();
      source.strangersTo(1_500);
      source.fund(bob, [[7n, usdcAsset]]);
      source.strangersTo(4 * GROUP_LEAVES + 40);
      return { source, list: await List.of(source) };
    }

    it('a node that nobody has confirmed yet, saves nothing until somebody does', async () => {
      const { source, list } = await paidPool();
      const store = new MemoryStore();
      const witnessed = Object.assign<LongChain, Unsure>(source, { unconfirmedFrom: 1n });
      source.requests.length = 0;
      const { scanner } = await byList(witnessed, bob, list, { store });
      expect(scanner.balance(usdcAsset)).toBe(7n);
      expect(await store.load()).toBeUndefined();
      const newest = source.requests.filter(([, end]) => end === source.block);
      expect(newest).toHaveLength(1);

      delete witnessed.unconfirmedFrom;
      await scanner.sync();
      expect((await store.load())!.notes).toHaveLength(1);
      expect((await store.load())!.list!.groups).toBe(4);
      expect(story((await byList(source, bob, list, { store })).scanner)).toEqual(story(scanner));
    });

    it('the newest blocks, reads those once and needs no second scan', async () => {
      const { source, list } = await paidPool();
      // One at a time, so the chain here knows the root after each.
      const some = () => Array.from({ length: 6 }, () => source.strangers([5]));
      some();
      const store = new MemoryStore();
      for (const key of ['requests', 'calls'] as const) source[key].length = 0;
      const { scanner } = await byList(source, bob, list, { store, settledAfter: 20n });
      expect(scanner.balance(usdcAsset)).toBe(7n);
      const newest = source.requests.filter(([, end]) => end > source.block - 20n);
      expect(newest).toEqual([[source.block - 19n, source.block]]);
      const asked = (call: string) => source.calls.filter((c) => c === call).length;
      expect(asked('latestBlock')).toBe(1);
      // The account goes on from there like one that read the chain.
      some();
      await scanner.sync();
      expect(story(scanner)).toEqual(await inFull(source, bob));
      expect((await store.load())!.nextBlock).toBe(source.block - 19n);
    });

    const asNode = (source: LongChain): FullSource => ({
      ...{ latestBlock: () => source.latestBlock(), pageSize: 1_000_000n },
      events: (from, to) => source.events(from, to),
      isKnownRoot: (root) => source.isKnownRoot(root),
      leafCount: (block) => source.leafCount(block),
    });

    /** The pool as one node tells it, and another node that is asked about it. */
    async function twoNodes(answers: Promise<unknown>, tell = (e: PoolEvent) => e) {
      const { source, list } = await paidPool();
      const ofTheList = (e: PoolEvent) => 'leafIndex' in e && e.leafIndex < 4 * GROUP_LEAVES - 6;
      const witness: Witness = async (asked) => {
        const told = source.log.filter((e) => asked.includes(e.transactionHash!));
        // What lies after the list is confirmed right away.
        const isListed = told.some(ofTheList);
        if (isListed) await answers;
        const say = (e: PoolEvent) => (isListed ? tell(e) : e);
        return new Map(asked.map((h) => [h, told.filter((e) => e.transactionHash === h).map(say)]));
      };
      const node = asNode(source);
      const session = async (store: ShieldedStore) => {
        const options = { ...(await listOptions(bob, list)), store };
        return scan(source, bob, { ...options, source: witnessedSource(node, () => [witness]) });
      };
      return { source, list, session };
    }

    it('another node that is slow, saves the balance at once and what is left to ask with it', async () => {
      let answer!: () => void;
      const slow = new Promise<void>((resolve) => (answer = resolve));
      const { source, list, session } = await twoNodes(slow);
      const store = new MemoryStore();
      const { scanner } = await session(store);
      expect(scanner.balance(usdcAsset)).toBe(7n);
      const { list: stamp, unconfirmed } = (await store.load())!;
      expect(stamp!.groups).toBe(4);
      expect(unconfirmed!.length).toBeGreaterThan(200);

      // The page is closed before the other node was through, and opened again.
      list.asked.length = 0;
      const { scanner: again } = await session(store);
      expect(again.balance(usdcAsset)).toBe(7n);
      expect(list.asked.filter((what) => what.startsWith('groups'))).toEqual([]);
      expect((await store.load())!.unconfirmed).toHaveLength(unconfirmed!.length);
      answer();
      await vi.waitFor(async () => {
        await again.sync();
        expect((await store.load())!.unconfirmed ?? []).toEqual([]);
      });
      expect(story(again)).toEqual(await inFull(source, bob));
    });

    it('another node that is slow, goes on saving what it confirms, and writes down once it is through', async () => {
      let answer!: () => void;
      const slow = new Promise<void>((resolve) => (answer = resolve));
      const { source, session } = await twoNodes(slow);
      const store = new MemoryStore();
      const { scanner } = await session(store);
      source.strangers([5]);
      await scanner.sync();
      const { nextBlock, unconfirmed } = (await store.load())!;
      expect(nextBlock).toBe(source.block + 1n);
      expect(unconfirmed!.length).toBeGreaterThan(200);
      answer();
      await vi.waitFor(async () => {
        await scanner.sync();
        expect((await store.load())!.unconfirmed).toBeUndefined();
      });
    });

    it('another node that says nothing at all, saves what there is and what is left to ask with it', async () => {
      const { source, list } = await paidPool();
      for (let i = 0; i < 6; i++) source.strangers([5]);
      const silent: Witness = () => Promise.reject(new Error('no answer'));
      const store = new MemoryStore();
      const options = { ...(await listOptions(bob, list)), store };
      const { scanner } = await scan(source, bob, {
        ...options,
        ...{ source: witnessedSource(asNode(source), () => [silent]), settledAfter: 3n },
      });
      expect(scanner.balance(usdcAsset)).toBe(7n);
      const { nextBlock, unconfirmed } = (await store.load())!;
      expect(nextBlock).toBe(source.block - 2n);
      // What the chain may still undo is not saved, and neither is that it is waiting.
      const newest = (blocks: bigint[]) => blocks.reduce((a, b) => (a > b ? a : b));
      const settled = source.log.map((e) => e.blockNumber).filter((block) => block < nextBlock);
      expect(newest(unconfirmed!.map((one) => one.block))).toBe(newest(settled));
      expect(newest(settled)).toBeLessThan(source.block);
    });

    it('another node that contradicts what was saved, throws that away in a later session too', async () => {
      let answer!: () => void;
      const slow = new Promise<void>((resolve) => (answer = resolve));
      const { session } = await twoNodes(slow, (e) =>
        e.type === 'nullifier' ? { ...e, nullifier: 5n } : e,
      );
      const store = new MemoryStore();
      await session(store);
      const { scanner } = await session(store);
      expect(scanner.balance(usdcAsset)).toBe(7n);
      answer();
      await vi.waitFor(() => expect(scanner.notes()).toEqual([]), 20_000);
      expect(await store.load()).toBeUndefined();
      await expect(scanner.sync()).rejects.toBeInstanceOf(NodesDisagreeError);
      expect(scanner.notes()).toEqual([]);
      expect(await store.load()).toBeUndefined();
    });

    describe('and what a session leaves unasked', () => {
      const wrongly = (e: PoolEvent) => (e.type === 'nullifier' ? { ...e, nullifier: 5n } : e);
      const lacking: Witness = () => Promise.resolve(new Map());

      /** A pool read by the list and saved, while another node had none of its transactions. */
      async function saved() {
        const { source, list } = await paidPool();
        const telling =
          (say = (e: PoolEvent) => e): Witness =>
          (asked) => {
            const of = (hash: Hex) => source.log.filter((e) => e.transactionHash === hash).map(say);
            return Promise.resolve(new Map(asked.map((hash) => [hash, of(hash)])));
          };
        const indexedDB = new IDBFactory();
        const open = () => IndexedDbStore.open({ keys: bob, pool: PAYEE, indexedDB });
        const session = async (witness?: Witness, more: Partial<ScannerOptions> = {}) =>
          scan(source, bob, {
            ...(await listOptions(bob, list)),
            source: witnessedSource(asNode(source), () => (witness ? [witness] : [])),
            store: await open(),
            ...more,
          });
        await session(lacking);
        const waiting = (await (await open()).load())!.unconfirmed!;
        expect(waiting.length).toBeGreaterThan(200);
        return { source, list, open, session, telling, waiting };
      }

      it('is still to be asked after one with a node of the user’s own', async () => {
        const { open, session, waiting } = await saved();
        const { scanner } = await session();
        await scanner.sync();
        expect((await (await open()).load())!.unconfirmed).toEqual(waiting);
      });

      it('goes with all that was made of it when it turns out wrong, also when the list stops coming then', async () => {
        const { source, list, session, telling } = await saved();
        source.strangersTo(8 * GROUP_LEAVES + 40);
        await list.follow(source);
        // The other node speaks while the groups come in, and from then on there is no list any more.
        let speak!: () => void;
        const spoken = new Promise<void>((resolve) => (speak = resolve));
        let isFirst = true;
        const other: Witness = async (asked) => {
          const answer = isFirst ? telling(wrongly) : telling();
          isFirst = false;
          await spoken;
          return answer(asked);
        };
        const groups = list.groups.bind(list);
        vi.spyOn(list, 'groups').mockImplementation(async (first, count) => {
          const files = await groups(first, count);
          speak();
          await new Promise((resolve) => setTimeout(resolve, 100));
          return files;
        });
        const head = await list.head();
        vi.spyOn(list, 'head').mockRejectedValue(new Error('down')).mockResolvedValueOnce(head);
        const whole = await inFull(source, bob);
        const { scanner } = await session(other);
        expect(story(scanner)).toEqual(whole);
        // What was saved then opens as it should.
        expect(story((await session(telling())).scanner)).toEqual(whole);
      });

      it('does not keep newer blocks from being saved, also when reading by the list broke off', async () => {
        const { source, list, open, session, telling, waiting } = await saved();
        const old = new Set(source.log.map((e) => e.transactionHash));
        const other: Witness = (asked) => (old.has(asked[0]) ? lacking : telling())(asked);
        const { scanner } = await session(other);
        source.strangersTo(8 * GROUP_LEAVES + 40);
        await list.follow(source);
        list.asked.length = 0;
        const events = source.events.bind(source);
        const broken = vi.spyOn(source, 'events').mockImplementation((from, to) => {
          if (to === source.block) return Promise.reject(new Error('no answer'));
          return events(from, to);
        });
        await expect(scanner.sync()).rejects.toThrow('no answer');
        expect(list.asked.some((what) => what.startsWith('groups'))).toBe(true);

        broken.mockRestore();
        list.down = true;
        await scanner.sync();
        const { nextBlock, unconfirmed } = (await (await open()).load())!;
        expect(nextBlock).toBe(source.block + 1n);
        expect(unconfirmed).toEqual(waiting);
      });

      it('stays when it is something else that turns out wrong', async () => {
        const { source, open, session, telling, waiting } = await saved();
        const old = new Set(source.log.map((e) => e.transactionHash));
        let say = lacking;
        const { scanner } = await session((asked) => (old.has(asked[0]) ? lacking : say)(asked));
        source.strangers([5]);
        await scanner.sync();
        say = telling(wrongly);
        const refused = () => expect(scanner.sync()).rejects.toMatchObject({ taken: true });
        await vi.waitFor(refused, { timeout: 15_000, interval: 500 });
        expect(scanner.balance(usdcAsset)).toBe(7n);
        expect((await (await open()).load())!.unconfirmed).toEqual(waiting);
      });

      it('takes the balance back at once when it turns out wrong, also when the store cannot be emptied', async () => {
        const { open, session, telling, waiting } = await saved();
        const store = await open();
        vi.spyOn(store, 'refuse').mockRejectedValue(new Error('the disk is gone'));
        const onDoubt = vi.fn();
        const { scanner } = await session(telling(wrongly), { store, onDoubt });
        await vi.waitFor(() => expect(onDoubt).toHaveBeenCalled());
        expect(scanner.notes()).toEqual([]);
        await expect(scanner.sync()).rejects.toThrow('the disk is gone');
        expect(scanner.notes()).toEqual([]);
        expect((await store.load())!.unconfirmed).toEqual(waiting);
      });

      it('has emptied the store by the time it says so', async () => {
        const { open, session, telling } = await saved();
        const store = await open();
        const order: string[] = [];
        const refuse = store.refuse.bind(store);
        vi.spyOn(store, 'refuse').mockImplementation(async (told) => {
          await refuse(told);
          order.push('emptied');
        });
        const onDoubt = vi.fn(() => void order.push('said'));
        const { scanner } = await session(telling(wrongly), { store, onDoubt });
        await vi.waitFor(() => expect(onDoubt).toHaveBeenCalled());
        expect(order).toEqual(['emptied', 'said']);
        expect(await store.load()).toBeUndefined();
        expect(scanner.notes()).toEqual([]);
      });
    });

    it('a list that stops coming, holds back what the chain tells again until it is confirmed', async () => {
      const { source, list } = await paidPool();
      const store = new MemoryStore();
      const silent: Witness = () => Promise.reject(new Error('no answer'));
      const options = await listOptions(bob, list);
      const node = asNode(source);
      let reads = 0;
      const { scanner } = await scan(source, bob, {
        ...options,
        ...{ store, pageSize: 40n },
        source: witnessedSource(
          {
            ...node,
            // The blocks after the list do not come at first, so that all is read from the chain.
            isKnownRoot: (root) =>
              reads++ < 2 ? Promise.resolve(false) : source.isKnownRoot(root),
          },
          () => [silent],
        ),
      });
      expect(scanner.balance(usdcAsset)).toBe(7n);
      const state = await store.load();
      const first = source.log[0]!.blockNumber;
      // Either it is not saved, or it is written down that it waits.
      if (state && state.nextBlock > first) expect(state.unconfirmed?.length).toBeGreaterThan(0);
    });

    it('a node that another one contradicts later, drops what it gave', async () => {
      const { source, list } = await paidPool();
      const store = new MemoryStore();
      const witnessed = Object.assign<LongChain, Unsure>(source, {
        unconfirmedFrom: 1n,
        recheck: () => Promise.resolve(true),
      });
      const { scanner } = await byList(witnessed, bob, list, { store });
      expect(scanner.balance(usdcAsset)).toBe(7n);

      witnessed.recheck = () => Promise.resolve(false);
      await expect(scanner.sync()).rejects.toMatchObject({
        name: 'NodesDisagreeError',
        taken: true,
      } satisfies Partial<NodesDisagreeError>);
      expect(scanner.notes()).toEqual([]);
      expect(await store.load()).toBeUndefined();
    });

    it('a node that another one contradicts while it still reads, saves nothing it gave', async () => {
      const { source, list } = await paidPool();
      const store = new MemoryStore();
      let speak!: () => void;
      let hear!: () => void;
      const spoken = new Promise<void>((resolve) => (speak = resolve));
      const heard = new Promise<void>((resolve) => (hear = resolve));
      const node: FullSource = {
        ...{ latestBlock: () => source.latestBlock(), pageSize: 1_000_000n },
        // While the blocks after the list are on their way, the other node speaks about those in it.
        events: async (from, to) => {
          if (to === source.block) {
            speak();
            await heard;
          }
          return source.events(from, to);
        },
        isKnownRoot: (root) => source.isKnownRoot(root),
        leafCount: (block) => source.leafCount(block),
      };
      const witness: Witness = async (asked) => {
        const told = source.log.filter((e) => asked.includes(e.transactionHash!));
        const ofTheList = told.some((e) => 'leafIndex' in e && e.leafIndex < 4 * GROUP_LEAVES - 6);
        if (ofTheList) {
          await spoken;
          setTimeout(hear, 20);
        }
        const say = (e: PoolEvent) =>
          ofTheList && e.type === 'nullifier' ? { ...e, nullifier: 5n } : e;
        return new Map(asked.map((h) => [h, told.filter((e) => e.transactionHash === h).map(say)]));
      };
      const reading = scan(source, bob, {
        ...(await listOptions(bob, list)),
        ...{ source: witnessedSource(node, () => [witness]), store },
      });
      await expect(reading).rejects.toMatchObject({ taken: true });
      expect(await store.load()).toBeUndefined();
    });

    it('a list that comes back while the chain is read, goes on by it', async () => {
      const { source, list } = await paidPool();
      let now = 1_000_000;
      vi.spyOn(Date, 'now').mockImplementation(() => now);
      list.down = true;
      source.events = (from, to) => {
        now += 20_000;
        if (now > 1_100_000) list.down = false;
        return LongChain.prototype.events.call(source, from, to);
      };
      // Each block's root is one of the pool's: the reading breaks off between two pages.
      source.isKnownRoot = () => Promise.resolve(true);
      const { scanner } = await byList(source, bob, list, { pageSize: 500n });
      expect(scanner.balance(usdcAsset)).toBe(7n);
      expect(list.asked.filter((what) => what === 'head').length).toBeGreaterThan(1);
      expect(list.asked.some((what) => what.startsWith('groups'))).toBe(true);
      delete (source as Partial<LongChain>).events;
      delete (source as Partial<LongChain>).isKnownRoot;
      expect(story(scanner)).toEqual(await inFull(source, bob));
    });

    it('another tab that saved while this one slept, reads on from there', async () => {
      const source = new LongChain();
      source.fund(bob, [[7n, usdcAsset]]);
      const indexedDB = new IDBFactory();
      const tab = async () => {
        const store = await IndexedDbStore.open({ keys: bob, pool: PAYEE, indexedDB });
        // The pool is too small for the list, as every pool is at first.
        const { scanner } = await scan(source, bob, {
          ...(await listOptions(bob, new List(), 10)),
          store,
        });
        return scanner;
      };
      const [awake, asleep] = [await tab(), await tab()];
      source.fund(bob, [[8n, usdcAsset]]);
      source.strangersTo(700);
      await awake.sync();
      source.fund(bob, [[9n, usdcAsset]]);
      source.strangersTo(900);
      await asleep.sync();
      source.fund(bob, [[10n, usdcAsset]]);
      await awake.sync();
      const now = await inFull(source, bob);
      expect(story(awake)).toEqual(now);
      await asleep.sync();
      expect(story(asleep)).toEqual(now);
      expect(story(await tab())).toEqual(now);
    });

    it('another tab that saves in the meantime, loses nothing', async () => {
      const { source, list } = await paidPool();
      const store: ShieldedStore = new MemoryStore();
      const replace = store.replace.bind(store);
      let refusals = 0;
      store.replace = async (state) => {
        if (refusals++ === 0) {
          const { StoreConflictError } = await import('../src/index');
          throw new StoreConflictError();
        }
        return replace(state);
      };
      const { scanner } = await byList(source, bob, list, { store });
      expect(scanner.balance(usdcAsset)).toBe(7n);
      expect(await store.load()).toBeUndefined();
      await scanner.sync();
      expect((await store.load())!.notes).toHaveLength(1);
    });
  });
});
