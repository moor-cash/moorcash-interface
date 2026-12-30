import { GroupBuilder, listDigest, piecesOf, readGroup } from '@moor/shielded/pool-list';
import { bytesToHex } from 'viem';
import { expect, it } from 'vitest';

import { eventOf } from '../src/logs';
import { CHAIN } from './pool';
import { VECTOR, vectorLogs } from './vector';

it('makes of a made-up log the list the relayer’s builder makes', async () => {
  const chain = { ...CHAIN, pool: VECTOR.pool, forwarder: VECTOR.forwarder };
  const groups = new GroupBuilder().add(vectorLogs().flatMap((log) => eventOf(log, chain) ?? []));
  expect(groups).toHaveLength(VECTOR.groups);
  const rows = groups.flatMap((group) => readGroup(group).rows);
  const kinds = new Set(rows.map(({ kind, outputs }) => `${kind} ${outputs}`));
  expect([...kinds].sort()).toEqual([
    ...['own 5', 'own 6', 'passedOn 0', 'payment 5', 'payment 6'],
    ...['unmarked 5', 'unmarked 6', 'wide 5', 'wide 6'],
  ]);
  expect(bytesToHex(await listDigest(await piecesOf(groups)))).toBe(VECTOR.digest);
});
