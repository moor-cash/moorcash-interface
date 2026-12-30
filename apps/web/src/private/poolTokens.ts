import { nativeAssetId } from '@moor/circuits';
import { evmChain, tokenAssetId } from '@moor/shielded';

import type { PoolChain, PoolToken } from '../lib/poolChains';
import { customTokens } from '../lib/tokens';

/** The listed tokens and every token added by address or found in the pool, read fresh each time. */
export const poolTokensOf = (chain: PoolChain): PoolToken[] => [
  ...chain.tokens,
  ...customTokens(chain.id)
    .filter((c) => !chain.tokens.some((t) => t.address.toLowerCase() === c.address.toLowerCase()))
    .map((c) => ({ symbol: c.label, address: c.address, decimals: c.decimals })),
];

/** Each token known on a chain by the id its notes carry, the native coin first. */
export function assetsOf(chain: PoolChain): Map<bigint, Pick<PoolToken, 'symbol' | 'decimals'>> {
  const here = evmChain(chain.chainId);
  return new Map<bigint, Pick<PoolToken, 'symbol' | 'decimals'>>([
    [nativeAssetId(here.chainFamily, here.chainId), { symbol: chain.native, decimals: 18 }],
    ...poolTokensOf(chain).map((token) => [tokenAssetId(here, token.address), token] as const),
  ]);
}
