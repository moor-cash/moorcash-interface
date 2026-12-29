import { TOKEN_PROGRAM, fromBase58, solanaRpc, tokenAccountOf } from '@moor/shielded/solana';
import type { Symbol } from './market';
import { NETWORKS } from './onchain';
import { fromUnits } from './units';

/** Where the amount sits in a token account. */
const AMOUNT_AT = 64;

/** SOL and the listed tokens of one Solana wallet, as readBalances reads them on the other chains. */
export async function readSolanaBalances(
  address: string,
): Promise<Partial<Record<Symbol, number>>> {
  const { rpc: url, tokens } = NETWORKS.solana;
  const rpc = solanaRpc(url);
  const owner = fromBase58(address);
  const listed = Object.entries(tokens).flatMap(([symbol, t]) => (t ? [{ symbol, ...t }] : []));
  const [lamports, accounts] = await Promise.all([
    rpc.balance(owner),
    rpc.accounts(
      listed.map((t) => tokenAccountOf(owner, t.address as `0x${string}`, TOKEN_PROGRAM)),
    ),
  ]);
  const held = listed.map(({ symbol, decimals }, i) => {
    const data = accounts[i]?.data;
    const units = data
      ? new DataView(data.buffer, data.byteOffset).getBigUint64(AMOUNT_AT, true)
      : 0n;
    return [symbol, fromUnits(units, decimals)] as const;
  });
  return { SOL: fromUnits(lamports, 9), ...Object.fromEntries(held) };
}
