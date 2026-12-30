import { IDBFactory } from 'fake-indexeddb';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { getAddress } from 'viem';
import type { Hex } from 'viem';

import { IndexedDbStore, MemoryStore, TransactionBuilder, witnessedSource } from '../src/index';
import type { PoolEvent, ScannerOptions, ShieldedKeys, ShieldedStore, Witness } from '../src/index';
import { GROUP_LEAVES } from '../src/note-tree';
import type { ListSource } from '../src/list-reader';
import type { FullSource, Scanner } from '../src/scanner';
import { USDC, poolContext, stubProver, usdcAsset } from './fake-chain';
import {
  List,
  LongChain,
  alice,
  bob,
  busyPool,
  carol,
  dave,
  inFull,
  listOptions,
  scan,
  story,
  to,
} from './long-chain';

const PAYEE = getAddress('0x00000000000000000000000000000000000000b0');

/** What a device is told of an account that no server and no device has anything of. */
const nothingSaved = () => Promise.resolve(null);

/** Opens an account that nothing is saved of, and says how many groups were searched for it. */
async function open(
  source: LongChain,
  keys: ShieldedKeys,
  list: ListSource,
  options: Partial<ScannerOptions> = {},
  saved: NonNullable<ScannerOptions['list']>['saved'] = nothingSaved,
) {
  const { findNotes, list: by } = await listOptions(keys, list);
  const search = vi.fn(by.search);
  const scanned = await scan(source, keys, {
    findNotes,
    ...options,
    list: { ...by, search, saved },
  });
  const searched = search.mock.calls.reduce((sum, [groups]) => sum + groups.length, 0);
  return { ...scanned, searched, search };
}

/** Goes on scanning, as an open page does, until the older part is read too. */
const readBehind = (scanner: Scanner) =>
  vi.waitFor(
    async () => {
      const result = await scanner.sync();
      expect(scanner.unread).toBe(0);
      return result;
    },
    { timeout: 20_000, interval: 20 },
  );

const five = 5 * GROUP_LEAVES;

