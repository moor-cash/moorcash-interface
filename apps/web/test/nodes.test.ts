import {
  createPublicClient,
  custom,
  defineChain,
  encodeAbiParameters,
  type PublicClient,
} from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NoAnswerError, unanswered, untilAnswered } from '../src/lib/keepAsking';
import { landed } from '../src/lib/landed';
import { nodes, patiently } from '../src/lib/nodes';
import { quoteLegs } from '../src/private/route';

const MAIN = 'https://main.example';
const SPARE = 'https://spare.example';
const HASH = `0x${'ab'.repeat(32)}` as const;
const chain = defineChain({
  id: 4663,
  name: 'Test',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [MAIN] } },
});

type Answer =
  | { result?: unknown; error?: { code: number; message: string }; status?: number }
  | 'down'
  | 'silent';
/** What Robinhood Chain's public node says once it has been asked too often. */
const LIMITED: Answer = {
  status: 429,
  error: { code: 429, message: 'Rate Limit Hit, limit will reset in 60 seconds' },
};

/** Stands in for the network; records which node was asked what. */
function network(answer: (url: string, method: string) => Answer) {
  const asked: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const request = input instanceof Request ? input.url : String(input);
      const url = request.replace(/\/$/, '');
      const { id, method } = JSON.parse(init?.body as string) as { id: number; method: string };
      asked.push(`${url === MAIN ? 'main' : 'spare'} ${method}`);
      const reply = answer(url, method);
      if (reply === 'down') return Promise.reject(new TypeError('Failed to fetch'));
      if (reply === 'silent') return new Promise<Response>(() => undefined);
      const { status = 200, ...body } = reply;
      return Promise.resolve(
        new Response(JSON.stringify({ jsonrpc: '2.0', id, ...body }), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }),
  );
  return asked;
}

const client = () => createPublicClient({ chain, transport: nodes([MAIN, SPARE]) });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('nodes', () => {
  it('asks only the main node while it answers', async () => {
    const asked = network(() => ({ result: '0x10' }));
    expect(await client().getBlockNumber()).toBe(16n);
    expect(asked).toEqual(['main eth_blockNumber']);
  });

  it('asks the spare one at once when the main refuses the connection', async () => {
    const asked = network((url) => (url === MAIN ? 'down' : { result: '0x10' }));
    expect(await client().getBlockNumber()).toBe(16n);
    expect(asked).toEqual(['main eth_blockNumber', 'spare eth_blockNumber']);
  });

  it('asks the spare one when the main stays silent', async () => {
    network((url) => (url === MAIN ? 'silent' : { result: '0x10' }));
    const head = client().getBlockNumber();
    await vi.advanceTimersByTimeAsync(2_600);
    expect(await head).toBe(16n);
  });

  it('asks the spare one when the main has been asked too often', async () => {
    const asked = network((url) => (url === MAIN ? LIMITED : { result: '0x10' }));
    expect(await client().getBlockNumber()).toBe(16n);
    expect(asked).toEqual(['main eth_blockNumber', 'spare eth_blockNumber']);
  });

  it('takes a revert as the answer, and never shows the call to a second node', async () => {
    const asked = network(() => ({ error: { code: 3, message: 'execution reverted' } }));
    const call = client().call({ to: `0x${'11'.repeat(20)}` });
    await expect(call).rejects.toThrow(/revert/i);
    expect(asked).toEqual(['main eth_call']);
  });
});

describe('unanswered', () => {
  it('tells a lost connection from a refusal by the chain, through what viem wraps around it', async () => {
    network(() => 'down');
    const lost = client()
      .call({ to: `0x${'11'.repeat(20)}` })
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(unanswered(await lost)).toBe(true);
    network(() => ({ error: { code: 3, message: 'execution reverted' } }));
    const refused = await client()
      .call({ to: `0x${'11'.repeat(20)}` })
      .catch((e: unknown) => e);
    expect(unanswered(refused)).toBe(false);
    expect(unanswered(new Error('Sent', { cause: new NoAnswerError('x') }))).toBe(true);
  });

  it.each<[string, Answer, boolean]>([
    ['a rate limit', LIMITED, true],
    [
      'a rate limit under another code',
      { status: 429, error: { code: -32016, message: 'over rate limit' } },
      true,
    ],
    [
      'a rate limit sent as a normal reply',
      { error: { code: -32007, message: '15/second request limit reached' } },
      true,
    ],
    ['a node turning callers away', { status: 403, error: { code: -32000, message: 'No' } }, true],
    ['a node that broke', { status: 503, error: { code: -32000, message: 'No backend' } }, true],
    [
      'a revert under a server error',
      { status: 500, error: { code: 3, message: 'execution reverted' } },
      false,
    ],
    ['a malformed call', { status: 400, error: { code: -32602, message: 'bad params' } }, false],
  ])('reads %s right', async (_, answer, silence) => {
    network(() => answer);
    const failed = client()
      .call({ to: `0x${'11'.repeat(20)}` })
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(30_000);
    const e = await failed;
    expect(e).toBeInstanceOf(Error);
    expect(unanswered(e)).toBe(silence);
  });

  it('counts gas run out under the node’s own error code as an answer', () => {
    const internal = (message: string) =>
      Object.assign(new Error(message), { name: 'InternalRpcError' });
    expect(unanswered(internal('out of gas'))).toBe(false);
    expect(unanswered(internal('execution reverted'))).toBe(false);
    expect(unanswered(internal('header not found'))).toBe(true);
  });
});

