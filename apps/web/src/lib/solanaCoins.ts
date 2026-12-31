import {
  WRAPPED_SOL,
  fromBase58,
  isDeepEnough,
  nameAddress,
  readPools,
  readSwapMint,
  readTokenName,
  solanaRpc,
  type HeldAccount,
  type ReadAccounts,
  type SolanaAddress,
} from '@moor/shielded/solana';
import { solanaFor } from './onchain';
import { SOLANA_CHAIN } from './solanaChain';
import { coinOffer } from './solanaRelayers';
import type { FoundToken } from './tokenLookup';

type Coin = FoundToken & { address: SolanaAddress; program: SolanaAddress };

/** What the network itself says of coins, all in one request. Null for an address where there is none. */
export async function readCoins(
  rpc: { accounts: ReadAccounts },
  mints: readonly SolanaAddress[],
): Promise<(Coin | null)[]> {
  const accounts = await rpc.accounts(mints.flatMap((mint) => [mint, nameAddress(mint)]));
  return mints.map((mint, i) => coinIn(mint, accounts[2 * i] ?? null, accounts[2 * i + 1] ?? null));
}

function coinIn(
  mint: SolanaAddress,
  account: HeldAccount | null,
  beside: HeldAccount | null,
): Coin | null {
  const read = readSwapMint(mint, account);
  if (!account || !read) return null;
  const { symbol, name } = readTokenName(mint, account, beside) ?? { symbol: 'TOKEN', name: '' };
  return {
    ...{ address: mint, symbol, name, decimals: read.decimals, program: read.program },
    ...(read.isScaled ? { refused: 'scaled' } : read.keepsPart && { refused: 'keeps-part' }),
    ...(read.canFreeze && { canFreeze: true }),
    ...(read.canTakeBack && { canTakeBack: true }),
  };
}

const mintOf = (address: string) => {
  try {
    return fromBase58(address);
  } catch {
    return null;
  }
};

/**
 * The coin at an address on Solana. The relayer says where its pools are, so no other server learns who asks. What they
 * hold is read from the chain, and a coin nobody could sell again is thin.
 */
export async function lookUpCoin(
  address: string,
  rpcOverride?: string,
): Promise<FoundToken | null> {
  const mint = mintOf(address);
  if (!SOLANA_CHAIN || !mint) return null;
  if (mint === WRAPPED_SOL) return { address: mint, symbol: 'SOL', name: 'Solana', decimals: 9 };
  const listed = SOLANA_CHAIN.tokens.find((t) => t.mint === mint);
  if (listed) {
    const { symbol, name, decimals } = listed;
    return { address: mint, symbol, name, decimals };
  }
  const rpc = solanaRpc((await solanaFor(rpcOverride))!.rpcs);
  const [coin = null] = await readCoins(rpc, [mint]);
  if (!coin || coin.refused) return coin;
  const usdc = SOLANA_CHAIN.tokens[0]!;
  const { pools } = await coinOffer(mint);
  const traded = await readPools([...usdc.pools, ...pools], (asked) => rpc.accounts(asked));
  return isDeepEnough(traded, { mint, usdc: usdc.mint }) ? coin : { ...coin, refused: 'thin' };
}
