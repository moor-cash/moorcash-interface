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

  it('knows the asset of every Earn vault on a chain, a local fork included', async () => {
    const fork = {
      VITE_MOOR_POOL_LOCAL: POOL,
      VITE_MOOR_USDC_LOCAL: '0xb4f34879c2c3db50934e5069ce01fd5ece3aa051',
      VITE_MOOR_WETH_LOCAL: POOL,
      VITE_MOOR_QUOTER_LOCAL: POOL,
      VITE_MOOR_V2_ROUTER_LOCAL: POOL,
      VITE_MOOR_V4_QUOTER_LOCAL: POOL,
    };
    for (const env of [pools('ROBINHOOD'), fork]) {
      const { poolChain } = await builtWith(env);
      const { EARN_VAULTS } = await import('../src/lib/earnVaults');
      expect(EARN_VAULTS).not.toHaveLength(0);
      for (const { chain, asset, assetAddress, symbol } of EARN_VAULTS) {
        const tokens = poolChain(chain)?.tokens ?? [];
        expect(tokens.find((t) => t.symbol === asset)?.address).toBe(assetAddress);
        expect(tokens.map((t) => t.symbol)).toContain(symbol);
      }
    }
  });

  it('keeps a chain closed without its deployment block', async () => {
    expect((await builtWith({ VITE_MOOR_POOL_BASE: POOL })).open).toEqual([]);
  });

  it('keeps BNB Chain closed until the build names a node that serves its history', async () => {
    expect((await builtWith(pools('BNB'))).open).toEqual([]);
    const { poolChain } = await builtWith({
      ...pools('BNB'),
      VITE_MOOR_HISTORY_RPC_BNB: 'https://node.example/key',
    });
    expect(poolChain('bnb')?.historyRpc).toBe('https://node.example/key');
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
      const seconds = Number(c.confirmations) / c.blocksPerSecond;
      expect(seconds).toBeGreaterThan(55);
      expect(seconds).toBeLessThan(75);
    }
    expect(poolChain('bnb')!.tokens.find((t) => t.symbol === 'USDT')?.decimals).toBe(18);
  });
});
