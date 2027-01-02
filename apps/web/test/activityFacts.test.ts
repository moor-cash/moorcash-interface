import { beforeEach, describe, expect, it } from 'vitest';

import {
  factsFor,
  factsKey,
  loadFacts,
  saveFacts,
  withRecorded,
  withTransfers,
} from '../src/lib/activityFacts';
import type { Activity } from '../src/lib/market';

const hash = `0x${'ab'.repeat(32)}`;
const relayer = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';

describe('activity facts', () => {
  beforeEach(() => localStorage.clear());

  it('keeps who sent an action across a reload, and nothing beyond the listed facts', () => {
    const facts = new Map([
      [
        factsKey('local', 'swap-7'),
        {
          ...{ hash, block: 12, sender: relayer, relayed: true, title: 'not kept' },
          received: { amount: 30.96, symbol: 'USDC' },
        },
      ],
    ]);
    saveFacts(facts);
    expect(loadFacts().get('local:swap-7')).toEqual({
      received: { amount: 30.96, symbol: 'USDC' },
      hash,
      block: 12,
      sender: relayer,
      relayed: true,
    });
  });

  it('reads nothing from storage that holds something else', () => {
    localStorage.setItem('moor.activity-facts', '[1,2]');
    expect(loadFacts().size).toBe(0);
    localStorage.setItem('moor.activity-facts', '{');
    expect(loadFacts().size).toBe(0);
  });

  it('drops facts that belong to another transaction at the same position', () => {
    const saved = { hash, block: 12, sender: relayer };
    expect(factsFor(saved, { hash: hash.toUpperCase().replace('0X', '0x'), block: 12 })).toBe(
      saved,
    );
    expect(factsFor(saved, { hash: `0x${'cd'.repeat(32)}`, block: 12 })).toBeUndefined();
    expect(factsFor({ block: 12 }, { hash: undefined, block: 13 })).toBeUndefined();
    expect(factsFor({ block: 12 }, { hash: undefined, block: 12 })).toEqual({ block: 12 });
  });
});

describe('deposits and withdrawals found by the scan', () => {
  const entry = (id: string, more: Partial<Activity> = {}): Activity => ({
    id,
    chain: 'robinhood',
    scope: 'public',
    kind: 'Deposit',
    title: 'Into private balance',
    amount: '+1 ETH',
    status: 'Completed',
    ...more,
  });
  const ids = (list: Activity[]) => list.map((a) => a.id);

  it('are listed after a reload, when nothing was recorded', () => {
    const found = [entry('move-5', { hash })];
    expect(withTransfers([], found, 'robinhood')).toEqual(found);
  });

  it('take the place of the entry recorded when the action ran, once and under its id', () => {
    const found = [entry('move-5', { hash, block: 12 })];
    const once = withTransfers([entry('x1', { hash })], found, 'robinhood');
    expect(once).toEqual([entry('x1', { hash, block: 12 })]);
    expect(withTransfers(once, found, 'robinhood')).toEqual(once);
  });

  it('keep what the scan has not reached and other networks, and drop what it lists anew', () => {
    const list = [
      entry('x2', { hash: `0x${'cd'.repeat(32)}` }),
      entry('swap-9'),
      entry('move-1', { chain: 'local' }),
    ];
    expect(ids(withTransfers(list, [entry('move-5', { hash })], 'robinhood'))).toEqual([
      'move-5',
      'x2',
      'move-1',
    ]);
  });

  it('show once when the scan lists a withdrawal before the action is recorded', () => {
    const scanned = entry('move-5', { hash, block: 12 });
    const list = withRecorded([scanned], entry('x1', { hash }));
    expect(list).toEqual([{ ...scanned, id: 'x1' }]);
    expect(withTransfers(list, [scanned], 'robinhood')).toEqual(list);
    const other = entry('x2', { hash: `0x${'cd'.repeat(32)}` });
    expect(ids(withRecorded(list, other))).toEqual(['x2', 'x1']);
  });
});
