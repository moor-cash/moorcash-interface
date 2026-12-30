import { moorPoolAbi, moorRelayFeesAbi } from '@moor/contracts';
import { toEventSelector } from 'viem';
import type { AbiEvent } from 'viem';
import { expect, it } from 'vitest';

import { EVENTS, eventOf } from '../src/logs';
import { CHAIN, Pool } from './pool';

it('knows the events by their hashes', () => {
  const all = [...moorPoolAbi, ...moorRelayFeesAbi].filter((e) => e.type === 'event') as AbiEvent[];
  for (const [name, hash] of Object.entries(EVENTS))
    expect(hash, name).toBe(toEventSelector(all.find((e) => e.name === name)!));
});

it('reads a log as the app does', () => {
  const pool = new Pool();
  pool.transaction({ surplus: true });
  pool.payOut('Released');
  pool.payOut('Claimed');
  pool.transaction({ ciphertext: 10 });
  const events = pool.logs.flatMap((log) => eventOf(log, CHAIN) ?? []);
  expect(events).toEqual(pool.events());
});

it('takes no event of one contract from another', () => {
  const pool = new Pool();
  pool.transaction();
  pool.payOut();
  const [note, payout] = [pool.logs.at(-2)!, pool.logs.at(-1)!];
  expect(eventOf({ ...note, address: payout.address }, CHAIN)).toBeUndefined();
  expect(eventOf({ ...payout, address: note.address }, CHAIN)).toBeUndefined();
});
