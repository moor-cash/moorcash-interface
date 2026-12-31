import type { SolanaAddress } from '@moor/shielded/solana';
import { TOKEN_2022_PROGRAM, fromBase58, nameAddress, toBase58 } from '@moor/shielded/solana';
import { LISTED_TOKENS } from '@moor/shielded/solana-tokens';
import { hexToBytes } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import recordings from '@moor/shielded/solana/recorded-pools/amm4';
import { recordedPool, type Recording } from '@moor/shielded/solana/recorded-pools';
import { lookUpCoin } from '../src/lib/solanaCoins';
import { forgetCoins, loadSolanaRelayers } from '../src/lib/solanaRelayers';
import { lookupToken } from '../src/lib/tokenLookup';
import { FakeSolanaChain, mintOf } from './fakeSolanaChain';

/** What an address on Solana is, asked of the network itself and of the relayer for nothing but where its pools are. */

const RAY = vi.hoisted(() => '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R');
vi.mock('../src/lib/solanaChain', async () => {
  const [{ CHAIN: play }, { LISTED_TOKENS: tokens }] = await Promise.all([
    import('./fakeSolanaChain'),
    import('@moor/shielded/solana-tokens'),
  ]);
  const others = tokens.filter((t) => t.base58 !== RAY);
  return { SOLANA_MAINNET: 101, SOLANA_CHAIN: { ...play, tokens: others, exchange: null } };
});

const METADATA = fromBase58('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
const recorded = (id: string) =>
  recordedPool((recordings as unknown as Recording[]).find((r) => r.pool.startsWith(id))!);
const rayUsdc = recorded('6Umm');
const ray = LISTED_TOKENS.find((t) => t.base58 === RAY)!;
const pools = ray.pools.map(({ venue, address }) => ({ venue, address: toBase58(address) }));
let chain: FakeSolanaChain;

/** The account beside a mint that says what it is called. */
function named(mint: SolanaAddress, name: string, symbol: string) {
  const text = (s: string) => {
    const bytes = new TextEncoder().encode(s);
    return [bytes.length, 0, 0, 0, ...bytes];
  };
  const key = [...hexToBytes(mint)];
  const data = Uint8Array.from([
    4,
    ...Array<number>(32).fill(1),
    ...key,
    ...text(name),
    ...text(symbol),
  ]);
  return { get: (a: string) => (a === nameAddress(mint) ? { owner: METADATA, data } : null) };
}

beforeEach(async () => {
  chain = new FakeSolanaChain();
  chain.others = [
    recorded('58oQ'),
    rayUsdc,
    mintOf(ray.mint, 6),
    named(ray.mint, 'Raydium', 'RAY'),
  ];
  chain.coins = { [RAY]: { pools } };
  vi.stubGlobal('fetch', (url: string, init?: { body?: string }) => chain.fetch(url, init));
  await loadSolanaRelayers();
});
afterEach(() => {
  forgetCoins();
  vi.unstubAllGlobals();
});

describe('a pasted address on Solana', () => {
  it('is a coin with its name, its decimals and enough of a market', async () => {
    expect(await lookUpCoin(RAY)).toEqual({
      ...{ address: ray.mint, name: 'Raydium', symbol: 'RAY', decimals: 6 },
      program: ray.tokenProgram,
    });
    expect(await lookupToken('solana', ` ${RAY} `)).toMatchObject({ symbol: 'RAY' });
  });

  it('is told to be thin when the pools say so, whatever the relayer thinks of it', async () => {
    chain.coins = { [RAY]: { pools: [] } };
    expect(await lookUpCoin(RAY)).toMatchObject({ symbol: 'RAY', refused: 'thin' });
  });

  it.each([
    ['scaled', 25, new Uint8Array(56)],
    ['scaled', 10, new Uint8Array(52)],
    // From epoch 0 on it keeps 1%.
    ['keeps-part', 1, new Uint8Array(108).fill(100, 88, 89)],
  ] as const)('is refused as %s before anybody is asked about it', async (refused, type, value) => {
    const size = [type, 0, value.length, 0];
    const data = Uint8Array.from([
      ...mintOf(ray.mint, 6).get(ray.mint)!.data,
      ...new Uint8Array(83),
      ...[1, ...size, ...value],
    ]);
    chain.others = [{ get: (a) => (a === ray.mint ? { owner: TOKEN_2022_PROGRAM, data } : null) }];
    chain.coinsAsked = [];
    expect(await lookUpCoin(RAY)).toMatchObject({ decimals: 6, refused });
    expect(chain.coinsAsked).toEqual([]);
  });

  it('comes with what its issuer can still do', async () => {
    const mint = chain.others.find((p) => p.get(ray.mint))!.get(ray.mint)!;
    mint.data[46] = 1;
    expect(await lookUpCoin(RAY)).toMatchObject({ canFreeze: true });
  });

  it('is a coin without a name when nobody gave it one', async () => {
    chain.others.pop();
    expect(await lookUpCoin(RAY)).toMatchObject({ symbol: 'TOKEN', name: '' });
  });

  it('is a listed token without asking anybody', async () => {
    const [usdc] = LISTED_TOKENS;
    chain.coinsAsked = [];
    expect(await lookUpCoin(usdc!.base58)).toMatchObject({ address: usdc!.mint, symbol: 'USDC' });
    expect(chain.coinsAsked).toEqual([]);
  });

  it('is nothing when it is a wallet, or an address of another network', async () => {
    const wallet = 'ChGy6uQFYxvtAunK5SPkpivUn4BR4nkj7th3fwukGET3';
    expect(await lookUpCoin(wallet)).toBeNull();
    expect(chain.coinsAsked).not.toContain(wallet);
    expect(await lookupToken('solana', '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9')).toBeNull();
    expect(await lookupToken('base', RAY)).toBeNull();
  });

  it('is not known when the relayer does not answer, which is said as such', async () => {
    chain.change = (method, _params, honest) => honest();
    vi.stubGlobal('fetch', (url: string, init?: { body?: string }) =>
      url.includes('/tokens/') ? Promise.reject(new Error('down')) : chain.fetch(url, init),
    );
    await expect(lookUpCoin(RAY)).rejects.toThrow();
  });
});
