import { beforeEach, describe, expect, it } from 'vitest';

import { factsFor, factsKey, loadFacts, saveFacts } from '../src/lib/activityFacts';

const hash = `0x${'ab'.repeat(32)}`;
const relayer = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';

describe('activity facts', () => {
  beforeEach(() => localStorage.clear());

  it('keeps who sent an action across a reload, and nothing beyond the listed facts', () => {
    const facts = new Map([
      [
        factsKey('local', 'swap-7'),
        { hash, block: 12, sender: relayer, relayed: true, title: 'not kept' },
      ],
    ]);
    saveFacts(facts);
    expect(loadFacts().get('local:swap-7')).toEqual({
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
