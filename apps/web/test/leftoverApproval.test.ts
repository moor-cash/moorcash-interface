import type { PreparedTransaction } from '@moor/shielded';
import {
  createPublicClient,
  createWalletClient,
  custom,
  decodeFunctionData,
  defineChain,
  erc20Abi,
  pad,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { beforeEach, describe, expect, it } from 'vitest';

import { NoAnswerError, unanswered } from '../src/lib/keepAsking';
import type { Eip1193 } from '../src/lib/onchain';
import { walletTransport } from '../src/lib/walletSender';
import { RejectedError } from '../src/private/refusals';
import { selfSender } from '../src/private/selfSend';

/**
 * A deposit given up between its two confirmations leaves an approval behind. Tether on Ethereum turns down a new one
 * until that is used or cleared.
 */

const ME: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const POOL: Address = '0x00000000B80ef2C89c470a743E8A7E9e1216DAbe';
const RESERVE: Address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const TETHER: Address = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
const DEPOSIT = '0xdeadbeef';
const AMOUNT = 5_000_000n;

const network = defineChain({
  id: 1,
  name: 'Ethereum',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['http://127.0.0.1:1'] } },
});
const tx = {
  kind: 'deposit',
  to: POOL,
  data: DEPOSIT,
  value: 0n,
  approval: { token: TETHER, amount: AMOUNT },
  extData: { extAmount: AMOUNT },
  nullifiers: [1n, 2n, 3n],
} as unknown as PreparedTransaction;

/** What the reserve may still take. */
let allowance: bigint;
/** Whether the token turns down a new approval while an old one is left. */
let strict: boolean;
/** The network does not answer the first this many questions about the approval. */
let silent: number;
/** What the network cannot tell: the old approval, or how a new one would go. */
let broken: 'allowance' | 'node' | null;
let says: (data: Hex) => 'yes' | 'no';
let done: string[];
let said: string[];

const reverted = () =>
  Promise.reject(Object.assign(new Error('execution reverted'), { code: 3, data: '0x' }));
const approvalIn = (data: Hex) => {
  const call = decodeFunctionData({ abi: erc20Abi, data });
  return call.functionName === 'approve' ? call.args[1] : null;
};
const allowed = (amount: bigint) => !strict || amount === 0n || allowance === 0n;

const receipt = (hash: Hex) => ({
  ...{ transactionHash: hash, transactionIndex: '0x0', blockHash: hash, blockNumber: '0x10' },
  ...{ from: ME, to: POOL, cumulativeGasUsed: '0x1', gasUsed: '0x1', effectiveGasPrice: '0x1' },
  ...{ contractAddress: null, logs: [], logsBloom: '0x', status: '0x1', type: '0x2' },
});
const node = ({ method, params }: { method: string; params?: unknown }): Promise<unknown> => {
  switch (method) {
    case 'eth_call': {
      const [{ from, to, data }] = params as [{ from?: Address; to: Address; data: Hex }];
      if (data === DEPOSIT) return allowance >= AMOUNT ? Promise.resolve('0x') : reverted();
      if (to.toLowerCase() !== TETHER.toLowerCase()) return Promise.resolve(pad(RESERVE));
      const asks = decodeFunctionData({ abi: erc20Abi, data });
      if (asks.functionName === 'allowance') {
        expect(asks.args).toEqual([ME, RESERVE]);
        return broken === 'allowance' ? reverted() : Promise.resolve(pad(toHex(allowance)));
      }
      // Tried from anyone else's account it would go through, whatever the person's own old approval.
      expect(from?.toLowerCase()).toBe(ME.toLowerCase());
      if (silent-- > 0) return Promise.reject(new Error('fetch failed'));
      if (broken === 'node')
        return Promise.reject(Object.assign(new Error('header not found'), { code: -32000 }));
      return allowed(approvalIn(data)!) ? Promise.resolve('0x') : reverted();
    }
    case 'eth_getTransactionReceipt':
      return Promise.resolve(receipt((params as [Hex])[0]));
    case 'eth_blockNumber':
      return Promise.resolve('0x10');
    case 'eth_getBalance':
      return Promise.resolve(toHex(10n ** 18n));
    case 'eth_gasPrice':
      return Promise.resolve('0x1');
    case 'eth_estimateGas':
      return Promise.resolve('0x186a0');
    default:
      return Promise.reject(Object.assign(new Error(method), { code: -32601 }));
  }
};

