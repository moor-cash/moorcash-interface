import type { PreparedTransaction } from '@moor/shielded';
import { describe, expect, it, vi } from 'vitest';

import { aheadSlot } from '../src/private/ahead';
import { depositor, type DepositorOptions } from '../src/private/deposits';

const USDC = '0x1111111111111111111111111111111111111111';
const HASH = `0x${'ab'.repeat(32)}` as const;
const WALLET = '0x2222222222222222222222222222222222222222';

function setUp(over: Partial<DepositorOptions<string>> = {}) {
  const steps: string[] = [];
  const built = vi.fn((params: { root: bigint; amount: bigint }) =>
    Promise.resolve({ kind: 'deposit', made: params } as unknown as PreparedTransaction),
  );
  const options: DepositorOptions<string> = {
    chain: 'robinhood',
    paying: () => WALLET,
    ahead: aheadSlot(),
    build: built,
    root: () => Promise.resolve(7n),
    addressOf: () => USDC,
    units: (_, amount) => BigInt(amount),
    limit: () => Promise.resolve(null),
    keysChecked: () => true,
    confirmKeys: () => Promise.resolve(void steps.push('signed again')),
    prove: async (_, build) => ({ tx: await build(), proofSeconds: 1 }),
    submit: (tx, from) => {
      steps.push('sent');
      expect(tx.kind).toBe('deposit');
      return Promise.resolve({ txHash: HASH, sender: from });
    },
    ...over,
  };
  return { deposits: depositor(options), built, steps };
}
const progress = () => undefined;

describe('depositor', () => {
  it('proves over the root the pool has at that moment', async () => {
    let root = 7n;
    const { deposits, built } = setUp({ root: () => Promise.resolve(root) });
    await deposits.deposit('USDC', '5', progress);
    root = 8n;
    await deposits.deposit('USDC', '5', progress);
    expect(built.mock.calls.map(([p]) => p.root)).toEqual([7n, 8n]);
  });

  it('refuses less than the smallest unit of the token, before anything is proved', async () => {
    const { deposits, built, steps } = setUp();
    await expect(deposits.deposit('USDC', '0', progress)).rejects.toThrow(/too small/);
    expect(built).not.toHaveBeenCalled();
    expect(steps).toEqual([]);
    await expect(deposits.deposit('USDC', '1', progress)).resolves.toBeTruthy();
  });

  it('says what was sent and by whom', async () => {
    const { deposits } = setUp();
    await expect(deposits.deposit('USDC', '5', progress)).resolves.toEqual({
      ...{ txHash: HASH, sender: WALLET, relayer: null },
      ...{ proofSeconds: 1, proofs: 1 },
    });
  });

  it('is paid by the wallet connected at the press, whichever one is there when the proof is ready', async () => {
    let connected = WALLET;
    const { deposits } = setUp({
      paying: () => connected,
      prove: async (_, build) => {
        const tx = await build();
        connected = '0x3333333333333333333333333333333333333333';
        return { tx, proofSeconds: 1 };
      },
    });
    const { sender } = await deposits.deposit('USDC', '5', progress);
    expect(sender).toBe(WALLET);
  });

  it('asks for a wallet before anything else when none is connected', async () => {
    const { deposits, built, steps } = setUp({
      paying: () => {
        throw new Error('Connect a wallet.');
      },
    });
    await expect(deposits.deposit('USDC', '5', progress)).rejects.toThrow('Connect a wallet');
    expect(built).not.toHaveBeenCalled();
    expect(steps).toEqual([]);
  });

  it('sends the proof its form had made, and makes another for another amount', async () => {
    const { deposits, built } = setUp();
    deposits.proveDepositAhead('USDC', '5');
    await deposits.deposit('USDC', '5', progress);
    expect(built).toHaveBeenCalledTimes(1);
    deposits.proveDepositAhead('USDC', '5');
    await deposits.deposit('USDC', '6', progress);
    expect(built.mock.calls.map(([p]) => p.amount)).toEqual([5n, 5n, 6n]);
  });

  it('proves again when the one made ahead failed', async () => {
    const { deposits, built, steps } = setUp();
    built.mockRejectedValueOnce(new Error('stopped'));
    deposits.proveDepositAhead('USDC', '5');
    await deposits.deposit('USDC', '5', progress);
    expect(built).toHaveBeenCalledTimes(2);
    expect(steps).toEqual(['sent']);
  });

  it('has the wallet show it signs alike before any money goes to the keys', async () => {
    const { deposits, steps } = setUp({ keysChecked: () => false });
    await deposits.deposit('USDC', '5', progress);
    expect(steps).toEqual(['signed again', 'sent']);

    const other = setUp({
      keysChecked: () => false,
      confirmKeys: () => Promise.reject(new Error('signs differently')),
    });
    await expect(other.deposits.deposit('USDC', '5', progress)).rejects.toThrow('differently');
    expect(other.steps).toEqual([]);
    expect(other.built).not.toHaveBeenCalled();
  });

  it('refuses what the reserve cannot take before it proves', async () => {
    const { deposits, built } = setUp({ limit: () => Promise.resolve('At most 3 USDC now.') });
    await expect(deposits.deposit('USDC', '5', progress)).rejects.toThrow('At most 3 USDC');
    expect(built).not.toHaveBeenCalled();
  });
});
