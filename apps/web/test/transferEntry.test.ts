import { pad } from 'viem';
import { describe, expect, it } from 'vitest';

import { transferEntry } from '../src/lib/transferEntry';
import type { LocalTransfer } from '../src/private/localPool';

const WALLET = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const moved = (more: Partial<LocalTransfer>): LocalTransfer => ({
  ...{ id: 'move-4', kind: 'Withdraw', token: 'ETH', amount: 2, moorFee: 0.003, wallet: WALLET },
  ...{ account: pad(WALLET), time: null, block: 9 },
  ...more,
});
const crossing = { id: pad('0xdd'), toChain: 8453, take: pad('0xdc'), receiver: null, end: null };
const BASE = { chain: 'base', token: 'USDC' } as const;

describe('a row of the history', () => {
  it('names the wallet a withdrawal went to', () => {
    expect(transferEntry(moved({}))).toMatchObject({
      ...{ id: 'move-4', kind: 'Withdraw', title: 'To 0xf39F…2266', amount: '−2 ETH' },
      ...{ status: 'Completed', from: 'private', to: WALLET },
    });
  });

  it('calls a swap to another network one, and waits until it is there', () => {
    expect(transferEntry(moved({ crossing }), { to: BASE })).toMatchObject({
      ...{ kind: 'Swap', title: 'To Base', across: 'base', pair: ['ETH', 'USDC'] },
      ...{ status: 'Pending', from: 'private', to: 'private' },
    });
  });

  it('says whose address on that network gets it', () => {
    const there = { ...crossing, receiver: WALLET, end: 'arrived' as const };
    expect(transferEntry(moved({ crossing: there }), { to: BASE })).toMatchObject({
      ...{ title: 'To 0xf39F…2266 on Base', status: 'Completed', to: WALLET },
    });
  });

  it('takes one paid to an address as done once nothing came back for an hour', () => {
    const at = (minutes: number, more = {}) =>
      transferEntry(
        moved({
          time: Math.floor(Date.now() / 1000) - minutes * 60,
          crossing: { ...crossing, receiver: WALLET, ...more },
        }),
        { to: BASE },
      ).status;
    expect([at(5), at(61)]).toEqual(['Pending', 'Completed']);
    expect(at(61, { end: 'back' })).toBe('Failed');
    // What goes into the private balance there is seen when it comes in.
    expect(at(61, { receiver: null })).toBe('Pending');
  });

  it('says so when the money came back', () => {
    const end = 'back' as const;
    expect(transferEntry(moved({ crossing: { ...crossing, end } }), { to: BASE }).status).toBe(
      'Failed',
    );
  });

  it('tells money that arrived or came back from a deposit of the wallet', () => {
    const put = moved({ kind: 'Deposit', token: 'USDC', amount: 96 });
    const from = { from: 'ethereum', to: 'base', side: 'arrival' } as const;
    expect(transferEntry(put, { end: from })).toMatchObject({
      ...{ kind: 'Swap', title: 'From Ethereum', amount: '+96 USDC', across: 'ethereum' },
      ...{ from: 'private', to: 'private' },
    });
    expect(transferEntry(put, { end: { ...from, side: 'departure' } })).toMatchObject({
      ...{ title: 'Back from a swap to Base', across: 'base', isReturn: true },
    });
    expect(transferEntry(put)).toMatchObject({ kind: 'Deposit', from: WALLET, sender: WALLET });
  });
});
