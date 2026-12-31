import { afterEach, describe, expect, it, vi } from 'vitest';
import { NETWORKS, readBalances, rpcFor } from '../src/lib/onchain';

function stubChainId(byUrl: Record<string, number>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      Promise.resolve(
        new Response(
          JSON.stringify({ jsonrpc: '2.0', id: 1, result: `0x${byUrl[url]!.toString(16)}` }),
        ),
      ),
    ),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('custom RPC', () => {
  it('serves only the chain it reports', async () => {
    stubChainId({ 'https://base.example': 8453 });
    expect(await rpcFor('base', 'https://base.example')).toBe('https://base.example');
    expect(await rpcFor('ethereum', 'https://base.example')).toBe(NETWORKS.ethereum.rpc);
  });

  it('is still known for its chain on a later visit, when it is out of reach', async () => {
    stubChainId({ 'https://slow-base.example': 8453 });
    await rpcFor('base', 'https://slow-base.example');
    vi.resetModules();
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    const { rpcFor: later } = await import('../src/lib/onchain');
    expect(await later('ethereum', 'https://slow-base.example')).toBe(NETWORKS.ethereum.rpc);
    expect(await later('base', 'https://slow-base.example')).toBe('https://slow-base.example');
    // One it never reached is asked all the same: that fails for all to see.
    expect(await later('ethereum', 'https://new.example')).toBe('https://new.example');
  });

  it('uses the public RPC when none is set', async () => {
    expect(await rpcFor('bnb')).toBe(NETWORKS.bnb.rpc);
  });
});

describe('a node that refuses', () => {
  const { rpc, spareRpc } = NETWORKS.base;
  const wallet = `0x${'ab'.repeat(20)}`;

  /** Every node refuses, and the test reads which ones were asked. */
  function refusing() {
    const asked: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        asked.push(url);
        return Promise.resolve(
          /^https:\/\/(mine|other)\./.test(url) && asked.length === 1
            ? new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x2105' }))
            : new Response('', { status: 429 }),
        );
      }),
    );
    return asked;
  }

  it('hands the public balance to the spare node', async () => {
    const asked = refusing();
    await expect(readBalances('base', 'ETH', wallet)).rejects.toThrow('429');
    expect(asked).toEqual([rpc, spareRpc]);
  });

  it('still has the spare node when the user chose one for another network', async () => {
    const asked = refusing();
    await expect(readBalances('ethereum', 'ETH', wallet, 'https://other.example')).rejects.toThrow(
      '429',
    );
    expect(asked.slice(1)).toEqual([NETWORKS.ethereum.rpc, NETWORKS.ethereum.spareRpc]);
  });

  it('never trades a node the user chose for a public one', async () => {
    const asked = refusing();
    await expect(readBalances('base', 'ETH', wallet, 'https://mine.example')).rejects.toThrow(
      '429',
    );
    expect(asked).toEqual(['https://mine.example', 'https://mine.example']);
  });
});
