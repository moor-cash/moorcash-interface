import { IDBFactory } from 'fake-indexeddb';
import type { Hex } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import {
  IndexedDbStore,
  MemoryStore,
  STORE_SCHEMA_VERSION,
  StoreTooNewError,
  Scanner,
  StaleStoreError,
  StoreConflictError,
  StoreError,
  TransactionBuilder,
  deriveShieldedKeys,
  encodeAddress,
  newPaymentAddress,
} from '../src/index';
import type { ShieldedKeys } from '../src/index';
import { fieldBytes } from '../src/field-bytes';
import {
  DAI,
  FakeChain,
  POOL,
  USDC,
  daiAsset,
  chain,
  domain,
  feeAsset,
  poolContext,
  stubProver,
  usdcAsset,
} from './fake-chain';

const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);
const bob = deriveShieldedKeys(new Uint8Array(64).fill(2), chain);

const open = (indexedDB: IDBFactory, keys: ShieldedKeys = alice, pool = POOL) =>
  IndexedDbStore.open({ keys, pool, indexedDB });

/** Every value in a database, raw, as anyone with access to the browser profile would see it. */
async function rawDump(indexedDB: IDBFactory, name: string): Promise<string> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
  const parts: string[] = [];
  for (const store of db.objectStoreNames) {
    const [keys, values] = await Promise.all(
      ['getAllKeys', 'getAll'].map(
        (method) =>
          new Promise<unknown[]>((resolve, reject) => {
            const req = db.transaction(store).objectStore(store)[method as 'getAll']();
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
          }),
      ),
    );
    parts.push(
      JSON.stringify([keys, values], (_, v: unknown) =>
        v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v,
      ),
    );
  }
  db.close();
  return parts.join('\n');
}

const hexLE = (value: bigint, bytes = 32) => {
  const out = Buffer.alloc(bytes);
  for (let i = 0, v = value; i < bytes; i++, v >>= 8n) out[i] = Number(v & 0xffn);
  return out.toString('hex');
};

async function scenario(indexedDB: IDBFactory) {
  const pool = new FakeChain();
  pool.fund(alice, [
    [400_000_000n, usdcAsset],
    [300_000_000n, usdcAsset],
    [10n ** 18n, feeAsset],
  ]);
  const store = await open(indexedDB);
  const scanner = await Scanner.open({
    confirmations: 0n,
    keys: alice,
    domain,
    source: pool,
    store,
  });
  await scanner.sync();
  const builder = new TransactionBuilder({
    keys: alice,
    pool: poolContext,
    scanner,
    prover: stubProver,
    onHoldsChange: (holds) => void store.saveHolds(holds),
  });
  const bobAddress = encodeAddress(newPaymentAddress(bob));
  const payment = await builder.send({ to: bobAddress, token: USDC, amount: 350_000_000n });
  pool.include(payment);
  await scanner.sync();
  return { pool, store, scanner, builder, bobAddress };
}

const done = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });

function openAt(factory: IDBFactory, name: string, version?: number, stores: string[] = []) {
  const req = factory.open(name, version);
  req.onupgradeneeded = () => stores.forEach((s) => req.result.createObjectStore(s));
  return done(req);
}

const EMPTY_UPDATE = {
  nextBlock: 1n,
  leaves: new Uint8Array(),
  nodes: new Uint8Array(),
  notes: [],
  spent: [],
  sent: [],
  swaps: [],
  transfers: [],
  withdrawals: [],
  settled: [],
};

