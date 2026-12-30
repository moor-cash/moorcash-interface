import { afterEach, describe, expect, it, vi } from 'vitest';

const POOL = '0x00000000333a85a114daE0eC29c4A626caEcd1bd';

/** The app's chains as a build with these settings has them. */
async function builtWith(env: Record<string, string>) {
  vi.resetModules();
  vi.stubEnv('VITE_MOOR_PROVING_URL', '/proving');
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const [{ poolChain }, { CHAINS }] = await Promise.all([
    import('../src/lib/poolChains'),
    import('../src/lib/chains'),
  ]);
  return { poolChain, open: CHAINS.filter((c) => poolChain(c.id)).map((c) => c.id) };
}

const pools = (...chains: string[]) =>
  Object.fromEntries(
    chains.flatMap((c) => [
      [`VITE_MOOR_POOL_${c}`, POOL],
      [`VITE_MOOR_POOL_${c}_BLOCK`, '100'],
    ]),
  );

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('pool chains', () => {
  it('opens only the chains the build names a pool for', async () => {
    expect((await builtWith(pools('ROBINHOOD'))).open).toEqual(['robinhood']);
  });

  it('keeps a chain closed without its deployment block', async () => {
    expect((await builtWith({ VITE_MOOR_POOL_BASE: POOL })).open).toEqual([]);
  });

  it('has a server for large pools only where the build names who signs for its list', async () => {
    const url = { VITE_MOOR_SYNC_URL: 'https://sync.example/' };
    const base = { ...pools('ROBINHOOD', 'BASE'), ...url };
    const { poolChain } = await builtWith({
      ...base,
      VITE_MOOR_LIST_SIGNERS_ROBINHOOD: `${POOL}, nobody`,
    });
    expect(poolChain('robinhood')?.sync).toEqual({
      url: 'https://sync.example',
      signers: [POOL],
    });
    expect(poolChain('base')?.sync).toBeNull();
    const insecure = { ...base, VITE_MOOR_SYNC_URL: 'http://sync.example' };
    const other = await builtWith({ ...insecure, VITE_MOOR_LIST_SIGNERS_ROBINHOOD: POOL });
    expect(other.poolChain('robinhood')?.sync).toBeNull();
  });

  it('keeps BNB Chain closed until the build names a node that serves its history', async () => {
    expect((await builtWith(pools('BNB'))).open).toEqual([]);
    const { poolChain } = await builtWith({
      ...pools('BNB'),
      VITE_MOOR_HISTORY_RPC_BNB: 'https://node.example/key',
    });
    expect(poolChain('bnb')?.historyRpc).toBe('https://node.example/key');
  });

  it('lets new money be spent after about two seconds, one block on Ethereum, and saves a minute later', async () => {
    const { poolChain, open } = await builtWith({
      ...pools('ROBINHOOD', 'ETHEREUM', 'BASE', 'OPTIMISM', 'ARBITRUM', 'BNB'),
      VITE_MOOR_HISTORY_RPC_BNB: 'https://node.example/key',
    });
    expect(open).toHaveLength(6);
    expect(poolChain('ethereum')?.confirmations).toBe(1n);
    for (const id of open) {
      const { confirmations, settledAfter, blocksPerSecond } = poolChain(id)!;
      expect(confirmations).toBeGreaterThan(0n);
      if (id !== 'ethereum') expect(Number(confirmations) / blocksPerSecond).toBeLessThan(2.5);
      const seconds = Number(settledAfter) / blocksPerSecond;
      expect(seconds).toBeGreaterThan(60);
      expect(seconds).toBeLessThan(75);
    }
  });

  it('gives every chain its own coin, tokens and venue', async () => {
    const { poolChain, open } = await builtWith({
      ...pools('ROBINHOOD', 'ETHEREUM', 'BASE', 'OPTIMISM', 'ARBITRUM', 'BNB'),
      VITE_MOOR_HISTORY_RPC_BNB: 'https://node.example/key',
    });
    expect(open).toHaveLength(6);
    const chains = open.map((id) => poolChain(id)!);
    expect(new Set(chains.map((c) => c.chainId)).size).toBe(6);
    expect(chains.map((c) => c.native).filter((n) => n !== 'ETH')).toEqual(['BNB']);
    for (const c of chains) {
      expect(c.tokens.length).toBeGreaterThan(0);
      expect(c.swap?.kind).toBe('uniswap');
    }
    expect(poolChain('bnb')!.tokens.find((t) => t.symbol === 'USDT')?.decimals).toBe(18);
  });
});
