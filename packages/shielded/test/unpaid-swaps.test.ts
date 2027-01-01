import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { IndexedDbStore, UnpaidSwaps, deriveShieldedKeys } from '../src/index';
import type { UnpaidSwap } from '../src/index';
import { databaseName, request, storeKey, transactionDone } from '../src/store-idb';
import { DAI, POOL, chain } from './fake-chain';

const keys = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);
const swap = (commitment: bigint): UnpaidSwap => ({
  commitment,
  token: DAI,
  owed: [
    { to: 'moor1linh', amount: 10n ** 30n },
    { to: 'moor1minh', amount: 2n },
  ],
  deadline: 1_000n,
});
const fee = 0.0003;
const sending = { nullifiers: [5n, 6n], deadline: 2_000n };

describe('the swaps that still owe someone', () => {
  it('are kept through a reload and from two tabs, for the same account only', async () => {
    const options = { keys, pool: POOL, indexedDB: new IDBFactory() };
    const [swaps, tab] = [await UnpaidSwaps.open(options), await UnpaidSwaps.open(options)];
    expect(await swaps.all()).toEqual([]);
    await Promise.all([swaps.save(swap(1n)), tab.save(swap(2n))]);
    await swaps.save({ ...swap(1n), fee, sending });
    swaps.close();
    const again = await UnpaidSwaps.open(options);
    expect(await again.all()).toEqual([{ ...swap(1n), fee, sending }, swap(2n)]);
    await again.remove(2n);
    expect(await tab.all()).toEqual([{ ...swap(1n), fee, sending }]);
    const other = deriveShieldedKeys(new Uint8Array(64).fill(2), chain);
    expect(await (await UnpaidSwaps.open({ ...options, keys: other })).all()).toEqual([]);
  });

  it('outlive the scan, which is deleted whenever it is out of step', async () => {
    const options = { keys, pool: POOL, indexedDB: new IDBFactory() };
    (await IndexedDbStore.open(options)).close();
    const swaps = await UnpaidSwaps.open(options);
    await swaps.save(swap(1n));
    await IndexedDbStore.delete(options);
    expect(await swaps.all()).toEqual([swap(1n)]);
  });

  it('say nothing to someone who reads the disk', async () => {
    const indexedDB = new IDBFactory();
    const options = { keys, pool: POOL, indexedDB };
    await (await UnpaidSwaps.open(options)).save(swap(0xabcdefn));
    const [{ name }] = (await indexedDB.databases()) as [{ name: string }];
    const db = await request(indexedDB.open(name));
    const [table] = [...db.objectStoreNames];
    const store = db.transaction(table!).objectStore(table!);
    expect(await request(store.getAllKeys())).toEqual(['list']);
    const record = (await request<unknown>(store.get('list'))) as Uint8Array;
    expect(new TextDecoder().decode(record)).not.toMatch(/moor1|11259375|abcdef/i);
  });

  it('start over when what was saved cannot be read', async () => {
    const indexedDB = new IDBFactory();
    const options = { keys, pool: POOL, indexedDB };
    const swaps = await UnpaidSwaps.open(options);
    await swaps.save(swap(1n));
    const db = await request(indexedDB.open(databaseName(storeKey(options), 'unpaid-swaps')));
    const tx = db.transaction('unpaid-swaps', 'readwrite');
    tx.objectStore('unpaid-swaps').put(new Uint8Array(60), 'list');
    await transactionDone(tx);
    expect(await swaps.all()).toEqual([]);
    await swaps.save(swap(2n));
    expect(await swaps.all()).toEqual([swap(2n)]);
  });
});