describe('IndexedDbStore', () => {
  it('resumes a scanner after a reload: same notes, spent set, sent history and tree, no rescan', async () => {
    const indexedDB = new IDBFactory();
    const { pool, store, scanner } = await scenario(indexedDB);
    store.close();

    const reopened = await open(indexedDB);
    const resumed = await Scanner.open({
      confirmations: 0n,
      keys: alice,
      domain,
      source: pool,
      store: reopened,
    });
    expect(resumed.notes({ includeSpent: true })).toEqual(scanner.notes({ includeSpent: true }));
    expect(resumed.notes().map((n) => n.note.value)).toEqual(
      scanner.notes().map((n) => n.note.value),
    );
    expect(resumed.notes({ includeSpent: true }).filter((n) => n.spent)).toHaveLength(1);
    // The funded notes came from someone else, the change did not.
    expect(resumed.notes({ includeSpent: true }).filter((n) => n.received)).toHaveLength(3);
    // Every note knows when it was made, and a spent one when it went.
    for (const note of resumed.notes({ includeSpent: true })) {
      expect(note.time).toBeDefined();
      expect(note.spentTime !== undefined).toBe(note.spent);
    }
    expect(resumed.sent()).toEqual(scanner.sent());
    expect(resumed.sent()).toHaveLength(1);
    expect(resumed.tree.root).toBe(scanner.tree.root);
    expect(resumed.tree.size).toBe(pool.tree.size);
    expect(resumed.balance(usdcAsset)).toBe(350_000_000n);

    // Only blocks after the saved position are read again.
    pool.requests.length = 0;
    await resumed.sync();
    expect(pool.requests).toEqual([]);
    pool.fund(alice, [[5n, usdcAsset]]);
    await resumed.sync();
    expect(pool.requests).toEqual([[pool.block, pool.block]]);
    expect(resumed.balance(usdcAsset)).toBe(350_000_005n);
  });

  it('keeps held notes across a reload', async () => {
    const indexedDB = new IDBFactory();
    const { store, builder } = await scenario(indexedDB);
    const tx = await builder.send({
      to: encodeAddress(newPaymentAddress(bob)),
      token: USDC,
      amount: 1n,
    });
    await new Promise((r) => setTimeout(r, 10));
    store.close();
    const holds = await (await open(indexedDB)).loadHolds();
    expect([...holds.keys()]).toEqual(tx.spends.map((n) => n.nullifier));
    expect([...holds.values()]).toEqual(tx.spends.map(() => tx.extData.deadline));
  });

  it('remembers how far the save on a server goes, across a reload', async () => {
    const indexedDB = new IDBFactory();
    const store = await open(indexedDB);
    expect(await store.loadSaved()).toBeUndefined();
    await store.saveSaved(16_384);
    store.close();
    const again = await open(indexedDB);
    expect(await again.loadSaved()).toBe(16_384);
    expect(await again.load()).toBeUndefined();
  });

  it('stores no note value, secret, nullifier, recipient or account in the clear', async () => {
    const indexedDB = new IDBFactory();
    const { store, scanner, bobAddress } = await scenario(indexedDB);
    const dump = await rawDump(indexedDB, store.name);
    expect(dump.length).toBeGreaterThan(1000);
    for (const owned of scanner.notes({ includeSpent: true })) {
      expect(dump).not.toContain(Buffer.from(owned.note.rseed).toString('hex'));
      expect(dump).not.toContain(hexLE(owned.nullifier));
      expect(dump).not.toContain(owned.nullifier.toString());
      expect(dump).not.toContain(owned.note.value.toString());
      expect(dump).not.toContain(hexLE(owned.note.value, 16));
      expect(dump).not.toContain(Buffer.from(owned.diversifier).toString('hex'));
    }
    expect(dump).not.toContain(bobAddress);
    expect(dump).not.toContain(Buffer.from(alice.ovk).toString('hex'));
    expect(dump).not.toContain(POOL.slice(2).toLowerCase());
    expect(store.name).toMatch(/^moor-shielded-[0-9a-f]{32}$/);
  });

  it('gives every account and pool its own database', async () => {
    const indexedDB = new IDBFactory();
    const a = await open(indexedDB);
    const b = await open(indexedDB, bob);
    const c = await open(indexedDB, alice, '0x00000000000000000000000000000000000000bb');
    expect(new Set([a.name, b.name, c.name]).size).toBe(3);
    expect(await b.load()).toBeUndefined();
  });

  it('refuses a record moved to another slot or altered', async () => {
    const indexedDB = new IDBFactory();
    const { store } = await scenario(indexedDB);
    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open(store.name);
      req.onsuccess = () => resolve(req.result);
    });
    const keys = await new Promise<IDBValidKey[]>((resolve) => {
      const req = db.transaction('notes').objectStore('notes').getAllKeys();
      req.onsuccess = () => resolve(req.result);
    });
    const records = await new Promise<Uint8Array[]>((resolve) => {
      const req = db.transaction('notes').objectStore('notes').getAll();
      req.onsuccess = () => resolve(req.result as Uint8Array[]);
    });
    expect(keys.length).toBeGreaterThanOrEqual(2);
    await new Promise<void>((resolve) => {
      const tx = db.transaction('notes', 'readwrite');
      tx.objectStore('notes').put(records[1], keys[0]);
      tx.oncomplete = () => resolve();
    });
    db.close();
    await expect(store.load()).rejects.toThrow(StoreError);
  });

  it('upgrades from an empty database and refuses one written by a newer app', async () => {
    const indexedDB = new IDBFactory();
    const store = await open(indexedDB);
    expect(await store.load()).toBeUndefined();
    store.close();
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(store.name, STORE_SCHEMA_VERSION + 1);
      req.onsuccess = () => {
        req.result.close();
        resolve();
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
    });
    await expect(open(indexedDB)).rejects.toThrow(StoreTooNewError);

    await IndexedDbStore.delete({ keys: alice, pool: POOL, indexedDB });
    expect(await (await open(indexedDB)).load()).toBeUndefined();
  });

  it('clears a version 1 database, written for the Sponge6 note format, and rescans from the start', async () => {
    const indexedDB = new IDBFactory();
    const { name } = await open(new IDBFactory());
    // What schema version 1 left behind: its five stores, a scan position and a leaf chunk.
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        for (const store of ['meta', 'leaves', 'notes', 'spent', 'sent']) {
          req.result.createObjectStore(store);
        }
      };
      req.onsuccess = () => {
        const tx = req.result.transaction(['meta', 'leaves'], 'readwrite');
        tx.objectStore('meta').put(new Uint8Array(40).fill(1), 'scan');
        tx.objectStore('leaves').put(new Uint8Array(32), 0);
        tx.oncomplete = () => {
          req.result.close();
          resolve();
        };
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
    });
    expect(STORE_SCHEMA_VERSION).toBe(8);
    const store = await open(indexedDB);
    expect(await store.load()).toBeUndefined();
    expect(await store.loadHolds()).toEqual(new Map());
    store.close();
  });

  it('clears a version 2 database, written before notes carried a deposit label, and rescans', async () => {
    const indexedDB = new IDBFactory();
    const { name } = await open(new IDBFactory());
    // What schema version 2 left behind: its six stores, a scan position and a leaf chunk.
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(name, 2);
      req.onupgradeneeded = () => {
        for (const store of ['meta', 'leaves', 'notes', 'spent', 'sent', 'swaps']) {
          req.result.createObjectStore(store);
        }
      };
      req.onsuccess = () => {
        const tx = req.result.transaction(['meta', 'leaves'], 'readwrite');
        tx.objectStore('meta').put(new Uint8Array(40).fill(1), 'scan');
        tx.objectStore('leaves').put(new Uint8Array(32), 0);
        tx.oncomplete = () => {
          req.result.close();
          resolve();
        };
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
    });
    const store = await open(indexedDB);
    expect(await store.load()).toBeUndefined();
    expect(await store.loadHolds()).toEqual(new Map());
    store.close();
  });

  it('reads a version 4 database again for the times its notes lack, and keeps its holds', async () => {
    const indexedDB = new IDBFactory();
    const { pool, store, scanner } = await scenario(indexedDB);
    const holds = new Map([[7n, 1_900_000_000n]]);
    await store.saveHolds(holds);
    store.close();
    // The same records under schema version 4, which kept the spent set as bare ids.
    const from = await openAt(indexedDB, store.name);
    const older = new IDBFactory();
    const stores = [...from.objectStoreNames].filter(
      (name) => name !== 'transfers' && name !== 'nodes',
    );
    const to = await openAt(older, store.name, 4, stores);
    for (const name of stores) {
      const read = from.transaction(name).objectStore(name);
      const [ids, records] = await Promise.all([done(read.getAllKeys()), done(read.getAll())]);
      const write = to.transaction(name, 'readwrite').objectStore(name);
      await Promise.all(
        ids.map((id, i) => done(write.put(name === 'spent' ? true : records[i], id))),
      );
    }
    from.close();
    to.close();

    const upgraded = await open(older);
    expect(await upgraded.load()).toBeUndefined();
    expect(await upgraded.loadHolds()).toEqual(holds);
    const again = await Scanner.open({
      confirmations: 0n,
      keys: alice,
      domain,
      source: pool,
      store: upgraded,
    });
    await again.sync();
    expect(again.notes({ includeSpent: true })).toEqual(scanner.notes({ includeSpent: true }));
  });

  it.each([
    ['on the word of one node', 6],
    ['without the nodes of its tree', 7],
  ])('reads again what an earlier version saved %s, and keeps its holds', async (_why, version) => {
    const indexedDB = new IDBFactory();
    const { store } = await scenario(indexedDB);
    const holds = new Map([[7n, 1_900_000_000n]]);
    await store.saveHolds(holds);
    store.close();
    const from = await openAt(indexedDB, store.name);
    const older = new IDBFactory();
    const stores = [...from.objectStoreNames].filter((name) => name !== 'nodes');
    const to = await openAt(older, store.name, version, stores);
    for (const name of stores) {
      const read = from.transaction(name).objectStore(name);
      const [ids, records] = await Promise.all([done(read.getAllKeys()), done(read.getAll())]);
      const write = to.transaction(name, 'readwrite').objectStore(name);
      await Promise.all(ids.map((id, i) => done(write.put(records[i], id))));
    }
    from.close();
    to.close();

    const upgraded = await open(older);
    expect(await upgraded.load()).toBeUndefined();
    expect(await upgraded.loadHolds()).toEqual(holds);
    upgraded.close();
    const db = await openAt(older, store.name);
    for (const name of stores.filter((s) => s !== 'meta'))
      expect(await done(db.transaction(name).objectStore(name).count())).toBe(0);
    db.close();
  });

  it('says when another tab takes it away, and not when it is closed here', async () => {
    const indexedDB = new IDBFactory();
    const onLost = vi.fn();
    const options = { keys: alice, pool: POOL, indexedDB, onLost };
    (await IndexedDbStore.open(options)).close();
    await IndexedDbStore.delete(options);
    expect(onLost).not.toHaveBeenCalled();
    const store = await IndexedDbStore.open(options);
    await IndexedDbStore.delete(options);
    expect(onLost).toHaveBeenCalledTimes(1);
    await expect(store.load()).rejects.toThrow(StoreConflictError);
  });

  it('keeps swap records and the swap tags of sent payments across a reload', async () => {
    const indexedDB = new IDBFactory();
    const pool = new FakeChain();
    pool.fund(alice, [[1_000n, usdcAsset]]);
    const store = await open(indexedDB);
    const scanner = await Scanner.open({
      confirmations: 0n,
      keys: alice,
      domain,
      source: pool,
      store,
    });
    await scanner.sync();
    const builder = new TransactionBuilder({
      keys: alice,
      pool: poolContext,
      scanner,
      prover: stubProver,
    });
    pool.swapRate = [2n, 1n];
    pool.include(
      await builder.swap({
        tokenIn: USDC,
        tokenOut: DAI,
        amount: 1_000n,
        minOut: 500n,
        route: { fees: [3000] },
        recipients: [
          { to: encodeAddress(newPaymentAddress(bob)), amount: 100n },
          { to: encodeAddress(newPaymentAddress(bob)), amount: 200n },
        ],
      }),
    );
    await scanner.sync();
    store.close();

    const reopened = await Scanner.open({
      confirmations: 0n,
      keys: alice,
      domain,
      source: pool,
      store: await open(indexedDB),
    });
    expect(reopened.swaps()).toEqual(scanner.swaps());
    expect(reopened.swaps()).toHaveLength(1);
    expect(reopened.swaps()[0]!.transactionHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(reopened.sent()).toEqual(scanner.sent());
    expect(reopened.sent().every((p) => p.swap === scanner.swaps()[0]!.position)).toBe(true);
    expect(reopened.balance(daiAsset)).toBe(scanner.balance(daiAsset));
  });

  it('carries on from pages another tab saved since it read the store', async () => {
    const indexedDB = new IDBFactory();
    const pool = new FakeChain();
    pool.fund(alice, [[1n, usdcAsset]]);
    const scanWith = async (store: IndexedDbStore) => {
      const scanner = await Scanner.open({
        confirmations: 0n,
        keys: alice,
        domain,
        source: pool,
        store,
      });
      await scanner.sync();
      return scanner;
    };
    const tabA = await open(indexedDB);
    await scanWith(tabA);
    const tabB = await open(indexedDB);
    const scannerB = await Scanner.open({
      confirmations: 0n,
      keys: alice,
      domain,
      source: pool,
      store: tabB,
    });

    // Tab A saves two more pages; tab B, still on the old state, tries to save its own cut of the same blocks.
    pool.fund(alice, [[2n, usdcAsset]]);
    const scannerA = await scanWith(tabA);
    pool.fund(alice, [[3n, usdcAsset]]);
    await scannerA.sync();
    await expect(tabB.apply(EMPTY_UPDATE)).rejects.toThrow(StoreConflictError);
    const { found } = await scannerB.sync();
    expect(found.filter((n) => n.note.value > 0n).map((n) => n.note.value)).toEqual([2n, 3n]);
    expect(scannerB.balance(usdcAsset)).toBe(6n);
    expect(scannerB.tree.root).toBe(scannerA.tree.root);

    // And back again: tab A follows what tab B saves.
    pool.fund(alice, [[4n, usdcAsset]]);
    await scannerB.sync();
    pool.fund(alice, [[5n, usdcAsset]]);
    await scannerA.sync();
    expect(scannerA.balance(usdcAsset)).toBe(15n);

    const reopened = await open(indexedDB);
    const state = await reopened.load();
    expect(Buffer.concat(state!.tree.map(({ leaves }) => leaves))).toEqual(
      Buffer.from(
        fieldBytes(pool.log.flatMap((e) => (e.type === 'commitment' ? [e.commitment] : []))),
      ),
    );
    expect((await scanWith(reopened)).balance(usdcAsset)).toBe(15n);
  });

  describe.each([
    ['in the browser', () => open(new IDBFactory())],
    ['in memory', () => Promise.resolve(new MemoryStore())],
  ])('takes a whole scan in place of what it has, %s', (_, made) => {
    it('with groups by their roots, paths beside notes, and a block read in part', async () => {
      const { scanner, store } = await scenario(new IDBFactory());
      const before = (await store.load())!;
      const groups = fieldBytes([5n, 6n]);
      const tree = [{ leaves: new Uint8Array(), groups, nodes: fieldBytes([7n]) }];
      const siblings = fieldBytes(Array.from({ length: 10 }, (_, i) => BigInt(i)));
      const notes = scanner.notes({ includeSpent: true }).map((note) => ({ ...note, siblings }));
      const list = { version: 1, groups: 2, digest: new Uint8Array(32).fill(9) };
      const state = { ...before, nextBlock: 77n, known: 2_050, list, tree, notes };

      const other = await made();
      await other.apply({ ...EMPTY_UPDATE, nextBlock: 9n, leaves: fieldBytes([1n, 2n, 3n]) });
      await other.replace(state);
      expect(await other.load()).toEqual(state);

      // What comes next goes on top of it.
      await other.apply({ ...EMPTY_UPDATE, nextBlock: 80n, leaves: fieldBytes([4n]) });
      const after = (await other.load())!;
      expect(after.nextBlock).toBe(80n);
      expect(after.known).toBeUndefined();
      expect(after.list).toEqual(list);
      expect(after.tree).toEqual([...tree, { leaves: fieldBytes([4n]), nodes: new Uint8Array() }]);
    });
  });

  it('can be looked at without taking what another tab saved for its own', async () => {
    const indexedDB = new IDBFactory();
    const [tabA, tabB] = [await open(indexedDB), await open(indexedDB)];
    await tabA.apply({ ...EMPTY_UPDATE, nextBlock: 9n, leaves: fieldBytes([1n]) });
    expect((await tabB.peek())!.nextBlock).toBe(9n);
    await expect(tabB.apply(EMPTY_UPDATE)).rejects.toThrow(StoreConflictError);
    await tabB.load();
    await tabB.apply({ ...EMPTY_UPDATE, nextBlock: 10n });
    expect((await tabA.peek())!.nextBlock).toBe(10n);
  });

  it('does not put a whole scan over what another tab saved since', async () => {
    const indexedDB = new IDBFactory();
    const [tabA, tabB] = [await open(indexedDB), await open(indexedDB)];
    await tabA.apply({ ...EMPTY_UPDATE, nextBlock: 9n, leaves: fieldBytes([1n]) });
    const state = { ...(await tabA.load())!, nextBlock: 5n };
    await expect(tabB.replace(state)).rejects.toThrow(StoreConflictError);
    expect((await tabA.load())!.nextBlock).toBe(9n);
  });

  it('keeps what another node has yet to confirm, until it has', async () => {
    const indexedDB = new IDBFactory();
    const of = (n: number) =>
      ({ transaction: `0x${n}a`, block: BigInt(n), story: `0x${n}b` }) as const;
    for (const store of [new MemoryStore(), await open(indexedDB)]) {
      await store.apply({ ...EMPTY_UPDATE, nextBlock: 9n });
      const state = (await store.load())!;
      expect(state.unconfirmed).toBeUndefined();
      await store.replace({ ...state, unconfirmed: [of(1), of(2), of(3)] });
      await store.apply({ ...EMPTY_UPDATE, nextBlock: 10n });
      await store.confirm([of(2), of(7), { ...of(3), story: '0x9b' }]);
      expect((await store.load())!.unconfirmed).toEqual([of(1), of(3)]);
      expect(await rawDump(indexedDB, (await indexedDB.databases())[0]?.name ?? '')).not.toContain(
        '0x1a',
      );
      await store.confirm([of(1), of(3)]);
      expect((await store.load())!.unconfirmed).toBeUndefined();
      await store.replace({ ...state, unconfirmed: [of(1)] });
      await store.replace(state);
      expect((await store.load())!.unconfirmed).toBeUndefined();
    }
  });

  it('empties itself of what another node tells otherwise, and of nothing else', async () => {
    const indexedDB = new IDBFactory();
    const of = (n: number, story: Hex = `0x${n}b`) =>
      ({ transaction: `0x${n}a`, block: BigInt(n), story }) as const;
    for (const store of [new MemoryStore(), await open(indexedDB)]) {
      await store.apply({ ...EMPTY_UPDATE, nextBlock: 9n, leaves: fieldBytes([1n]) });
      await store.saveHolds(new Map([[5n, 6n]]));
      await store.replace({ ...(await store.load())!, unconfirmed: [of(1), of(2)] });
      await store.refuse([of(3), of(1, '0x9b')]);
      expect((await store.load())!.unconfirmed).toEqual([of(1), of(2)]);

      await store.refuse([of(3), of(2)]);
      expect(await store.load()).toBeUndefined();
      expect(await store.loadHolds()).toEqual(new Map([[5n, 6n]]));
      await store.apply({ ...EMPTY_UPDATE, nextBlock: 4n, leaves: fieldBytes([2n]) });
      expect((await store.load())!.nextBlock).toBe(4n);
    }
  });

  it('refuses the next page of a tab whose scan another one has thrown away', async () => {
    const indexedDB = new IDBFactory();
    const waiting = { transaction: '0x1a', block: 1n, story: '0x1b' } as const;
    const [tabA, tabB] = [await open(indexedDB), await open(indexedDB)];
    await tabA.apply({ ...EMPTY_UPDATE, nextBlock: 9n, leaves: fieldBytes([1n]) });
    await tabA.replace({ ...(await tabA.load())!, unconfirmed: [waiting] });
    await tabB.load();
    await tabA.refuse([waiting]);
    const next = { ...EMPTY_UPDATE, nextBlock: 10n, leaves: fieldBytes([2n]) };
    await expect(tabB.apply(next)).rejects.toThrow(StoreConflictError);
  });

  it.each(['thrown away and begun again', 'put another one in its place'])(
    'refuses the next page of a tab when another one has %s, also when that goes just as far',
    async (how) => {
      const indexedDB = new IDBFactory();
      const waiting = { transaction: '0x1a', block: 1n, story: '0x1b' } as const;
      const [tabA, tabB] = [await open(indexedDB), await open(indexedDB)];
      const page = { ...EMPTY_UPDATE, nextBlock: 9n, leaves: fieldBytes([1n]) };
      await tabA.apply({ ...page, unconfirmed: [waiting] });
      const state = (await tabB.load())!;
      if (how.startsWith('put')) await tabA.replace(state);
      else {
        await tabA.refuse([waiting]);
        await tabA.apply(page);
      }
      const next = { ...EMPTY_UPDATE, nextBlock: 10n, leaves: fieldBytes([2n]) };
      await expect(tabB.apply(next)).rejects.toThrow(StoreConflictError);
      await tabB.load();
      await tabB.apply(next);
      await tabB.apply({ ...next, nextBlock: 11n });
      expect((await tabB.load())!.nextBlock).toBe(11n);
    },
  );

  it('writes down with a page what another node has yet to confirm of it', async () => {
    const indexedDB = new IDBFactory();
    const of = (n: number) =>
      ({ transaction: `0x${n}a`, block: BigInt(n), story: `0x${n}b` }) as const;
    for (const store of [new MemoryStore(), await open(indexedDB)]) {
      await store.apply({ ...EMPTY_UPDATE, nextBlock: 2n, unconfirmed: [of(1)] });
      await store.apply({ ...EMPTY_UPDATE, nextBlock: 3n });
      await store.apply({ ...EMPTY_UPDATE, nextBlock: 5n, unconfirmed: [of(3), of(4)] });
      expect((await store.load())!.unconfirmed).toEqual([of(1), of(3), of(4)]);
    }
  });

  it('refuses a saved scan from a chain that was restarted, and starts clean once it is deleted', async () => {
    const indexedDB = new IDBFactory();
    const { store } = await scenario(indexedDB);
    store.close();
    const options = { confirmations: 0n, keys: alice, domain };

    // Same pool address and chain id, fewer blocks: the saved position is past the new head.
    const shorter = new FakeChain();
    shorter.fund(alice, [[1n, usdcAsset]]);
    const resumedShort = await Scanner.open({
      ...options,
      source: shorter,
      store: await open(indexedDB),
    });
    await expect(resumedShort.sync()).rejects.toThrow(StaleStoreError);

    // More blocks than before but a different history: the saved tree's root was never the pool's.
    const longer = new FakeChain();
    for (let i = 0; i < 6; i++) longer.fund(alice, [[1n, usdcAsset]]);
    const store2 = await open(indexedDB);
    const resumedLong = await Scanner.open({ ...options, source: longer, store: store2 });
    await expect(resumedLong.sync()).rejects.toThrow(StaleStoreError);
    store2.close();

    // The pool starts later than the saved scan ended, so nothing in that scan can be this pool's.
    const later = new FakeChain();
    later.block = 1_000n;
    const store3 = await open(indexedDB);
    const resumedLater = await Scanner.open({
      ...options,
      source: later,
      store: store3,
      startBlock: 900n,
    });
    await expect(resumedLater.sync()).rejects.toThrow(StaleStoreError);
    store3.close();

    await IndexedDbStore.delete({ keys: alice, pool: POOL, indexedDB });
    const fresh = await Scanner.open({ ...options, source: shorter, store: await open(indexedDB) });
    expect(fresh.balance(usdcAsset)).toBe(0n);
    await fresh.sync();
    expect(fresh.balance(usdcAsset)).toBe(1n);
    expect(fresh.sent()).toEqual([]);
  });
});
