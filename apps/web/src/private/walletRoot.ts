import { keyRootFromSignature, verifyKeyRootSignature } from '@moor/shielded';
import type { Address, Hex } from 'viem';
import { WalletSignsDifferentlyError } from '../lib/onchain';
import { isRootChecked, keyRootTag, rememberRootChecked } from './keyRootCheck';
import { loadKeyRoot, saveKeyRoot } from './keyRootSession';
import { RejectedError, isRejection } from './refusals';

/**
 * The root every key of an account comes from: out of this browser's sealed copy, or from the wallet's signature. One
 * signature opens every chain (ADR-0055 K1), so a later visit, or another chain, does not ask the wallet again.
 */
export async function walletRoot({
  account,
  rootChainId,
  sign,
  mayAsk,
  signsAlike,
}: {
  account: Address;
  /** The chain id the root is kept under (keyRootChain.ts). */
  rootChainId: number;
  /** Has the wallet sign the key message. */
  sign: () => Promise<Hex>;
  /** False opens from the sealed root only: the wallet is never asked without a press. */
  mayAsk: boolean;
  /** The wallet is known to give one message the same signature every time, so it is never asked for a second one. */
  signsAlike: boolean;
}) {
  async function fromWallet(): Promise<Uint8Array> {
    let signature: Hex;
    try {
      signature = await sign();
    } catch (e) {
      if (isRejection(e)) throw new RejectedError('You rejected the signature in your wallet.');
      throw e;
    }
    await verifyKeyRootSignature({ address: account, signature });
    return keyRootFromSignature(signature);
  }

  async function open(): Promise<Uint8Array> {
    if (!mayAsk) throw new Error('Open your private balance to go on.');
    const fresh = await fromWallet();
    await saveKeyRoot(rootChainId, account, fresh);
    return fresh;
  }

  const root = (await loadKeyRoot(rootChainId, account)) ?? (await open());
  const tag = keyRootTag(root);

  /**
   * Whether the wallet is known to rebuild these keys: it is one that always signs alike, it gave the same root twice,
   * or the keys already hold a payment.
   * Nothing hands the address out before the check, so a payment to it means an earlier signature gave this same root.
   */
  const isChecked = (hasPayments: () => boolean) => {
    if (signsAlike || isRootChecked(rootChainId, account, tag)) return true;
    if (!hasPayments()) return false;
    rememberRootChecked(rootChainId, account, tag);
    return true;
  };

  let confirming: Promise<void> | null = null;
  /** Has the wallet sign the key message a second time (ADR-0026 W1). */
  const confirm = (isClosed: () => boolean): Promise<void> => {
    confirming ??= fromWallet()
      .then((again) => {
        if (isClosed()) throw new Error('This private balance was closed.');
        if (keyRootTag(again) !== tag)
          throw new WalletSignsDifferentlyError(
            'This wallet signs differently each time, so it could not open your private balance again. Use another wallet.',
          );
        rememberRootChecked(rootChainId, account, tag);
      })
      .finally(() => {
        confirming = null;
      });
    return confirming;
  };

  return { root, isChecked, confirm };
}