const wallet: Eip1193 = {
  request: ({ method, params }) => {
    if (method === 'eth_accounts') return Promise.resolve([ME]);
    if (method === 'eth_chainId') return Promise.resolve('0x1');
    if (method !== 'eth_sendTransaction') return Promise.reject(new Error(method));
    const [{ to, data }] = params as [{ to: Address; data: Hex }];
    if (says(data) === 'no')
      return Promise.reject(Object.assign(new Error('User rejected'), { code: 4001 }));
    if (data === DEPOSIT) {
      if (allowance < AMOUNT) return reverted();
      allowance -= AMOUNT;
      done.push('deposit');
    } else {
      expect(to.toLowerCase()).toBe(TETHER.toLowerCase());
      const { args } = decodeFunctionData({ abi: erc20Abi, data });
      expect(args[0]).toBe(RESERVE);
      const amount = approvalIn(data)!;
      if (!allowed(amount)) return reverted();
      allowance = amount;
      done.push(`approve ${amount}`);
    }
    return Promise.resolve(pad(toHex(done.length)));
  },
};

const submit = () => {
  const client = createPublicClient({
    chain: network,
    transport: custom({ request: node }, { retryCount: 0 }),
    pollingInterval: 1,
  });
  // Asked again while a node is silent, up to the moment the balance is closed.
  const asked = async (request: Parameters<typeof node>[0]) => {
    for (let tries = 0; tries < 5; tries++)
      try {
        return await node(request);
      } catch (e) {
        if ((e as Error).message !== 'fetch failed') throw e;
      }
    throw new NoAnswerError('closed');
  };
  const patient = createPublicClient({
    chain: network,
    transport: custom({ request: asked }, { retryCount: 0 }),
  });
  const paying = {
    ...{ provider: wallet, account: ME, ready: () => Promise.resolve() },
    wallet: createWalletClient({
      ...{ account: ME, chain: network, transport: walletTransport(wallet) },
    }),
  };
  return selfSender({
    chain: { id: 'ethereum', name: 'Ethereum', native: 'ETH' },
    ...{ client, patient },
    nameOf: () => 'USDT',
    wanted: () => true,
    onRefused: () => Promise.resolve(),
  }).submit(tx, paying, (step) => void said.push(step));
};

beforeEach(() => {
  [allowance, strict, silent, says] = [0n, true, 0, () => 'yes'];
  [done, said, broken] = [[], [], null];
});

describe('a token that turns down a new approval while an old one is left', () => {
  it('can be deposited after an earlier deposit was given up', async () => {
    says = (data) => (data === DEPOSIT ? 'no' : 'yes');
    await expect(submit()).rejects.toBeInstanceOf(RejectedError);
    expect(allowance).toBe(AMOUNT);
    says = () => 'yes';
    await submit();
    expect(done).toEqual([`approve ${AMOUNT}`, 'deposit']);
    expect(allowance).toBe(0n);
  });

  it('has an old approval that is too small cleared first, and says what the wallet will ask', async () => {
    allowance = AMOUNT - 1n;
    await submit();
    expect(done).toEqual(['approve 0', `approve ${AMOUNT}`, 'deposit']);
    expect(said).toEqual([
      'Clear the old USDT approval in your wallet',
      'Waiting for the approval',
      'Approve USDT in your wallet',
      'Waiting for the approval',
      'Confirm in your wallet',
      'Waiting for the network',
    ]);
  });

  it('stays as it was when the person does not want the old one cleared', async () => {
    allowance = AMOUNT - 1n;
    says = () => 'no';
    await expect(submit()).rejects.toBeInstanceOf(RejectedError);
    expect(done).toEqual([]);
    expect(allowance).toBe(AMOUNT - 1n);
  });

  it('is asked for the exact amount when nothing is left', async () => {
    await submit();
    expect(done).toEqual([`approve ${AMOUNT}`, 'deposit']);
  });

  it('is not taken to refuse because the network was slow to answer', async () => {
    [allowance, strict, silent] = [AMOUNT - 1n, false, 2];
    await submit();
    expect(done).toEqual([`approve ${AMOUNT}`, 'deposit']);
  });
});

describe('any other token', () => {
  it('is not asked to clear anything because a node had trouble', async () => {
    for (const trouble of ['allowance', 'node'] as const) {
      [allowance, strict, broken, done] = [AMOUNT - 1n, false, trouble, []];
      await submit();
      expect(done).toEqual([`approve ${AMOUNT}`, 'deposit']);
    }
  });

  it('is not put to the wallet when no node answers before the balance is closed', async () => {
    [allowance, strict, silent] = [AMOUNT - 1n, false, Infinity];
    await expect(submit()).rejects.toSatisfy(unanswered);
    expect(done).toEqual([]);
  });

  it('has its old approval replaced by the exact amount, as before', async () => {
    [allowance, strict] = [2n * AMOUNT, false];
    await submit();
    expect(done).toEqual([`approve ${AMOUNT}`, 'deposit']);
    expect(allowance).toBe(0n);
  });
});
