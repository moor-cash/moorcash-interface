import { moorPoolAbi } from '@moor/contracts';
import type { PreparedTransaction } from '@moor/shielded';
import {
  createPublicClient,
  createWalletClient,
  custom,
  decodeFunctionData,
  defineChain,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  erc20Abi,
  pad,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Eip1193 } from '../src/lib/onchain';
import { walletTransport } from '../src/lib/walletSender';
import { RejectedError, UnconfirmedError } from '../src/private/refusals';
import { selfSender } from '../src/private/selfSend';

/** A token deposit asks the wallet once where the wallet can send several calls as one, and twice anywhere else. */

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const POOL = '0x00000000333a85a114daE0eC29c4A626caEcd1bd';
const RESERVE = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const TOKEN = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';
const DEPOSIT = '0xdeadbeef';
const BATCH: Hex = `0x${'ba'.repeat(32)}`;
const NULLIFIER = 77n;

const network = defineChain({
  id: 4663,
  name: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['http://127.0.0.1:1'] } },
});
const tx = {
  kind: 'deposit',
  to: POOL,
  data: DEPOSIT,
  value: 0n,
  approval: { token: TOKEN, amount: 5_000_000n },
  extData: { extAmount: 5_000_000n },
  nullifiers: [NULLIFIER, 78n, 79n],
} as unknown as PreparedTransaction;

const refuse = (code: number, message = 'no') =>
  Promise.reject(Object.assign(new Error(message), { code }));

let landedIn: Hex | null;
let status: '0x1' | '0x0';
/** What the node says of the two calls tried one after the other; null when it cannot try them. */
let trial: { status: '0x1' | '0x0'; data?: Hex }[] | null;
let balance: bigint;
/** What the reserve may still take from an approval that was never used. */
let allowance: bigint;
/** Tether on Ethereum refuses a new approval while an old one is left. */
let refusesSecondApproval: boolean;
/** What the wallet says it can do, by network. */
let abilities: (() => Promise<unknown>) | undefined;
let sendCalls: (request: { calls: { to: Address; data: Hex }[] }) => Promise<unknown>;
let callsStatus: () => Promise<unknown>;
let asked: { method: string; params: unknown }[];
const said: string[] = [];

const receipt = (hash: Hex) => ({
  ...{ transactionHash: hash, transactionIndex: '0x0', blockHash: hash, blockNumber: '0x10' },
  ...{ from: ME, to: ME, cumulativeGasUsed: '0x1', gasUsed: '0x1', effectiveGasPrice: '0x1' },
  ...{ contractAddress: null, logs: [], logsBloom: '0x', status, type: '0x2' },
});
const node = ({ method, params }: { method: string; params?: unknown }): Promise<unknown> => {
  switch (method) {
    case 'eth_call': {
      const [call] = params as [{ to: Address; data: Hex }];
      if (call.data === DEPOSIT) return Promise.resolve('0x');
      if (call.to.toLowerCase() !== TOKEN.toLowerCase()) return Promise.resolve(pad(RESERVE));
      if (decodeFunctionData({ abi: erc20Abi, data: call.data }).functionName === 'allowance')
        return Promise.resolve(pad(toHex(allowance)));
      return refusesSecondApproval && allowance > 0n
        ? refuse(3, 'execution reverted')
        : Promise.resolve(pad('0x1'));
    }
    case 'eth_simulateV1':
      return trial === null
        ? refuse(-32601, 'the method eth_simulateV1 does not exist')
        : Promise.resolve([
            {
              number: '0x10',
              calls: trial.map((c) => ({
                ...{ status: c.status, gasUsed: '0x186a0', logs: [], returnData: '0x' },
                ...(c.data && { error: { code: 3, message: 'execution reverted', data: c.data } }),
              })),
            },
          ]);
    case 'eth_getLogs': {
      const [filter] = params as [{ topics: Hex[]; address: Address }];
      expect(filter.address).toBe(POOL);
      const topics = encodeEventTopics({
        ...{ abi: moorPoolAbi, eventName: 'NullifierSpent', args: { nullifier: NULLIFIER } },
      });
      expect(filter.topics).toEqual(topics);
      return Promise.resolve(
        landedIn
          ? [
              {
                ...{ address: POOL, topics, data: '0x', blockNumber: '0x10', logIndex: '0x0' },
                ...{ transactionHash: landedIn, transactionIndex: '0x0', blockHash: landedIn },
                removed: false,
              },
            ]
          : [],
      );
    }
    case 'eth_getTransactionReceipt':
      return Promise.resolve(receipt((params as [Hex])[0]));
    case 'eth_blockNumber':
      return Promise.resolve('0x10');
    case 'eth_getBalance':
      return Promise.resolve(toHex(balance));
    case 'eth_gasPrice':
      return Promise.resolve('0x1');
    case 'eth_estimateGas':
      return Promise.resolve('0x186a0');
    default:
      return refuse(-32601, method);
  }
};
const walletNow = (): Eip1193 => ({
  request: ({ method, params }) => {
    asked.push({ method, params });
    switch (method) {
      case 'eth_chainId':
        return Promise.resolve('0x1237');
      case 'eth_accounts':
        return Promise.resolve([ME]);
      case 'wallet_getCapabilities':
        return abilities?.() ?? refuse(-32601);
      case 'wallet_sendCalls':
        return sendCalls((params as [{ calls: { to: Address; data: Hex }[] }])[0]);
      case 'wallet_getCallsStatus':
        return callsStatus();
      case 'eth_sendTransaction':
        return Promise.resolve(`0x${'01'.repeat(32)}`);
      default:
        return refuse(4200, method);
    }
  },
});
let provider: Eip1193;
const windows = () =>
  asked.map((a) => a.method).filter((m) => m === 'wallet_sendCalls' || m === 'eth_sendTransaction');

