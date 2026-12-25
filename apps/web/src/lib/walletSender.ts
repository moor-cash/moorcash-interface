import { custom, getAddress, isAddressEqual, MethodNotFoundRpcError, type Address } from 'viem';

import { shortHex } from './address';
import type { Eip1193 } from './onchain';

/** The wallet will not send from the account the action needs. */
export class WrongSenderError extends Error {}

const accountsOf = async (p: Eip1193, method: 'eth_accounts' | 'eth_requestAccounts') =>
  ((await p.request({ method })) as string[] | null)?.map((a) => getAddress(a)) ?? [];

/**
 * The wallet as viem asks it. After some refusals viem asks again with wallet_sendTransaction, and a wallet that does
 * not allow that method answers "not authorized", which then hides why it refused. Told here that the method does not
 * exist, viem keeps the first answer.
 */
export const walletTransport = (p: Eip1193) =>
  custom({
    request: (args: { method: string; params?: unknown[] }) =>
      args.method === 'wallet_sendTransaction'
        ? Promise.reject(
            new MethodNotFoundRpcError(new Error('not asked'), { method: args.method }),
          )
        : p.request(args),
  });

/** The account `sendFrom` would send from now, for a transaction anyone can send. It never opens the wallet. */
export async function senderNow(p: Eip1193, account: Address): Promise<Address> {
  const allowed = await accountsOf(p, 'eth_accounts').catch(() => []);
  return allowed.some((a) => isAddressEqual(a, account)) ? account : (allowed[0] ?? account);
}

/** The wallet's own word for an account this site may not use (EIP-1193). */
const isUnauthorized = (e: unknown): boolean =>
  e instanceof Object &&
  ((e as { code?: unknown }).code === 4100 || isUnauthorized((e as { cause?: unknown }).cause));

/**
 * Sends one transaction, naming an account the wallet will send from. People change accounts inside the wallet and not
 * every wallet tells the page, so `account` may no longer be allowed here. A withdrawal, a send and a swap can come
 * from any account, since the proof alone moves the funds: with `anyone` set the wallet's current account sends them.
 */
export async function sendFrom<T>(
  p: Eip1193,
  account: Address,
  anyone: boolean,
  send: (from: Address) => Promise<T>,
): Promise<T> {
  const pick = (allowed: Address[]) => {
    if (allowed.some((a) => isAddressEqual(a, account))) return account;
    const [current] = allowed;
    if (current && anyone) return current;
    throw new WrongSenderError(
      current
        ? `Your wallet is on ${shortHex(current)}. Switch it to ${shortHex(account)}, then try again.`
        : `Connect ${shortHex(account)} in your wallet, then try again.`,
    );
  };
  const allowed = await accountsOf(p, 'eth_accounts');
  const from = pick(allowed.length > 0 ? allowed : await accountsOf(p, 'eth_requestAccounts'));
  try {
    return await send(from);
  } catch (e) {
    if (!isUnauthorized(e)) throw e;
    return send(pick(await accountsOf(p, 'eth_requestAccounts')));
  }
}
