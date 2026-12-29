import { afterEach, describe, expect, it, vi } from 'vitest';

const POOL = '0x00000000333a85a114daE0eC29c4A626caEcd1bd';
const FORWARDER = '0xB33e6b2CF664b53870C94F6414Fc2Bd20214fe4C';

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

  it('reads BNB Chain by a list where the build names one, and searches where it does not', async () => {
    const plain = await builtWith(pools('BNB'));
    expect(plain.open).toEqual(['bnb']);
    expect(plain.poolChain('bnb')?.listed?.url).toBeNull();
    vi.resetModules();
    const { poolChain } = await builtWith({
      ...pools('BNB'),
      VITE_MOOR_HISTORY_LIST_BNB: 'https://list.example/bnb',
    });
    expect(poolChain('bnb')?.listed?.url).toBe('https://list.example/bnb');
  });

  it('reads every other chain by its logs', async () => {
    const { poolChain, open } = await builtWith(
      pools('ROBINHOOD', 'ETHEREUM', 'BASE', 'OPTIMISM', 'ARBITRUM'),
    );
    expect(open.map((id) => poolChain(id)!.listed)).toEqual([null, null, null, null, null]);
  });

  it('gives each chain the fee forwarder the build names for it, and only that one', async () => {
    const { poolChain } = await builtWith({
      ...pools('ROBINHOOD', 'BASE', 'ARBITRUM'),
      VITE_MOOR_FEE_FORWARDER_ROBINHOOD: FORWARDER,
      VITE_MOOR_FEE_FORWARDER_BASE: POOL,
    });
    expect(poolChain('robinhood')?.feeForwarder).toBe(FORWARDER);
    expect(poolChain('base')?.feeForwarder).toBe(POOL);
    expect(poolChain('arbitrum')?.feeForwarder).toBeNull();
  });

  it('lets new money be spent after about two seconds, one block on Ethereum, and saves a minute later', async () => {
    const { poolChain, open } = await builtWith(
      pools('ROBINHOOD', 'ETHEREUM', 'BASE', 'OPTIMISM', 'ARBITRUM', 'BNB'),
    );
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
    const { poolChain, open } = await builtWith(
      pools('ROBINHOOD', 'ETHEREUM', 'BASE', 'OPTIMISM', 'ARBITRUM', 'BNB'),
    );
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
