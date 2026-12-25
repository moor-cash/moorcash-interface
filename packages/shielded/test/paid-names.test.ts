import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { IndexedDbStore, PaidNames, deriveShieldedKeys } from '../src/index';
import { POOL, chain } from './fake-chain';

const keys = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);
const linh = { address: 'moor1linh', name: 'linh.tran', time: 1 };
const minh = { address: 'moor1minh', name: 'minh', time: 2 };

describe('the usernames paid', () => {
  it('are kept through a reload and from two tabs, for the same account only', async () => {
    const indexedDB = new IDBFactory();
    const options = { keys, pool: POOL, indexedDB };
    const [names, tab] = [await PaidNames.open(options), await PaidNames.open(options)];
    expect(await names.load()).toEqual([]);
    await Promise.all([names.save(linh), tab.save(minh)]);
    await names.save({ ...linh, time: 3 });
    names.close();
    expect(await (await PaidNames.open(options)).load()).toEqual([{ ...linh, time: 3 }, minh]);
    const other = deriveShieldedKeys(new Uint8Array(64).fill(2), chain);
    expect(await (await PaidNames.open({ ...options, keys: other })).load()).toEqual([]);
  });

  it('outlive the scan, which is deleted whenever it is out of step', async () => {
    const options = { keys, pool: POOL, indexedDB: new IDBFactory() };
    (await IndexedDbStore.open(options)).close();
    const names = await PaidNames.open(options);
    await names.save(linh);
    await IndexedDbStore.delete(options);
    expect(await names.load()).toEqual([linh]);
  });
});
