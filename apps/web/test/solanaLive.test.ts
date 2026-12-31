import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Solana as a release has it: what the build has to name, and what the app then asks and does not ask. */

const PROGRAM = `0x${'11'.repeat(32)}`;
const POOL = `0x${'22'.repeat(32)}`;
const NODE = 'https://my-node.example/key';
const RELAYER = 'https://relayer.example';
const OWNER = 'EbURwgNnEFsdy5CBWpuDKD4jmZAAJBT9YiuCKh1sbqhs';
const MAINNET = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const DEVNET = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

const RELEASE = {
  VITE_MOOR_PROVING_URL: '/proving',
  VITE_MOOR_SOLANA_PROGRAM: PROGRAM,
  VITE_MOOR_SOLANA_POOL: POOL,
  VITE_MOOR_SOLANA_RELAYER_URL: RELAYER,
};

async function released(env: Record<string, string> = RELEASE) {
  vi.resetModules();
  vi.stubEnv('DEV', false);
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  return (await import('../src/lib/solanaChain')).SOLANA_CHAIN;
}

type Call = { url: string; method: string; params: unknown[] };
/** Stands in for the network, and records which node was asked what. */
function network(genesis = MAINNET) {
  const asked: Call[] = [];
  vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (!init?.body) {
      asked.push({ url, method: 'GET', params: [] });
      return Promise.resolve(Response.json({ error: { code: 'none' } }, { status: 503 }));
    }
    const { method, params } = JSON.parse(init.body as string) as Omit<Call, 'url'>;
    asked.push({ url, method, params });
    const results: Record<string, unknown> = {
      getGenesisHash: genesis,
      getBalance: { value: 2_000_000_000 },
      getMultipleAccounts: { value: [params[0]].flat().map(() => null) },
    };
    const body =
      method in results
        ? { result: results[method] }
        : { error: { code: -32601, message: 'Method not found' } };
    return Promise.resolve(Response.json({ jsonrpc: '2.0', id: 1, ...body }));
  });
  return asked;
}

