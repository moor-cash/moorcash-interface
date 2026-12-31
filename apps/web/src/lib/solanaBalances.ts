import { fromBase58, solanaRpc, tokenAccountOf } from '@moor/shielded/solana';
import type { Symbol } from './market';
import { SOLANA_CHAIN } from './solanaChain';
import { customTokens } from './tokens';
import { fromUnits } from './units';

/** Where the amount sits in a token account. */
const AMOUNT_AT = 64;

/** SOL, the listed tokens and the added ones of one Solana wallet, as readBalances reads them on the other chains. */
export async function readSolanaBalances(
  address: string,
): Promise<Partial<Record<Symbol, number>>> {
  const { tokens: listed, rpcs } = SOLANA_CHAIN!;
  const tokens = [
    ...listed.map((t) => ({ ...t, label: t.symbol })),
    ...customTokens('solana')
      .filter((t) => !t.isPrivate && !listed.some(({ mint }) => mint === t.address))
      .map((t) => ({ ...t, mint: t.address, tokenProgram: t.program! })),
  ];
  const rpc = solanaRpc(rpcs);
  const owner = fromBase58(address);
  const [lamports, accounts] = await Promise.all([
    rpc.balance(owner),
    rpc.accounts(tokens.map((t) => tokenAccountOf(owner, t.mint, t.tokenProgram))),
  ]);
  const held = tokens.map(({ label, decimals }, i) => {
    const data = accounts[i]?.data;
    const units = data
      ? new DataView(data.buffer, data.byteOffset).getBigUint64(AMOUNT_AT, true)
      : 0n;
    return [label, fromUnits(units, decimals)] as const;
  });
  return { SOL: fromUnits(lamports, 9), ...Object.fromEntries(held) };
}
