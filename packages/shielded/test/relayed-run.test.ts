import { createServer } from 'node:http';
import type { Server } from 'node:http';

import {
  decodeFunctionData,
  encodeErrorResult,
  encodeFunctionData,
  getAddress,
  multicall3Abi,
  zeroAddress,
  zeroHash,
  BaseError,
} from 'viem';
import type { Address, Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { moorAccountsAbi, moorPoolAbi } from '@moor/contracts';

import { NATIVE_FEE_KEY, RelayClient, poolReader, relayRequest } from '../src/index';
import type { PreparedTransaction, RelayerListing } from '../src/index';

const CHAIN = 31337;
const POOL = getAddress('0x00000000000000000000000000000000000000aa');
const ACCOUNTS = getAddress('0x00000000000000000000000000000000000000ac');
const HASH = `0x${'ab'.repeat(32)}`;
const NULLIFIERS = [1n, 2n, 3n] as const;

/** A proved withdrawal or deposit, with the order of a one-time account beside it. The proof is filler. */
function withRun(
  kind: 'withdraw' | 'deposit',
  fee: bigint,
  feeTo: Address,
  nullifiers: readonly [bigint, bigint, bigint] = [...NULLIFIERS],
): PreparedTransaction {
  const hashes = [1, 2, 3, 4, 5].map((n) => `0x0${n}`.padEnd(66, '0')) as [Hex, Hex, Hex, Hex, Hex];
  const ext = {
    ...{ recipient: zeroAddress, relayer: zeroAddress, extAmount: kind === 'deposit' ? 5n : -5n },
    ...{ relayerFee: 0n, refund: 0n, moorFee: 0n, deadline: 2_000_000_000n, token: zeroAddress },
    ...{ ciphertextHashes: hashes, swapDataHash: zeroHash },
  };
  const transaction = {
    proof: `0x${'11'.repeat(512)}` as const,
    ...{ root: 7n, nullifiers, assocRoot: 0n },
    commitments: [4n, 5n, 6n, 7n, 8n] as const,
  };
  return {
    ...{ kind, to: POOL, value: kind === 'deposit' ? 5n : 0n },
    data: encodeFunctionData({
      abi: moorPoolAbi,
      functionName: 'transact',
      args: [transaction, ext, ['0xaa', '0xbb', '0xcc', '0xdd', '0xee']],
    }),
    extData: {
      ...{ ...ext, recipient: 0n, relayer: 0n, token: 0n, swapDataHash: 0n },
      ciphertextHashes: [1n, 2n, 3n, 4n, 5n],
    },
    ...{ nullifiers, commitments: [4n, 5n, 6n, 7n, 8n], spends: [], assocRoot: 0n },
    fees: { moorFee: 0n, relayerFee: fee, refund: 0n },
    run: { contract: ACCOUNTS, data: `0x${fee.toString(16).padStart(8, '0')}`, feeTo },
  };
}

describe('the request', () => {
  it('carries an order beside the withdrawal that pays its account', () => {
    const body = relayRequest(CHAIN, withRun('withdraw', 9n, POOL)) as Record<string, unknown>;
    expect(body.run).toEqual({ contract: ACCOUNTS, data: '0x00000009' });
    expect(body.pool).toBe(POOL);
    // The order pays the relayer, so the withdrawal itself does not.
    expect(body.extData).toMatchObject({ relayerFee: '0' });
  });

  it('carries nothing but the order where that makes the deposit itself', () => {
    expect(relayRequest(CHAIN, withRun('deposit', 9n, POOL))).toEqual({
      chainId: CHAIN,
      run: { contract: ACCOUNTS, data: '0x00000009' },
    });
  });
});

describe('the dry run', () => {
  const listing = { address: POOL, url: '', feeByChain: {} };
  const calls: { account?: Address; to: Address; data: Hex }[] = [];
  const reader = (answer = () => Promise.resolve({})) =>
    poolReader(
      {
        call: (request: { account?: Address; to: Address; data: Hex }) => {
          calls.push(request);
          return answer();
        },
      } as never,
      POOL,
    );
  beforeEach(() => calls.splice(0));

  it('runs the withdrawal and the order as the one transaction they are', async () => {
    const tx = withRun('withdraw', 9n, POOL);
    await reader().simulate!(tx, listing);
    const { args } = decodeFunctionData({ abi: multicall3Abi, data: calls[0]!.data });
    expect(args[0]).toEqual([
      { target: POOL, allowFailure: false, callData: tx.data },
      { target: ACCOUNTS, allowFailure: false, callData: '0x00000009' },
    ]);
  });

  it('runs the order alone where that makes the deposit', async () => {
    await reader().simulate!(withRun('deposit', 9n, POOL), listing);
    expect(calls).toEqual([{ account: POOL, to: ACCOUNTS, data: '0x00000009' }]);
  });

  it('names what an account would refuse', async () => {
    const data = encodeErrorResult({ abi: moorAccountsAbi, errorName: 'Expired', args: [1n] });
    const refusal = () =>
      Promise.reject(new BaseError('reverted', { cause: Object.assign(new Error('x'), { data }) }));
    await expect(
      reader(refusal).simulate!(withRun('deposit', 9n, POOL), listing),
    ).rejects.toMatchObject({ code: 'simulation_failed', reason: 'Expired' });
  });
});

describe('the client', () => {
  const servers: Server[] = [];
  const spent = new Set<bigint>();
  afterEach(() => {
    for (const server of servers.splice(0)) server.close();
    spent.clear();
  });

  type Answer = { status: number; body: unknown };
  const taken = (): Answer => {
    for (const n of NULLIFIERS) spent.add(n);
    return { status: 200, body: { id: 'job', txHash: HASH } };
  };
  const refused = (code: string, more = {}): Answer => ({
    status: 400,
    body: { error: { code, message: 'no', ...more } },
  });
  async function relayer(index: number, fee: bigint, answers: (() => Answer)[]) {
    const runs: unknown[] = [];
    const server = createServer((req, res) => {
      let text = '';
      req.on('data', (chunk: Buffer) => (text += chunk.toString()));
      req.on('end', () => {
        let answer: Answer = { status: 200, body: { status: 'confirmed', txHash: HASH } };
        if (req.method === 'POST') {
          runs.push((JSON.parse(text) as { run: unknown }).run);
          answer = (answers.length > 1 ? answers.shift()! : answers[0]!)();
        }
        res.writeHead(answer.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(answer.body));
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    const listing: RelayerListing = {
      address: getAddress(`0x${String(index).padStart(40, '0')}`),
      url: `http://127.0.0.1:${port}`,
      feeByChain: { [String(CHAIN)]: { [NATIVE_FEE_KEY]: fee } },
    };
    return { listing, runs };
  }
  const submit = async (
    relayers: { listing: RelayerListing }[],
    kind: 'withdraw' | 'deposit',
    nullifiersOf: (time: number) => [bigint, bigint, bigint] = () => [...NULLIFIERS],
  ) => {
    const signed: { fee: bigint; feeTo: Address }[] = [];
    const client = new RelayClient({
      relayers: relayers.map(({ listing }) => listing),
      ...{ chainId: CHAIN, allowHttp: true, pollIntervalMs: 10, busyPausesMs: [] },
      pool: { isSpent: (all) => Promise.resolve(all.every((n) => spent.has(n))) },
      randomBelow: () => 0n,
      confirmFeeIncrease: () => Promise.resolve(true),
    });
    const order = relayers.map(({ listing }) => ({
      relayer: listing,
      fee: listing.feeByChain[String(CHAIN)]![NATIVE_FEE_KEY]!,
    }));
    const result = client.submit(
      {
        prepare: ({ relayerFee }, { address }) => {
          signed.push({ fee: relayerFee, feeTo: address });
          return Promise.resolve(
            withRun(kind, relayerFee, address, nullifiersOf(signed.length - 1)),
          );
        },
      },
      order,
    );
    return { signed, result: await result };
  };

  it('has the order signed again for another relayer, also at the same fee', async () => {
    const first = await relayer(1, 10n, [() => refused('unavailable')]);
    const second = await relayer(2, 10n, [taken]);
    const { signed, result } = await submit([first, second], 'withdraw');
    expect(signed).toEqual([
      { fee: 10n, feeTo: first.listing.address },
      { fee: 10n, feeTo: second.listing.address },
    ]);
    expect(result.relayer).toBe(second.listing);
  });

  it('signs it again at the fee a relayer names for this very order', async () => {
    const one = await relayer(1, 10n, [() => refused('fee_too_low', { requiredFee: '14' }), taken]);
    const { signed } = await submit([one], 'withdraw');
    expect(signed.map(({ fee }) => fee)).toEqual([10n, 14n]);
    expect(one.runs).toHaveLength(2);
  });

  it('takes a deposit an account makes, proved anew where another fee leaves another amount', async () => {
    const one = await relayer(1, 10n, [() => refused('fee_too_low', { requiredFee: '14' }), taken]);
    // Nothing is spent by a deposit, so the second proof shares no note with the first.
    const { signed, result } = await submit([one], 'deposit', (time) =>
      time === 0 ? [7n, 8n, 9n] : [...NULLIFIERS],
    );
    expect(signed).toHaveLength(2);
    expect(result.txHash).toBe(HASH);
  });

  it('still takes no deposit without an order', async () => {
    const one = await relayer(1, 10n, [taken]);
    const client = new RelayClient({
      ...{ relayers: [one.listing], chainId: CHAIN, allowHttp: true },
      pool: { isSpent: () => Promise.resolve(false) },
    });
    const { run: _, ...bare } = withRun('deposit', 10n, one.listing.address);
    await expect(client.submit({ prepare: () => Promise.resolve(bare) })).rejects.toThrow(
      /own wallet/,
    );
    expect(one.runs).toEqual([]);
  });
});
