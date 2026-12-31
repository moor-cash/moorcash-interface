import { tokenAssetId, type ChainRef } from '@moor/shielded';
import { TOKEN_PROGRAM, type SolanaAddress } from '@moor/shielded/solana';
import { zeroAddress } from 'viem';
import type { SolanaChain } from '../lib/solanaChain';
import { customTokens } from '../lib/tokens';
import type { LocalToken } from './localPool';

type KnownToken = { address: SolanaAddress; decimals: number; program: SolanaAddress };

export interface TokenTable {
  byLabel: ReadonlyMap<LocalToken, KnownToken>;
  /** By the id a note carries. */
  byAsset: ReadonlyMap<bigint, { symbol: LocalToken; decimals: number }>;
}

/**
 * The tokens this browser knows on Solana: the coin, the listed ones, then those added by address or found among the
 * notes. One can be added while the balance is open, so it is asked for each time.
 */
export function tokenTable(
  chain: Pick<SolanaChain, 'tokens'>,
  native: LocalToken,
  ref: ChainRef,
): () => TokenTable {
  const listed: [LocalToken, KnownToken][] = [
    [native, { address: zeroAddress, decimals: 9, program: TOKEN_PROGRAM }],
    ...chain.tokens.map((t): [LocalToken, KnownToken] => [
      t.symbol,
      { address: t.mint, decimals: t.decimals, program: t.tokenProgram },
    ]),
  ];
  const isListed = (mint: string) => listed.some(([, t]) => t.address === mint);
  let made: { of: ReturnType<typeof customTokens>; table: TokenTable } | undefined;
  return () => {
    const added = customTokens('solana');
    if (made?.of !== added) {
      const byLabel = new Map([
        ...listed,
        ...added
          .filter((t) => t.program && !isListed(t.address))
          .map((t): [LocalToken, KnownToken] => [
            t.label,
            { address: t.address, decimals: t.decimals, program: t.program! },
          ]),
      ]);
      const byAsset = new Map(
        [...byLabel].map(([symbol, { address, decimals }]) => [
          tokenAssetId(ref, address),
          { symbol, decimals },
        ]),
      );
      made = { of: added, table: { byLabel, byAsset } };
    }
    return made.table;
  };
}