// Thousands of leaves are hashed in JavaScript to make the pool.
describe('an account that nothing is saved of', { timeout: 60_000 }, () => {
  let source: LongChain;
  let list: List;
  beforeAll(async () => {
    source = await busyPool();
    list = await List.of(source);
  }, 60_000);

  it('is open at once from the end of the list, and is looked for in the rest of it behind that', async () => {
    const { scanner, searched, search } = await open(source, dave, list);
    expect(searched).toBe(0);
    expect(scanner.unread).toBe(five);
    expect(await source.isKnownRoot(scanner.tree.root)).toBe(true);
    expect(scanner.tree.size).toBe(five + 90);
    await readBehind(scanner);
    expect(search.mock.calls.some(([groups]) => groups.length === 5)).toBe(true);
    expect(story(scanner)).toEqual(await inFull(source, dave));
  });

  it.each([
    ['who did all of it', alice],
    ['who was paid', bob],
    ['who was paid twice', carol],
  ])('and is an old one, %s, has all of it in the end', async (_, keys) => {
    const { scanner, result } = await open(source, keys, list);
    expect(result.found).toEqual([]);
    expect(scanner.balances()).toEqual(new Map());
    const changes = scanner.changes;
    const behind = await readBehind(scanner);
    expect(story(scanner)).toEqual(await inFull(source, keys));
    // It was there before this visit, so it is no news.
    expect(behind).toMatchObject({ found: [], spent: [], sent: [], swaps: [], transfers: [] });
    expect(scanner.changes).toBeGreaterThan(changes);
  });

  it.each([
    ['cannot be read', () => Promise.resolve(undefined)],
    ['cannot be asked for', () => Promise.reject(new Error('down'))],
    ['is asked of nobody', undefined],
  ])('is not taken for a new one when its save %s', async (_, saved) => {
    const { findNotes, list: by } = await listOptions(bob, list);
    const { scanner } = await scan(source, bob, {
      findNotes,
      list: { ...by, ...(saved && { saved }) },
    });
    expect(scanner.unread).toBe(0);
    expect(story(scanner)).toEqual(await inFull(source, bob));
  });

  it('can be paid and pay while the rest is read', async () => {
    const chain = await busyPool();
    const { scanner } = await open(chain, dave, await List.of(chain));
    const builder = new TransactionBuilder({
      ...{ keys: dave, pool: poolContext, scanner, prover: stubProver },
    });
    const include = (tx: Awaited<ReturnType<typeof builder.deposit>>) => {
      chain.include(tx);
      builder.release(tx);
    };
    include(await builder.deposit({ token: USDC, amount: 1_000_000n }));
    const paid = await scanner.sync();
    expect(paid.found).toHaveLength(1);
    include(await builder.send({ to: to(bob), token: USDC, amount: 1_000n }));
    await scanner.sync();
    const balance = scanner.balance(usdcAsset);
    expect(balance).toBeGreaterThan(0n);
    // What was told of these does not come a second time.
    expect(await readBehind(scanner)).toMatchObject({ found: [], spent: [], sent: [] });
    expect(scanner.balance(usdcAsset)).toBe(balance);
    expect(story(scanner)).toEqual(await inFull(chain, dave));
  });

  it('and has spent something old since, never has that counted', async () => {
    const chain = await busyPool();
    const shorter = await List.of(chain);
    const { findNotes } = await listOptions(bob, shorter);
    const elsewhere = await scan(chain, bob, { findNotes });
    const builder = new TransactionBuilder({
      ...{ keys: bob, pool: poolContext, scanner: elsewhere.scanner, prover: stubProver },
    });
    chain.include(await builder.send({ to: to(dave), token: USDC, amount: 500_000_000n }));
    const { scanner } = await open(chain, bob, shorter);
    // What came back of it is new. The note it was paid with is not known here yet.
    expect(scanner.balance(usdcAsset)).toBe(2_000_000_000n);
    await readBehind(scanner);
    expect(scanner.balance(usdcAsset)).toBe(2_000_000_000n);
    expect(story(scanner)).toEqual(await inFull(chain, bob));
  });

  describe.each([
    ['in memory', () => Promise.resolve(new MemoryStore())],
    [
      'in the browser',
      (indexedDB: IDBFactory) => IndexedDbStore.open({ keys: carol, pool: PAYEE, indexedDB }),
    ],
  ] as [string, (indexedDB: IDBFactory) => Promise<ShieldedStore>][])(
    'and is kept %s',
    (kind, storeIn) => {
      it('keeps what came in, and that the rest is still to be read', async () => {
        const chain = new LongChain();
        chain.adopt(source.log);
        const indexedDB = new IDBFactory();
        const store = await storeIn(indexedDB);
        const { scanner } = await open(chain, carol, list, { store });
        // This page is closed before anything of the rest is in.
        chain.fund(carol, [[9n, usdcAsset]]);
        const { found } = await scanner.sync();
        if (scanner.unread === 0) throw new Error('the test comes too late');
        expect(found.map(({ note }) => note.value)).toEqual([9n]);
        const kept = (await store.load())!;
        expect(kept.unread).toBe(five);
        expect(kept.notes).toHaveLength(1);

        const again = kind === 'in memory' ? store : await storeIn(indexedDB);
        const next = await open(chain, carol, list, { store: again });
        expect(next.scanner.unread).toBe(five);
        expect(next.scanner.balance(usdcAsset)).toBe(9n);
        await readBehind(next.scanner);
        expect(story(next.scanner)).toEqual(await inFull(chain, carol));
        expect((await again.load())!.unread).toBeUndefined();
      });
    },
  );

  it('is read on by the list later, with the rest still to be read', async () => {
    const chain = new LongChain();
    chain.adopt(source.log);
    const store = new MemoryStore();
    await open(chain, bob, list, { store });
    chain.strangersTo(8 * GROUP_LEAVES + 40);
    const { scanner, searched } = await open(chain, bob, await List.of(chain), { store });
    expect(searched).toBe(3);
    expect(scanner.unread).toBe(five);
    expect(scanner.balances()).toEqual(new Map());
    await readBehind(scanner);
    expect(story(scanner)).toEqual(await inFull(chain, bob));
  });

  it('goes on from a save that turns up after all', async () => {
    const { findNotes, list: by } = await listOptions(bob, list);
    const { store: other } = await scan(source, bob, { findNotes, list: by });
    const state = (await other.load())!;
    const saved = vi.fn(() => Promise.resolve(state)).mockResolvedValueOnce(null as never);
    const { scanner, search } = await open(source, bob, list, {}, saved);
    expect(scanner.unread).toBe(five);
    await readBehind(scanner);
    expect(saved).toHaveBeenCalledTimes(2);
    expect(search.mock.calls.every(([groups]) => groups.length === 0)).toBe(true);
    expect(story(scanner)).toEqual(await inFull(source, bob));
  });

  it('is searched for on the chain when the list turns out to be wrong behind', async () => {
    const { findNotes, list: by } = await listOptions(bob, list);
    const search = vi.fn(by.search).mockImplementation((groups, skip) => {
      if (groups.length > 0) return Promise.reject(new RangeError('not a group'));
      return by.search(groups, skip);
    });
    const { scanner } = await scan(source, bob, {
      findNotes,
      list: { ...by, search, saved: nothingSaved },
    });
    expect(scanner.unread).toBe(five);
    await readBehind(scanner);
    expect(story(scanner)).toEqual(await inFull(source, bob));
  });

  it('is looked for again later when the rest cannot be had, and stays as it is until then', async () => {
    const down = new List();
    Object.assign(down, { blobs: list.blobs, rootsOf: list.rootsOf, newestTo: list.newestTo });
    const { scanner: waiting } = await open(source, bob, down);
    const files = vi.spyOn(down, 'groups').mockRejectedValue(new Error('down'));
    const aMoment = () => new Promise((resolve) => setTimeout(resolve, 20));
    const goOn = async (looks: number) => {
      for (let i = 0; i < looks; i++) {
        await waiting.sync();
        await aMoment();
      }
    };
    await vi.waitFor(async () => {
      await goOn(1);
      expect(files).toHaveBeenCalled();
    });
    await goOn(2);
    const asked = files.mock.calls.length;
    await goOn(5);
    expect(files).toHaveBeenCalledTimes(asked);
    expect(waiting.unread).toBe(five);
    expect(waiting.balances()).toEqual(new Map());

    files.mockRestore();
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now');
    for (let later = 1; waiting.unread > 0 && later < 200; later++) {
      clock.mockReturnValue(now + later * 60_000);
      await waiting.sync();
      await aMoment();
    }
    clock.mockRestore();
    expect(story(waiting)).toEqual(await inFull(source, bob));
  });

  it('is read whole by two tabs, whichever is first', async () => {
    const chain = new LongChain();
    chain.adopt(source.log);
    const indexedDB = new IDBFactory();
    const storeIn = () => IndexedDbStore.open({ keys: bob, pool: PAYEE, indexedDB });
    const first = await open(chain, bob, list, { store: await storeIn() });
    const second = await open(chain, bob, list, { store: await storeIn() });
    await readBehind(first.scanner);
    chain.strangers([5]);
    await second.scanner.sync();
    await readBehind(second.scanner);
    await first.scanner.sync();
    const whole = await inFull(chain, bob);
    expect(story(first.scanner)).toEqual(whole);
    expect(story(second.scanner)).toEqual(whole);
    expect((await (await storeIn()).load())!.unread).toBeUndefined();
  });

  it('takes in nothing of the rest that another node tells otherwise, and all of it once they agree', async () => {
    let isWrong = true;
    const wrongly = (e: PoolEvent) => (e.type === 'nullifier' ? { ...e, nullifier: 5n } : e);
    const end = Number(source.log.at(-1)!.blockNumber);
    const other: Witness = (asked) => {
      const of = (hash: Hex) => source.log.filter((e) => e.transactionHash === hash);
      return Promise.resolve(
        new Map(
          asked.map((hash) => {
            const own = of(hash);
            const isOld = Number(own[0]!.blockNumber) < end - 1_000;
            return [hash, isWrong && isOld ? own.map(wrongly) : own];
          }),
        ),
      );
    };
    const node: FullSource = {
      latestBlock: () => source.latestBlock(),
      events: (from, until) => source.events(from, until),
      isKnownRoot: (root) => source.isKnownRoot(root),
      leafCount: (block) => source.leafCount(block),
      pageSize: 1_000_000n,
    };
    const { scanner } = await open(source, bob, list, {
      source: witnessedSource(node, () => [other]),
    });
    expect(scanner.unread).toBe(five);
    const clock = vi.spyOn(Date, 'now');
    const now = Date.now();
    const later = async (times: number) => {
      for (let i = 1; i <= times; i++) {
        clock.mockReturnValue(now + i * 60_000);
        await scanner.sync().catch(() => undefined);
        expect(scanner.balances()).toEqual(new Map());
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    };
    await later(20);
    expect(scanner.unread).toBe(five);
    isWrong = false;
    clock.mockRestore();
    const ahead = vi.spyOn(Date, 'now').mockReturnValue(now + 3_600_000);
    await readBehind(scanner);
    ahead.mockRestore();
    expect(story(scanner)).toEqual(await inFull(source, bob));
  });

  it('takes in nothing that was read whole before another node told a part of it otherwise', async () => {
    const chain = new LongChain();
    chain.adopt(source.log);
    chain.fund(bob, [[9n, usdcAsset]]);
    const paidIn = chain.log.at(-1)!.transactionHash!;
    let speaks = false;
    const other: Witness = (asked) => {
      if (!speaks) return Promise.reject(new Error('silent'));
      const told = (hash: Hex) => chain.log.filter((e) => e.transactionHash === hash);
      return Promise.resolve(new Map(asked.map((h) => [h, h === paidIn ? [] : told(h)])));
    };
    let held: Promise<void> | undefined;
    const reached = vi.fn();
    const node: FullSource = {
      latestBlock: () => chain.latestBlock(),
      events: (from, until) => chain.events(from, until),
      isKnownRoot: async () => {
        const wait = held;
        held = undefined;
        if (wait) reached();
        await wait;
        return true;
      },
      leafCount: (block) => chain.leafCount(block),
      pageSize: 1_000_000n,
    };
    const { scanner } = await open(chain, bob, list, {
      source: witnessedSource(node, () => [other]),
      // The payment is too new to be saved, so what the store has stays when it has to go.
      settledAfter: 5n,
    });
    let letGo = () => {};
    held = new Promise((resolve) => (letGo = resolve));
    expect(scanner.balance(usdcAsset)).toBe(9n);
    // The rest is all read, but for the pool's word on it.
    await vi.waitFor(() => expect(reached).toHaveBeenCalled(), { timeout: 20_000 });

    speaks = true;
    const start = performance.now();
    const clock = vi.spyOn(performance, 'now');
    let minutes = 0;
    const aMinuteOn = () => clock.mockReturnValue(start + ++minutes * 60_000);
    await vi.waitFor(
      async () => {
        aMinuteOn();
        await expect(scanner.sync()).rejects.toMatchObject({ taken: true });
      },
      { timeout: 20_000 },
    );
    letGo();
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      await scanner.sync().catch(() => undefined);
      expect(scanner.balance(usdcAsset)).not.toBe(9n);
      expect(scanner.unread).toBe(five);
    }
    clock.mockRestore();
  });
});
