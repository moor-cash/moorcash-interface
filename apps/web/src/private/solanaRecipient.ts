import { SYSTEM_PROGRAM, fromBase58, isOnCurve, type SolanaRpc } from '@moor/shielded/solana';
import { SOLANA_ADDRESS_HINT } from '../lib/walletAddress';

/**
 * What is wrong with a wallet on Solana, as the chain knows it; null when money can go there. Money sent to a token or a
 * program is lost. The system program owns every wallet, and also what a wallet with several owners keeps its money in,
 * whose address has no key. A new wallet is not there yet.
 */
export async function walletProblem(rpc: SolanaRpc, to: string): Promise<string | null> {
  let address;
  try {
    address = fromBase58(to.trim());
  } catch {
    return SOLANA_ADDRESS_HINT.format;
  }
  const holder = await rpc.account(address, { offset: 0, length: 0 });
  if (holder && holder.owner !== SYSTEM_PROGRAM) return SOLANA_ADDRESS_HINT.program;
  return holder || isOnCurve(address) ? null : SOLANA_ADDRESS_HINT.notWallet;
}
