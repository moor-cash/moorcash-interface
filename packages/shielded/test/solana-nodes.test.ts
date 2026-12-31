import { base58, base64 } from '@scure/base';
import { describe, expect, it, vi } from 'vitest';

import {
  SolanaNodeError,
  SolanaRpcError,
  TransactionExpiredError,
  legacyMessage,
  sendAndConfirm,
  signedTransaction,
  solanaRpc,
} from '../src/solana/index';
import { RELAYER } from './fake-solana';

type Answer = (method: string, params: unknown[]) => unknown;

const refused = (code: number, message: string, data?: unknown) => ({
  error: { code, message, data },
});
const lost = () => {
  throw new TypeError('fetch failed');
};
const silent = () => new Promise(() => undefined);

/** Nodes by name, each with its own way to answer; `asked` tells who was asked what. */
function network(
  nodes: Record<string, Answer>,
  options: { patienceMs?: number; spareMs?: number } = {},
) {
  const asked: string[] = [];
  const fetch = (async (url: string, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: unknown[] };
    asked.push(`${url} ${method}`);
    const answer = await nodes[url]!(method, params);
    const body =
      answer !== null && typeof answer === 'object' && 'error' in answer
        ? answer
        : { result: answer };
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }));
  }) as unknown as typeof globalThis.fetch;
  return { rpc: solanaRpc(Object.keys(nodes), { fetch, ...options }), asked };
}

const transaction = signedTransaction(
  legacyMessage({
    payer: RELAYER,
    blockhash: new Uint8Array(32).fill(1),
    instructions: [],
    limits: { units: 1_000, priorityFee: 0n, loadedBytes: 1_000 },
  }),
  [new Uint8Array(64).fill(7)],
);
const signature = base58.encode(new Uint8Array(64).fill(7));

