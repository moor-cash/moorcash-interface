import {
  BaseError,
  ContractFunctionRevertedError,
  createWalletClient,
  getAddress,
  type Address,
  type TransactionReceipt,
} from 'viem';

import { chainClient, type ChainTarget } from './chainClient';
import { landed } from './landed';
import { chainOf } from './market';
import { isUserRejection, matchWalletChain, WalletNetworkError, type Eip1193 } from './onchain';
import { walletTransport } from './walletSender';

/**
 * One contract call from the connected wallet: switch the wallet to the right network, dry-run the call so a refusal
 * shows in plain words before the wallet asks anything, send it, and wait for it to land. Each area (vote, relayers)
 * brings its own words for the contract's reverts.
 */

export type TxStage = 'wallet' | 'sending';

/** A refusal with copy for the user. A rejection in the wallet is not an error: the caller goes back to idle. */
export class TxError extends Error {}
export class TxRejected extends Error {}

export const NETWORK_ERROR = "Couldn't reach the network. Try again.";

export type WalletContext = {
  target: ChainTarget;
  provider: Eip1193;
  account: Address;
  rpcUrl: string;
};

export type TxRequest = {
  address: Address;
  abi: readonly unknown[];
  functionName: string;
  args: readonly unknown[];
};

/** Turns a revert into copy: `explain` gets the error name (or reason) and its args; `fallback` covers the rest. */
export type Explain = (
  name: string | undefined,
  args: readonly unknown[],
  reason?: string,
) => string;

export function readableTxError(e: unknown, explain: Explain, fallback: string): Error {
  if (e instanceof TxError || e instanceof TxRejected) return e;
  if (e instanceof WalletNetworkError) return new TxError(e.message);
  if (isUserRejection(e)) return new TxRejected('Rejected in the wallet.');
  const revert =
    e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
  if (revert instanceof ContractFunctionRevertedError) {
    return new TxError(explain(revert.data?.errorName, revert.data?.args ?? [], revert.reason));
  }
  return new TxError(
    e instanceof Error && /timeout|fetch|network/i.test(e.message) ? NETWORK_ERROR : fallback,
  );
}

async function onChain(ctx: WalletContext) {
  const want = chainOf(ctx.target.chain);
  const client = chainClient(ctx.target, ctx.rpcUrl);
  await matchWalletChain(ctx.provider, ctx.target.chain, want.name, want.native);
  const wallet = createWalletClient({
    account: getAddress(ctx.account),
    chain: client.chain,
    transport: walletTransport(ctx.provider),
  });
  return { client, wallet };
}

export async function sendTx(
  ctx: WalletContext,
  request: TxRequest,
  onStage: (s: TxStage) => void,
  explain: Explain,
  fallback: string,
): Promise<TransactionReceipt> {
  try {
    const { client, wallet } = await onChain(ctx);
    await client.simulateContract({ account: ctx.account, ...request } as never);
    onStage('wallet');
    const hash = await wallet.writeContract({
      ...request,
      account: ctx.account,
      chain: client.chain,
    } as never);
    onStage('sending');
    const receipt = await landed(client, hash, { wanted: () => true }).catch(() => {
      throw new TxError(
        'Sent from your wallet, but not confirmed yet. Check it there before you try again.',
      );
    });
    if (receipt.status !== 'success') throw new TxError(fallback);
    return receipt;
  } catch (e) {
    throw readableTxError(e, explain, fallback);
  }
}