beforeEach(() => vi.resetModules());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('Solana in a release', () => {
  it('opens when the build names its program, its pool and the proving files', async () => {
    const chain = await released();
    expect(chain).toMatchObject({ chainId: 101, program: PROGRAM, pool: POOL, exchange: null });
    expect(chain!.relayerUrl).toBe(RELAYER);
    const { CHAINS } = await import('../src/lib/chains');
    const { NETWORK_CHOICES } = await import('../src/lib/market');
    expect(CHAINS.map((c) => c.id)).not.toContain('local');
    expect(NETWORK_CHOICES.map((c) => c.id)).toContain('solana');
  });

  it.each(Object.keys(RELEASE).filter((name) => name !== 'VITE_MOOR_SOLANA_RELAYER_URL'))(
    'stays closed without %s',
    async (missing) => {
      expect(await released({ ...RELEASE, [missing]: '' })).toBeNull();
    },
  );

  it('asks public nodes over https, and one that keeps every transaction for the old ones', async () => {
    const { rpcs, archive } = (await released())!;
    expect(rpcs.length).toBeGreaterThan(1);
    for (const url of [...rpcs, archive]) expect(url).toMatch(/^https:\/\//);
    expect(rpcs).not.toContain(archive);
  });

  it('takes nothing from the settings that are for play money', async () => {
    const chain = await released({
      ...RELEASE,
      VITE_MOOR_SOLANA_RPC: 'http://127.0.0.1:8899',
      VITE_MOOR_SOLANA_CHAIN_ID: '104',
      VITE_MOOR_SOLANA_USDC: `0x${'33'.repeat(32)}`,
      VITE_MOOR_SOLANA_EXCHANGE: `0x${'44'.repeat(32)}`,
      VITE_MOOR_SOLANA_RELAYER_URL: 'http://127.0.0.1:8790',
    });
    expect(chain).toMatchObject({ chainId: 101, exchange: null, relayerUrl: '' });
    expect(chain!.rpcs.join()).not.toContain('127.0.0.1');
    expect(chain!.tokens.length).toBeGreaterThan(1);
  });

  it('proves with the files the release carries, whose hashes it knows', async () => {
    const { proving } = (await released())!;
    expect(proving.zkey).toMatchObject({
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
    });
    expect(JSON.stringify(proving)).not.toContain('__moor');
  });

  it('reads what its relayer asks', async () => {
    await released();
    const asked = network();
    const { refreshRegistry } = await import('../src/lib/registry');
    await refreshRegistry();
    await vi.waitFor(() => expect(asked.map((c) => c.url)).toContain(`${RELAYER}/v1/solana`), {
      timeout: 5_000,
    });
  });

  it('asks nobody about relayers when it has none', async () => {
    await released({ ...RELEASE, VITE_MOOR_SOLANA_RELAYER_URL: '' });
    const asked = network();
    const { loadSolanaRelayers, solanaRelayers } = await import('../src/lib/solanaRelayers');
    await loadSolanaRelayers();
    expect(asked).toEqual([]);
    expect(solanaRelayers()).toEqual([]);
  });
});

describe('a node of the user’s own', () => {
  it('is recognised as one of Solana', async () => {
    await released();
    network();
    const { rpcChainId } = await import('../src/lib/onchain');
    expect(await rpcChainId(NODE)).toBe(101);
  });

  it('is not taken for it when it serves a test network', async () => {
    await released();
    network(DEVNET);
    const { rpcChainId } = await import('../src/lib/onchain');
    expect(await rpcChainId(NODE)).not.toBe(101);
  });

  it('is the only one asked for a public balance', async () => {
    await released();
    const asked = network();
    const { readBalances } = await import('../src/lib/onchain');
    expect(await readBalances('solana', 'SOL', OWNER, NODE)).toMatchObject({ SOL: 2 });
    expect(asked.map((c) => c.method)).toContain('getBalance');
    expect(new Set(asked.map((c) => c.url))).toEqual(new Set([NODE]));
  });

  it('is the only one asked about a coin', async () => {
    await released();
    const asked = network();
    const { lookupToken } = await import('../src/lib/tokenLookup');
    expect(await lookupToken('solana', OWNER, NODE)).toBeNull();
    expect(asked.map((c) => c.method)).toContain('getMultipleAccounts');
    expect(new Set(asked.map((c) => c.url))).toEqual(new Set([NODE]));
  });

  it('is read alone: no second node, no archive and no history from a relayer', async () => {
    const chain = await released();
    network();
    const { solanaFor } = await import('../src/lib/onchain');
    expect(await solanaFor(NODE)).toMatchObject({ rpcs: [NODE], archive: null, isOwnNode: true });
    expect(await solanaFor()).toBe(chain);
  });

  it('is not guessed at while it is out of reach, and is asked again', async () => {
    const chain = await released();
    const node = 'https://base-node.example';
    let isUp = false;
    const asked: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      asked.push(url);
      return isUp
        ? Promise.resolve(Response.json({ result: '0x2105' }))
        : Promise.reject(new TypeError('Failed to fetch'));
    });
    const { readBalances, solanaFor } = await import('../src/lib/onchain');
    await expect(solanaFor(node)).rejects.toThrow();
    await expect(readBalances('solana', 'SOL', OWNER, node)).rejects.toThrow();
    // The user chose it to keep others from seeing what they ask.
    expect(new Set(asked)).toEqual(new Set([node]));
    isUp = true;
    expect(await solanaFor(node)).toBe(chain);
  });

  it('leaves Solana on the public nodes when it serves another chain', async () => {
    const chain = await released();
    vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
      const { method } = JSON.parse(init.body as string) as Call;
      return Promise.resolve(
        Response.json(
          method === 'eth_chainId' ? { result: '0x2105' } : { error: { message: 'unknown' } },
        ),
      );
    });
    const { solanaFor } = await import('../src/lib/onchain');
    expect(await solanaFor('https://base-node.example')).toBe(chain);
  });
});
