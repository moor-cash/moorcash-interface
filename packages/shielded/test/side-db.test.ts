import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { PaidNames, UnpaidSwaps, WithdrawalLog, deriveShieldedKeys } from '../src/index';
import type { LoggedWithdrawal } from '../src/index';
import { DAI, POOL, chain } from './fake-chain';

const keys = deriveShieldedKeys(new Uint8Array(64).fill(1), chain);

/** A browser that can take its connections away, or have no room for a database. */
function browser() {
  const indexedDB = new IDBFactory();
  const open = indexedDB.open.bind(indexedDB);
  const connections: IDBDatabase[] = [];
  const is = { full: false };
  indexedDB.open = (...args) => {
    if (is.full) throw new DOMException('no room', 'QuotaExceededError');
    const opening = open(...args);
    opening.addEventListener('success', () => connections.push(opening.result));
    return opening;
  };
  const cut = () => connections.forEach((connection) => connection.close());
  return { options: { keys, pool: POOL, indexedDB }, connections, cut, is };
}
type Options = ReturnType<typeof browser>['options'];

const account = '0x00000000000000000000000000000000000000a1';
const zero = '0x0000000000000000000000000000000000000000';
const withdrawal: LoggedWithdrawal = {
  ...({ account, forwarder: zero } as const),
  ...{ paidOut: 5n, deadline: 9n },
  terms: { recipient: account, token: zero, fee: 1n, sold: 0n, path: '0x', salt: '0x' },
};

describe.each([
  [
    'who a swap still owes',
    (options: Options) => {
      const list = new UnpaidSwaps(options);
      return {
        keep: () => list.save({ commitment: 1n, token: DAI, owed: [], deadline: 9n }),
        read: () => list.all(),
      };
    },
  ],
  [
    'withdrawals on their way',
    (options: Options) => {
      const list = new WithdrawalLog(options);
      return { keep: () => list.add(withdrawal), read: () => list.all() };
    },
  ],
  [
    'usernames paid',
    (options: Options) => {
      const list = new PaidNames(options);
      return {
        keep: () => list.save({ address: 'moor1linh', name: 'linh', time: 1 }),
        read: () => list.load(),
      };
    },
  ],
])('the list of %s', (_, listIn) => {
  it('is read and added to after the browser took the connection from the page', async () => {
    const { options, cut } = browser();
    const list = listIn(options);
    await list.keep();
    const before = await list.read();
    expect(before).toHaveLength(1);
    cut();
    expect(await list.read()).toEqual(before);
    cut();
    await list.keep();
    expect(await listIn(options).read()).toEqual(before);
  });

  it('answers everyone who asks at once after that', async () => {
    const { options, cut, connections } = browser();
    const list = listIn(options);
    await list.keep();
    cut();
    const answers = await Promise.all([list.read(), list.read(), list.keep(), list.read()]);
    for (const answer of answers) if (answer) expect(answer).toHaveLength(1);
    expect(connections).toHaveLength(2);
  });

  it('fails what is asked of it while there is no room, and works once there is', async () => {
    const { options, is, connections } = browser();
    is.full = true;
    const list = listIn(options);
    await expect(list.keep()).rejects.toThrow('no room');
    await expect(list.read()).rejects.toThrow('no room');
    is.full = false;
    await list.keep();
    expect(await list.read()).toHaveLength(1);
    expect(connections).toHaveLength(1);
  });
});