const submit = () => {
  const client = createPublicClient({
    ...{ chain: network, pollingInterval: 10 },
    transport: custom({ request: node }, { retryCount: 0 }),
  });
  const sender = selfSender({
    chain: { id: 'robinhood', name: 'Robinhood Chain', native: 'ETH' },
    ...{ client, patient: client, nameOf: () => 'USDG', wanted: () => true },
    onRefused: () => Promise.resolve(),
  });
  const wallet = createWalletClient({
    ...{ account: ME, chain: network, transport: walletTransport(provider) },
  });
  return sender.submit(
    tx,
    { provider, account: ME, wallet, ready: () => Promise.resolve() } as never,
    (line) => said.push(line),
  );
};

beforeEach(() => {
  localStorage.clear();
  provider = walletNow();
  asked = [];
  said.length = 0;
  landedIn = null;
  status = '0x1';
  trial = [{ status: '0x1' }, { status: '0x1' }];
  balance = 10n ** 18n;
  allowance = 0n;
  refusesSecondApproval = false;
  abilities = () => Promise.resolve({ '0x1237': { atomic: { status: 'supported' } } });
  sendCalls = () => {
    landedIn = BATCH;
    return Promise.resolve({ id: '0xb1' });
  };
  callsStatus = () => Promise.resolve({ version: '2.0.0', id: '0xb1', status: 100, atomic: true });
});
afterEach(() => vi.useRealTimers());

describe('a token deposit from a wallet that sends calls together', () => {
  it('is confirmed once: the exact approval and the deposit, all or nothing', async () => {
    expect(await submit()).toEqual({ txHash: BATCH, sender: ME });
    expect(windows()).toEqual(['wallet_sendCalls']);
    const [request] = asked.find((a) => a.method === 'wallet_sendCalls')!.params as [
      { atomicRequired: boolean; chainId: Hex; from: Address; calls: { to: Address; data: Hex }[] },
    ];
    expect(request).toMatchObject({ atomicRequired: true, chainId: '0x1237', from: ME });
    const [approval, deposit] = request.calls;
    expect(approval!.to).toBe(TOKEN);
    expect(decodeFunctionData({ abi: erc20Abi, data: approval!.data })).toEqual({
      ...{ functionName: 'approve', args: [RESERVE, 5_000_000n] },
    });
    expect(deposit).toMatchObject({ to: POOL, data: DEPOSIT });
    expect(said).toEqual(['Confirm in your wallet', 'Waiting for the network']);
  });

  it('is found on the network even when the wallet never says what became of it', async () => {
    callsStatus = () => refuse(-32601);
    expect(await submit()).toEqual({ txHash: BATCH, sender: ME });
  });

  it('is known from the wallet’s own word when the node lists no events', async () => {
    sendCalls = () => Promise.resolve({ id: '0xb1' });
    callsStatus = () =>
      Promise.resolve({
        ...{ version: '2.0.0', id: '0xb1', status: 200, atomic: true },
        receipts: [{ transactionHash: BATCH, status: '0x1' }],
      });
    expect(await submit()).toEqual({ txHash: BATCH, sender: ME });
  });

  it('is asked of a wallet whose account can be made ready for it', async () => {
    abilities = () => Promise.resolve({ '0x1237': { atomic: { status: 'ready' } } });
    await submit();
    expect(windows()).toEqual(['wallet_sendCalls']);
  });

  it('counts an ability the wallet has on every network', async () => {
    abilities = () => Promise.resolve({ '0x0': { atomic: { status: 'supported' } } });
    await submit();
    expect(windows()).toEqual(['wallet_sendCalls']);
  });
});

