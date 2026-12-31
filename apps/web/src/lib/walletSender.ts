import { custom, getAddress, isAddressEqual, MethodNotFoundRpcError, type Address } from 'viem';

import { shortHex } from './address';
import { isUnauthorized, isUserRejection, type Eip1193 } from './onchain';

/** The wallet will not send from the account the action needs. */
export class WrongSenderError extends Error {}

const accountsOf = async (p: Eip1193, method: 'eth_accounts' | 'eth_requestAccounts') =>
  ((await p.request({ method })) as string[] | null)?.map((a) => getAddress(a)) ?? [];

type Request = { method: string; params?: unknown[] };

/** The account a request to sign or send names. */
const namedAccount = ({ method, params = [] }: Request): unknown =>
  method === 'eth_sendTransaction' || method === 'wallet_sendCalls'
    ? (params[0] as { from?: unknown } | undefined)?.from
    : method === 'personal_sign'
      ? params[1]
      : undefined;

/** How MetaMask refuses an account it does not list for the network; its phone app words it as a bad address. */
const refusesAccount = (e: unknown) =>
  isUnauthorized(e) || /must provide an Ethereum address/i.test((e as Error | null)?.message ?? '');

/**
 * One request to the wallet. MetaMask lists the accounts a site may use for each network apart, and the list of a
 * network the site added itself starts empty: it goes on naming the account, yet refuses to sign or send there without
 * opening a window (MetaMask/metamask-extension#47773, since 13.55). Giving the permission again fills the list, so
 * the wallet is asked for it once.
 */
async function ask(p: Eip1193, request: Request): Promise<unknown> {
  try {
    return await p.request(request);
  } catch (e) {
    const account = namedAccount(request);
    if (typeof account !== 'string' || !refusesAccount(e)) throw e;
    const allowed = await accountsOf(p, 'eth_accounts').catch(() => []);
    if (!allowed.some((a) => isAddressEqual(a, account as Address))) throw e;
    try {
      await p.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
    } catch (answer) {
      throw isUserRejection(answer) ? answer : e;
    }
    return p.request(request);
  }
}

/**
 * The wallet as viem asks it. After some refusals viem asks again with wallet_sendTransaction, and a wallet that does
 * not allow that method answers "not authorized", which then hides why it refused. Told here that the method does not
 * exist, viem keeps the first answer.
 */
export const walletTransport = (p: Eip1193) =>
  custom({
    request: (args: Request) =>
      args.method === 'wallet_sendTransaction'
        ? Promise.reject(
            new MethodNotFoundRpcError(new Error('not asked'), { method: args.method }),
          )
        : ask(p, args),
  });

/** The account `sendFrom` would send from now, for a transaction anyone can send. It never opens the wallet. */
export async function senderNow(p: Eip1193, account: Address): Promise<Address> {
  const allowed = await accountsOf(p, 'eth_accounts').catch(() => []);
  return allowed.some((a) => isAddressEqual(a, account)) ? account : (allowed[0] ?? account);
}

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
    const now = pick(await accountsOf(p, 'eth_requestAccounts'));
    if (isAddressEqual(now, from)) throw e;
    return send(now);
  }
}
