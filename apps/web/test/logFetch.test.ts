import { rpcEventSource } from '@moor/shielded';
import { createPublicClient, http, parseAbiItem } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isSilence, unanswered } from '../src/lib/keepAsking';
import { logFetch } from '../src/private/logFetch';

const encoder = new TextEncoder();
const nap = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A node that sends its answer in `pieces`, one every `every` ms, or stops after them without ending it. */
function slowNode(pieces: string[], every: number, ends = true) {
  const asked = vi.fn((_url: string, { signal }: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
        for (const piece of pieces) {
          await nap(every);
          if (signal?.aborted) return;
          controller.enqueue(encoder.encode(piece));
        }
        if (ends) controller.close();
      },
    });
    return Promise.resolve(new Response(body, { headers: { 'content-type': 'application/json' } }));
  });
  vi.stubGlobal('fetch', asked);
  return asked;
}

const client = (retryCount = 0, silenceMs = 5_000) =>
  createPublicClient({
    transport: http('https://node.test', {
      fetchFn: logFetch(silenceMs),
      timeout: 120_000,
      retryCount,
    }),
  });
const event = parseAbiItem('event Noted(uint256 leaf)');
const logs = (from: bigint, to: bigint, retryCount?: number, silenceMs?: number) =>
  client(retryCount, silenceMs).getLogs({
    address: '0x00000000000000000000000000000000000000aa',
    event,
    fromBlock: from,
    toBlock: to,
  });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('logFetch', () => {
  it('waits for an answer that keeps coming in, however slow the line', async () => {
    slowNode(['{"jsonrpc":"2.0",', '"id":1,', '"result":', '[]', '}'], 4_000);
    const answer = logs(1n, 2n);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(await answer).toEqual([]);
  });

  it('gives a node as long to begin as it is told', async () => {
    vi.stubGlobal('fetch', async (_url: string, { signal }: RequestInit) => {
      await nap(6_000);
      signal?.throwIfAborted();
      return new Response('{"jsonrpc":"2.0","id":1,"result":[]}');
    });
    const [patient, hasty] = [logs(1n, 2n, 0, 10_000), logs(1n, 2n, 0, 5_000)];
    const failure = hasty.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(6_100);
    expect(await patient).toEqual([]);
    expect(isSilence(await failure)).toBe(true);
  });

  it('gives up on a node that stops halfway, as one that did not answer', async () => {
    slowNode(['{"jsonrpc":"2.0",'], 100, false);
    const failure = logs(1n, 2n).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(5_200);
    const error = await failure;
    expect(unanswered(error)).toBe(true);
    expect(isSilence(error)).toBe(true);
  });

  it('turns an answer too large to hold down, once, the way a node does', async () => {
    const asked = slowNode(['"', 'x'.repeat(5_000_001), '"'], 1);
    const failure = logs(1n, 2n, 3).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    const error = await failure;
    expect(unanswered(error) || isSilence(error)).toBe(false);
    expect(String(error)).toContain('too large');
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('has the reader go on in shorter ranges, below a thousand blocks too', async () => {
    const spans: number[] = [];
    vi.stubGlobal('fetch', (_url: string, { body }: { body: string }) => {
      const { id, params } = JSON.parse(body) as { id: number; params: [Record<string, string>] };
      const span = Number(params[0].toBlock) - Number(params[0].fromBlock);
      spans.push(span);
      const result = span > 300 ? 'x'.repeat(5_000_001) : [];
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: '2.0', id, result })));
    });
    const pool = '0x00000000000000000000000000000000000000aa';
    expect(await rpcEventSource(client(3), pool).events(1n, 1_000n)).toEqual([]);
    expect(spans.filter((span) => span <= 300)).toHaveLength(4);
    expect(spans.length).toBeLessThan(10);
  });
});