describe('patiently', () => {
  it('waits out a lost connection and reports it', async () => {
    let down = true;
    network(() => (down ? 'down' : { result: '0x10' }));
    const onMiss = vi.fn();
    const onAnswer = vi.fn();
    const patient = createPublicClient({
      chain,
      transport: patiently(nodes([MAIN, SPARE]), { wanted: () => true, onMiss, onAnswer }),
    });
    const head = patient.getBlockNumber();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onMiss).toHaveBeenCalled();
    expect(onAnswer).not.toHaveBeenCalled();
    down = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await head).toBe(16n);
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it('stops once nobody waits for it', async () => {
    let wanted = true;
    network(() => 'down');
    const patient = createPublicClient({
      chain,
      transport: patiently(nodes([MAIN]), { wanted: () => wanted, onMiss: () => undefined }),
    });
    const head = patient.getBlockNumber().catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(20_000);
    wanted = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(unanswered(await head)).toBe(true);
  });
});

describe('untilAnswered', () => {
  it('throws a refusal on without asking twice', async () => {
    const ask = vi.fn(() => Promise.reject(new Error('No pool')));
    await expect(untilAnswered(ask, { wanted: () => true })).rejects.toThrow('No pool');
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe('landed', () => {
  const receipt = { status: 'success', blockNumber: 5n };
  const lost = Object.assign(new Error('gone'), { name: 'HttpRequestError' });
  const fake = (wait: () => Promise<unknown>, get: () => Promise<unknown>) =>
    ({ waitForTransactionReceipt: wait, getTransactionReceipt: get }) as unknown as PublicClient;

  it('finds out by itself that the transaction went through while the network was gone', async () => {
    const wait = vi.fn(() => Promise.reject(new Error('timed out')));
    const get = vi.fn().mockRejectedValueOnce(lost).mockRejectedValueOnce(lost);
    get.mockResolvedValue(receipt);
    const done = landed(fake(wait, get), HASH, { wanted: () => true });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await done).toBe(receipt);
    expect(wait).toHaveBeenCalledTimes(1);
  });

  it('waits again when the network comes back before the transaction is in', async () => {
    const { TransactionReceiptNotFoundError } = await import('viem');
    const wait = vi.fn().mockRejectedValueOnce(new Error('timed out')).mockResolvedValue(receipt);
    const get = vi.fn().mockRejectedValueOnce(lost);
    get.mockRejectedValue(new TransactionReceiptNotFoundError({ hash: HASH }));
    const done = landed(fake(wait, get), HASH, { wanted: () => true });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await done).toBe(receipt);
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it('fails when the network answers and has not seen it', async () => {
    const { TransactionReceiptNotFoundError } = await import('viem');
    const wait = () => Promise.reject(new Error('timed out'));
    const get = () => Promise.reject(new TransactionReceiptNotFoundError({ hash: HASH }));
    await expect(landed(fake(wait, get), HASH, { wanted: () => true })).rejects.toThrow(
      'timed out',
    );
  });
});

describe('a route quote', () => {
  const at = (n: string) => `0x${n.repeat(40)}` as const;
  const venue = { weth: at('1'), quoter: at('2'), v2Router: at('3'), v4Quoter: at('4') };
  const over = (error: unknown) =>
    createPublicClient({
      chain,
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      transport: custom({ request: () => Promise.reject(error) }, { retryCount: 0 }),
    });

  it('says there is no pool only when the chain said so', async () => {
    const refused = { code: 3, message: 'execution reverted' };
    expect(await quoteLegs(over(refused), venue, at('5'), at('6'), 10n)).toEqual([]);
    const lost = Object.assign(new Error('gone'), { name: 'HttpRequestError' });
    await expect(quoteLegs(over(lost), venue, at('5'), at('6'), 10n)).rejects.toThrow();
  });

  it('gives no price while one pool went unanswered, since that one may be the best', async () => {
    const amounts = encodeAbiParameters([{ type: 'uint256[]' }], [[10n, 9n]]);
    const lost = Object.assign(new Error('gone'), { name: 'HttpRequestError' });
    const answering = (missing: boolean) =>
      createPublicClient({
        chain,
        transport: custom(
          {
            request: ({ params }) => {
              const [{ to }] = params as [{ to: string }];
              if (to === venue.v2Router) return Promise.resolve(amounts);
              return Promise.reject(
                missing && to === venue.quoter
                  ? lost
                  : Object.assign(new Error('execution reverted'), { code: 3 }),
              );
            },
          },
          { retryCount: 0 },
        ),
      });
    const quote = (missing: boolean) => quoteLegs(answering(missing), venue, at('5'), at('6'), 10n);
    expect(await quote(false)).toEqual([{ amountOut: 9n, hop: { version: 2 } }]);
    await expect(quote(true)).rejects.toThrow();
  });
});
