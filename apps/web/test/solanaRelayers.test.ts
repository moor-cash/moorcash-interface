import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TOKEN_PROGRAM, toBase58, type SolanaAddress } from '@moor/shielded/solana';

const key = (byte: number): SolanaAddress => `0x${byte.toString(16).padStart(2, '0').repeat(32)}`;
const POOL = key(0x12);
const RELAYER = key(0x31);
const ENVELOPE = key(0x41);

vi.mock('../src/lib/solanaChain', () => ({
  SOLANA_CHAIN: {
    relayerUrl: 'http://relayer.test',
    pool: `0x${'12'.repeat(32)}`,
    chainId: 104,
    rpcs: [],
    tokens: [],
  },
}));

const terms = {
  version: 1,
  chainId: 104,
  pool: toBase58(POOL),
  relayer: toBase58(RELAYER),
  fees: {
    '11111111111111111111111111111111': {
      transaction: '2500000',
      tokenAccount: '1700000',
      vault: '3400000',
    },
  },
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let answers: Record<string, () => Response>;
const asked: string[] = [];

beforeEach(() => {
  vi.resetModules();
  asked.length = 0;
  answers = {
    '/v1/solana': () => json(terms),
    '/v1/solana/deposit': () => json({ envelope: toBase58(ENVELOPE), writer: toBase58(RELAYER) }),
  };
  vi.stubGlobal('fetch', (url: string) => {
    const path = new URL(url).pathname;
    asked.push(path);
    return Promise.resolve().then(() => answers[path]!());
  });
});
afterEach(() => vi.unstubAllGlobals());

const written = async () =>
  (await import('../src/lib/solanaRelayers')).writtenByRelayer('0x01', TOKEN_PROGRAM);

describe('a deposit a relayer writes down', () => {
  it('reads the relayers first when nothing on the page has yet', async () => {
    await expect(written()).resolves.toEqual({ address: ENVELOPE, writer: RELAYER });
    expect(asked).toEqual(['/v1/solana', '/v1/solana/deposit']);
  });

  it('is left to the wallet when no relayer answers', async () => {
    answers['/v1/solana'] = () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(written()).resolves.toBeNull();
  });

  it('is left to the wallet when the relayer has stopped since it was read, or is too busy', async () => {
    answers['/v1/solana/deposit'] = () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(written()).resolves.toBeNull();
    answers['/v1/solana/deposit'] = () =>
      json({ error: { code: 'unavailable', message: 'busy' } }, 503);
    await expect(written()).resolves.toBeNull();
  });

  it('fails when the pool would refuse it, since the wallet would only pay for the same answer', async () => {
    answers['/v1/solana/deposit'] = () =>
      json({ error: { code: 'simulation_failed', message: 'unknown root', reason: '20' } }, 400);
    const refused = await written().catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'simulation_failed', reason: '20' });
    // Its own words could say anything, so they are not passed on to the user.
    expect(String(refused)).not.toContain('unknown root');
  });
});
