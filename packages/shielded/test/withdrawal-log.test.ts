import { IDBFactory } from 'fake-indexeddb';
import type { Address } from 'viem';
import { describe, expect, it } from 'vitest';

import { IndexedDbStore, StoreError, WithdrawalLog, deriveShieldedKeys } from '../src/index';
import type { LoggedWithdrawal, OpenWithdrawal } from '../src/index';
import { POOL, USDC, chain } from './fake-chain';

const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);
const bob = deriveShieldedKeys(new Uint8Array(64).fill(2), chain);

const withdrawal = (index: number): LoggedWithdrawal => ({
  account: `0x${String(index).repeat(40)}`,
  forwarder: '0x00000000000000000000000000000000000000f1',
  terms: {
    recipient: '0x00000000000000000000000000000000000000b0',
    token: USDC,
    fee: 10n ** 15n,
    sold: 2_000_000n,
    path: `0x${'ab'.repeat(43)}`,
    salt: `0x${'cd'.repeat(32)}`,
  },
  paidOut: 100n,
  deadline: 1_000n,
});

describe('withdrawal log', () => {
  it('gives back exactly the terms it was given, after a reload and for the same account only', async () => {
    const indexedDB = new IDBFactory();
    const log = await WithdrawalLog.open({ keys: alice, pool: POOL, indexedDB });
    await log.add(withdrawal(1));
    log.close();
    const again = await WithdrawalLog.open({ keys: alice, pool: POOL, indexedDB });
    expect(await again.all()).toEqual([withdrawal(1)]);
    const other = await WithdrawalLog.open({ keys: bob, pool: POOL, indexedDB });
    expect(await other.all()).toEqual([]);
  });

  it('outlives the scan, which is deleted whenever it is out of step', async () => {
    const indexedDB = new IDBFactory();
    const options = { keys: alice, pool: POOL, indexedDB };
    (await IndexedDbStore.open(options)).close();
    const log = await WithdrawalLog.open(options);
    await log.add(withdrawal(1));
    await IndexedDbStore.delete(options);
    expect(await log.all()).toHaveLength(1);
  });

  it('reports what waits, ignores dust, and drops a record only once the pool refuses it', async () => {
    const log = await WithdrawalLog.open({
      keys: alice,
      pool: POOL,
      indexedDB: new IDBFactory(),
    });
    await log.add(withdrawal(1));
    await log.add(withdrawal(2));
    const held = new Map<Address, bigint>([
      [withdrawal(1).account, 98n],
      [withdrawal(2).account, 3n],
    ]);
    const balanceOf = (w: OpenWithdrawal) => Promise.resolve(held.get(w.account)!);
    expect(await log.waiting(balanceOf, [], 900n)).toEqual([withdrawal(1)]);
    expect(await log.all()).toHaveLength(2);
    // Just past the deadline a last block may still be on its way to the node.
    await log.waiting(balanceOf, [], 1_300n);
    expect(await log.all()).toHaveLength(2);
    expect(await log.waiting(balanceOf, [], 2_000n)).toEqual([withdrawal(1)]);
    expect(await log.all()).toEqual([withdrawal(1)]);
  });

  it('keeps every record when the balance cannot be read', async () => {
    const log = await WithdrawalLog.open({
      keys: alice,
      pool: POOL,
      indexedDB: new IDBFactory(),
    });
    await log.add(withdrawal(1));
    await expect(
      log.waiting(() => Promise.reject(new StoreError('node down')), [], 9_000n),
    ).rejects.toThrow('node down');
    expect(await log.all()).toHaveLength(1);
  });
});
