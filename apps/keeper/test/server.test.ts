import { afterEach, describe, expect, it, vi } from 'vitest';

import { TREE_HEAD_BYTES, fromBase58, keyBytes } from '@moor/shielded/solana';

import { keyOf } from '../src/key';
import worker from '../src/server';

const NODE = 'https://node.example';
const PROGRAM = 'FeKSvjfnsqR68ZiqakNXZMuMqZQjE1a3Pjnjk7iNCr34';
const TREE = '5xwUhX7sJ4sJRbhScJ9getbgjp1mbBcdL4Kj83xkHw3H';

async function newKey() {
  const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const seed = Buffer.from((await crypto.subtle.exportKey('jwk', pair.privateKey)).d!, 'base64url');
  const address = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { text: JSON.stringify([...seed, ...address]), address, publicKey: pair.publicKey };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('keyOf', () => {
  it('signs as the wallet the key belongs to', async () => {
    const { text, address, publicKey } = await newKey();
    const key = await keyOf(text);
    expect(keyBytes(key.address)).toEqual(address);
    const message = Uint8Array.of(1, 2, 3);
    expect(
      await crypto.subtle.verify(
        'Ed25519',
        publicKey,
        Buffer.from(await key.sign(message)),
        message,
      ),
    ).toBe(true);
  });

  it('refuses a key that is cut short, and does not repeat it', async () => {
    const { text } = await newKey();
    const short = JSON.stringify((JSON.parse(text) as number[]).slice(1));
    await expect(keyOf(short)).rejects.toThrow(/^the key is not 64 numbers$/);
  });
});

describe('the worker', () => {
  it('has no way in from outside', () => {
    expect(Object.keys(worker)).toEqual(['scheduled']);
  });

  it('pays for the step that hashes, signed by its own key', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { text, address } = await newKey();
    const head = Buffer.alloc(TREE_HEAD_BYTES);
    const sent: Buffer[] = [];
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      const { id, method, params } = JSON.parse(init.body as string) as {
        id: number;
        method: string;
        params: [string, unknown];
      };
      const answer = () => {
        if (method === 'getAccountInfo')
          return {
            context: { slot: 9 },
            value: {
              data: [head.toString('base64'), 'base64'],
              owner: PROGRAM,
              lamports: 1,
              executable: false,
              space: head.length,
            },
          };
        if (method === 'getLatestBlockhash')
          return { context: { slot: 9 }, value: { blockhash: TREE, lastValidBlockHeight: 99 } };
        sent.push(Buffer.from(params[0], 'base64'));
        return 'signature';
      };
      return Promise.resolve(
        new Response(JSON.stringify({ jsonrpc: '2.0', id, result: answer() })),
      );
    });
    // A tree with 45 notes accepted, of which 40 are hashed and under its third root.
    head[0] = 2;
    for (const [at, value] of [
      [40, 40n],
      [48, 45n],
      [56, 40n],
      [64, 3n],
    ] as const)
      head.writeBigUInt64LE(value, at);

    const run = worker.scheduled(undefined, { NODES: NODE, PROGRAM, TREE, KEEPER_KEY: text });
    let over = false;
    void run.finally(() => (over = true));
    // Signing happens outside the test's clock, so the clock is moved on until the run is over.
    while (!over) {
      await vi.advanceTimersByTimeAsync(1_000);
      await new Promise((resolve) => setImmediate(resolve));
    }
    await run;

    expect(sent).toHaveLength(1);
    expect(sent[0]!.includes(Buffer.from(address))).toBe(true);
    expect(sent[0]!.includes(Buffer.from(keyBytes(fromBase58(TREE))))).toBe(true);
  });
});
