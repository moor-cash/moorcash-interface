import { getAddress, isAddressEqual, type Address } from 'viem';

import { shortHex } from './address';
import type { Eip1193 } from './onchain';

/** The wallet will not send from the account the action needs. */
export class WrongSenderError extends Error {}

const accountsOf = async (p: Eip1193, method: 'eth_accounts' | 'eth_requestAccounts') =>
  ((await p.request({ method })) as string[] | null)?.map((a) => getAddress(a)) ?? [];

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