describe('several nodes', () => {
  it('asks the next one when the first has had enough of us', async () => {
    const { rpc, asked } = network({
      one: () => refused(429, 'Connection rate limits exceeded'),
      two: () => 7,
    });
    expect(await rpc.slot()).toBe(7n);
    expect(asked).toEqual(['one getSlot', 'two getSlot']);
  });

  it.each([
    ['a page of its own', () => refused(-16401, 'available for paid plans only')],
    ['no answer', lost],
    ['a node that is behind', () => refused(-32005, 'Node is behind by 42 slots')],
  ])('takes %s for a refusal of the node', async (_, one) => {
    const { rpc } = network({ one, two: () => 7 });
    expect(await rpc.slot()).toBe(7n);
  });

  it('does not wait long for a silent one', async () => {
    const { rpc } = network({ one: silent, two: () => 7 }, { patienceMs: 20 });
    expect(await rpc.slot()).toBe(7n);
  });

  it('stays with the one that answered for a while, then goes back', async () => {
    vi.useFakeTimers();
    try {
      let busy = true;
      const { rpc, asked } = network(
        { one: () => (busy ? refused(429, 'too many') : 1), two: () => 2 },
        { spareMs: 10_000 },
      );
      expect(rpc.onSpare()).toBe(false);
      expect(await rpc.slot()).toBe(2n);
      expect(rpc.onSpare()).toBe(true);
      busy = false;
      expect(await rpc.slot()).toBe(2n);
      vi.setSystemTime(Date.now() + 10_001);
      expect(await rpc.slot()).toBe(1n);
      expect(rpc.onSpare()).toBe(false);
      expect(asked).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes what the network itself says from the first', async () => {
    const no = refused(-32002, 'simulation failed', {
      err: { InstructionError: [0, { Custom: 9 }] },
    });
    const { rpc, asked } = network({ one: () => no, two: () => signature });
    await expect(rpc.send(transaction)).rejects.toBeInstanceOf(SolanaRpcError);
    expect(asked).toHaveLength(1);
  });

  it.each([
    ['a limit of its own', -32602, 'A maximum of 10 accounts is allowed'],
    ['a call it does not offer', -32601, 'method not supported on the public endpoint'],
  ])('asks the next one when a node turns a question down for %s', async (_, code, message) => {
    const { rpc } = network({
      one: () => refused(code, message),
      two: () => ({ value: [null] }),
    });
    expect(await rpc.accounts([RELAYER])).toEqual([null]);
  });

  it('asks for no more accounts at once than the strictest node allows', async () => {
    const asked: number[] = [];
    const { rpc } = network({
      one: (_, [addresses]) => {
        asked.push((addresses as string[]).length);
        return { value: (addresses as string[]).map(() => null) };
      },
    });
    expect(await rpc.accounts(Array.from({ length: 25 }, () => RELAYER))).toHaveLength(25);
    expect(asked).toEqual([10, 10, 5]);
  });

  it('takes a transaction no node could read for an answer', async () => {
    const { rpc, asked } = network({
      one: () => refused(-32602, 'base64 encoded transaction too large'),
      two: () => signature,
    });
    await expect(rpc.send(transaction)).rejects.toBeInstanceOf(SolanaRpcError);
    expect(asked).toHaveLength(1);
  });

  it('says that no node answers once all of them refused', async () => {
    const { rpc } = network({ one: lost, two: () => refused(403, 'forbidden') });
    await expect(rpc.slot()).rejects.toBeInstanceOf(SolanaNodeError);
  });
});

describe('sending through several nodes', () => {
  const done = refused(-32002, 'already', { err: 'AlreadyProcessed' });
  const unknown = refused(-32002, 'Blockhash not found', { err: 'BlockhashNotFound' });

  it('counts a transaction as sent that an earlier, silent node had passed on', async () => {
    const { rpc } = network({ one: lost, two: () => done });
    expect(await rpc.send(transaction)).toBe(signature);
  });

  it('tries the next node when one is too far behind to know the block', async () => {
    const { rpc } = network({ one: () => unknown, two: () => signature });
    expect(await rpc.send(transaction)).toBe(signature);
  });

  it('says so when none knows the block, unless one may have passed it on', async () => {
    const both = network({ one: () => unknown, two: () => unknown });
    await expect(both.rpc.send(transaction)).rejects.toMatchObject({
      data: { err: 'BlockhashNotFound' },
    });
    const maybe = network({ one: lost, two: () => unknown });
    await expect(maybe.rpc.send(transaction)).rejects.toBeInstanceOf(SolanaNodeError);
  });

  /** A node that loses the answer to `sendTransaction` and knows more or less about it afterwards. */
  const losing =
    (status: unknown, height: number): Answer =>
    (method) =>
      method === 'sendTransaction'
        ? lost()
        : method === 'getBlockHeight'
          ? height
          : { value: [status] };

  it('finds a transaction whose answer was lost on the way', async () => {
    const { rpc } = network({
      one: losing({ slot: 5, err: null, confirmationStatus: 'confirmed' }, 1),
    });
    await expect(sendAndConfirm(rpc, transaction, 10n, { everyMs: 1 })).resolves.toEqual({
      signature,
      slot: 5,
    });
  });

  it('calls it gone only when its blocks are over', async () => {
    const { rpc } = network({ one: losing(null, 43) });
    await expect(sendAndConfirm(rpc, transaction, 10n, { everyMs: 1 })).rejects.toBeInstanceOf(
      TransactionExpiredError,
    );
  });

  it('asks a node only as much as it has to while the transaction is on its way', async () => {
    let looks = 0;
    const { rpc, asked } = network({
      one: (method) => {
        if (method === 'getBlockHeight') return 1;
        if (method === 'sendTransaction') return signature;
        return {
          value: [++looks === 10 ? { slot: 5, err: null, confirmationStatus: 'confirmed' } : null],
        };
      },
    });
    await sendAndConfirm(rpc, transaction, 10n, { everyMs: 1 });
    expect(asked.filter((a) => a.endsWith('getSignatureStatuses'))).toHaveLength(10);
    expect(asked.filter((a) => a.endsWith('getBlockHeight'))).toHaveLength(2);
  });

  it('leaves a node alone for longer each time it refuses', async () => {
    vi.useFakeTimers();
    try {
      let looks = 0;
      const { rpc } = network({
        one: (method) => {
          if (method === 'sendTransaction') return signature;
          if (method === 'getSignatureStatuses') looks++;
          return refused(429, 'Connection rate limits exceeded');
        },
      });
      const stop = new AbortController();
      const ended = sendAndConfirm(rpc, transaction, 10n, { signal: stop.signal }).catch(() => 0);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(looks).toBeLessThan(8);
      expect(looks).toBeGreaterThan(3);
      stop.abort();
      await vi.advanceTimersByTimeAsync(10_000);
      await ended;
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends the same bytes to each', async () => {
    const seen: unknown[] = [];
    const take: Answer = (_, [bytes]) => (seen.push(bytes), signature);
    const { rpc } = network({ one: (m, p) => (take(m, p), refused(429, 'busy')), two: take });
    await rpc.send(transaction);
    expect(seen).toEqual([base64.encode(transaction), base64.encode(transaction)]);
  });
});
