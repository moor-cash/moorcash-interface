import { moorAccountsAbi } from '@moor/contracts';
import { decodeFunctionData, recoverAddress, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import { privateKeyToAddress } from 'viem/accounts';
import { describe, expect, it } from 'vitest';

import { AS_VALUE, accountOrderDigest, signedRun } from '../src/accounts';
import type { AccountOrder } from '../src/accounts';

const CONTRACT: Address = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const SECRET: Hex = `0x${'00'.repeat(31)}01`;
const at = (n: number): Address => `0x${n.toString(16).padStart(40, '0')}`;

const ORDER: AccountOrder = {
  key: privateKeyToAddress(SECRET),
  steps: [
    {
      target: at(0xaa),
      value: 5n,
      data: `0x01020304${'00'.repeat(32)}`,
      fills: [
        { token: at(0xbb), keep: 1n, numerator: 2n, denominator: 3n, minimum: 4n, offset: 4n },
        {
          token: zeroAddress,
          keep: 0n,
          numerator: 1n,
          denominator: 1n,
          minimum: 9n,
          offset: AS_VALUE,
        },
      ],
    },
    { target: at(0xcc), value: 0n, data: '0x', fills: [] },
  ],
  fee: 7n,
  feeTo: at(0xdd),
  deadline: 1_800_000_000n,
  salt: `0x${'11'.repeat(32)}`,
};

describe('an order of a one-time account', () => {
  it('has the digest MoorAccounts.digestOf gives on a chain', () => {
    expect(accountOrderDigest({ contract: CONTRACT, chainId: 31337, order: ORDER })).toBe(
      '0x3fd1f807c24a0a8ace595bf61cd26513f60c32d223bd364c0bacb7b80b6ba945',
    );
  });

  it('is signed by its own key and sent to run as it stands', async () => {
    const { to, data } = await signedRun({
      contract: CONTRACT,
      chainId: 31337,
      order: ORDER,
      secret: SECRET,
    });
    const { functionName, args } = decodeFunctionData({ abi: moorAccountsAbi, data });
    const [order, signature] = args as [AccountOrder, Hex];
    expect([to, functionName]).toEqual([CONTRACT, 'run']);
    expect(order.steps[0]!.fills[1]!.offset).toBe(AS_VALUE);
    const hash = accountOrderDigest({ contract: CONTRACT, chainId: 31337, order });
    expect(await recoverAddress({ hash, signature })).toBe(ORDER.key);
  });

  it('is not signed by any other key', async () => {
    const other: Hex = `0x${'00'.repeat(31)}02`;
    await expect(
      signedRun({ contract: CONTRACT, chainId: 31337, order: ORDER, secret: other }),
    ).rejects.toThrow('key');
  });
});
