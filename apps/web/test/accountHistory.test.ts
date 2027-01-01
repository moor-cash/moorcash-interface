import type { Scanner } from '@moor/shielded';
import { pad, zeroHash } from 'viem';
import type { Hex } from 'viem';
import { describe, expect, it } from 'vitest';

import { accountHistory, type HistoryOf } from '../src/private/accountHistory';

const ETHER = '0x0000000000000000000000000000000000000000';
const ONE_TIME = '0x00000000000000000000000000000000000000dD';
const TAKE = pad('0xdc');

/** The history of an account that made one withdrawal. */
const transfer = (receiver: Hex, end: 'arrived' | 'back' | null = null) =>
  accountHistory({
    scanner: {
      openWithdrawals: () => [],
      transfers: () => [
        {
          ...{ position: 4, kind: 'withdraw', token: ETHER, amount: 2n * 10n ** 18n, fee: 0n },
          ...{ account: ONE_TIME, blockNumber: 9n },
          crossing: {
            contract: ONE_TIME,
            toChain: 8453,
            takeToken: TAKE,
            receiver,
            salt: zeroHash,
          },
        },
      ],
    } as unknown as Scanner,
    mainAddress: '',
    assets: () => new Map(),
    tokenOf: () => 'ETH',
    decimalsOf: () => 18,
    incoming: () => [],
    crossing: {
      owner: { ask: 1n },
      accountOf: () => pad(ONE_TIME),
      settled: { end: () => end, add: () => undefined },
    },
  } satisfies HistoryOf).transfers()[0]!;

describe('a withdrawal that went to another chain', () => {
  it('says where to, and that it is not there yet', () => {
    expect(transfer(zeroHash).crossing).toEqual({
      ...{ id: pad(ONE_TIME), toChain: 8453, take: TAKE, receiver: null, end: null },
    });
  });

  it('says whose address it goes to, and how it ended', () => {
    const { crossing } = transfer(pad('0x99'), 'arrived');
    expect(crossing).toMatchObject({
      receiver: '0x0000000000000000000000000000000000000099',
      end: 'arrived',
    });
  });
});