describe('a token deposit is confirmed twice, as before,', () => {
  const twice = ['eth_sendTransaction', 'eth_sendTransaction'];

  it.each<[string, () => void]>([
    ['with a wallet that does not know the question', () => (abilities = undefined)],
    [
      'with a wallet that cannot do it on this network',
      () =>
        (abilities = () =>
          Promise.resolve({
            '0x1': { atomic: { status: 'supported' } },
            '0x1237': { atomic: { status: 'unsupported' } },
          })),
    ],
    ['with a wallet that answers nonsense', () => (abilities = () => Promise.resolve(null))],
    ['when the node cannot try it first', () => (trial = null)],
    ['when the wallet refuses the request itself', () => (sendCalls = () => refuse(5760))],
  ])('%s', async (_what, set) => {
    set();
    await submit();
    expect(windows().filter((m) => m === 'eth_sendTransaction')).toEqual(twice);
  });

  it('after the person kept their account as it is, and the wallet is not asked again', async () => {
    abilities = () => Promise.resolve({ '0x1237': { atomic: { status: 'ready' } } });
    sendCalls = () => refuse(5750, 'User rejected account upgrade');
    await submit();
    expect(windows()).toEqual(['wallet_sendCalls', ...twice]);
    asked = [];
    await submit();
    expect(windows()).toEqual(twice);
  });

  it('with a wallet that does not answer the question, after a short wait', async () => {
    abilities = () => new Promise(() => {});
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    const done = submit();
    await vi.advanceTimersByTimeAsync(2_100);
    await done;
    expect(windows()).toEqual(twice);
  });
});

describe('a token that refuses a new approval while an old one is left', () => {
  const approvals = () => {
    const batch = asked.find((a) => a.method === 'wallet_sendCalls')?.params as
      [{ calls: { to: Address; data: Hex }[] }] | undefined;
    const sent = asked
      .filter((a) => a.method === 'eth_sendTransaction')
      .map((a) => (a.params as [{ to: Address; data: Hex }])[0]);
    return [...(batch?.[0].calls ?? []), ...sent]
      .filter((call) => call.to.toLowerCase() === TOKEN.toLowerCase())
      .map((call) => decodeFunctionData({ abi: erc20Abi, data: call.data }).args[1]);
  };
  beforeEach(() => {
    refusesSecondApproval = true;
  });

  it.each([
    ['one confirmation', () => undefined],
    ['separate ones', () => (abilities = undefined)],
  ])('has the old one cleared first when it is too small, in %s', async (_how, set) => {
    set();
    allowance = 1_000_000n;
    trial = [{ status: '0x1' }, { status: '0x1' }, { status: '0x1' }];
    await submit();
    expect(approvals()).toEqual([0n, 5_000_000n]);
  });

  it('uses the old one when it is enough', async () => {
    allowance = 5_000_000n;
    await submit();
    expect(windows()).toEqual(['eth_sendTransaction']);
    expect(approvals()).toEqual([]);
  });

  it('leaves every other token as it was', async () => {
    refusesSecondApproval = false;
    allowance = 1_000_000n;
    await submit();
    expect(approvals()).toEqual([5_000_000n]);
  });
});

describe('a deposit sent together that does not go through', () => {
  it('ends when the person says no, without asking in another way', async () => {
    sendCalls = () => refuse(4001, 'User rejected the request.');
    await expect(submit()).rejects.toBeInstanceOf(RejectedError);
    expect(windows()).toEqual(['wallet_sendCalls']);
  });

  it('is not put to the wallet when the pool would refuse it, and says why', async () => {
    const data = encodeErrorResult({
      ...{ abi: moorPoolAbi, errorName: 'NullifierAlreadySpent', args: [NULLIFIER] },
    });
    trial = [{ status: '0x1' }, { status: '0x0', data }];
    await expect(submit()).rejects.toThrow('These private funds were already spent.');
    expect(windows()).toEqual([]);
  });

  it('gives the token’s own reason', async () => {
    const reason = encodeAbiParameters([{ type: 'string' }], ['transfer amount exceeds balance']);
    trial = [{ status: '0x1' }, { status: '0x0', data: `0x08c379a0${reason.slice(2)}` }];
    await expect(submit()).rejects.toThrow('transfer amount exceeds balance');
    expect(windows()).toEqual([]);
  });

  it('is not put to a wallet without gas money', async () => {
    balance = 0n;
    await expect(submit()).rejects.toThrow('too little for network gas');
    expect(windows()).toEqual([]);
  });

  it('says so when the wallet gave it up, or it failed on the network', async () => {
    sendCalls = () => Promise.resolve({ id: '0xb1' });
    callsStatus = () => Promise.resolve({ version: '2.0.0', id: '0xb1', status: 400 });
    await expect(submit()).rejects.toThrow('Your wallet didn’t send it. Nothing was deposited.');
    callsStatus = () => Promise.resolve({ version: '2.0.0', id: '0xb1', status: 500 });
    await expect(submit()).rejects.toThrow('The transaction failed onchain.');
  });

  it('is not called failed while nobody can tell', async () => {
    sendCalls = () => Promise.resolve({ id: '0xb1' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
    const done = expect(submit()).rejects.toBeInstanceOf(UnconfirmedError);
    await vi.advanceTimersByTimeAsync(200_000);
    await done;
  });
});
