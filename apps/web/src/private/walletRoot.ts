import {
  KEY_ROOT_MESSAGE,
  keyRootFromSignature,
  keyRootFromSolanaSignature,
  verifyKeyRootSignature,
} from '@moor/shielded';
import { createWalletClient, getAddress, hexToBytes, stringToBytes } from 'viem';
import { WalletSignsDifferentlyError, type Eip1193 } from '../lib/onchain';
import { walletTransport } from '../lib/walletSender';
import { isRootChecked, keyRootTag, rememberRootChecked } from './keyRootCheck';
import { loadKeyRoot, saveKeyRoot } from './keyRootSession';
import { RejectedError, isRejection, solanaRefusal } from './refusals';

/** The wallet a private balance belongs to. It signs the key message; what it pays for is the engine's business. */
export type Owner = {
  /** As the wallet writes it: 0x… or base58. */
  address: string;
  /** The wallet is known to give one message the same signature every time, so it is never asked for a second one. */
  signsAlike: boolean;
} & (
  | { kind: 'evm'; provider: Eip1193 }
  /** A wallet with only a Solana account (ADR-0070). */
  | { kind: 'solana'; signMessage: (message: Uint8Array) => Promise<Uint8Array> }
);

/** Has the wallet sign the key message, and checks that it was this account that signed. */
async function signedRoot(owner: Owner): Promise<Uint8Array> {
  if (owner.kind === 'solana') {
    // Loaded here: the engine of the other chains has no use for it.
    const { fromBase58 } = await import('@moor/shielded/solana');
    const signature = await owner.signMessage(stringToBytes(KEY_ROOT_MESSAGE)).catch((e) => {
      throw solanaRefusal(e);
    });
    try {
      return keyRootFromSolanaSignature({
        wallet: hexToBytes(fromBase58(owner.address)),
        signature,
      });
    } catch (e) {
      // Only our own text will do: around another one the wallet may write something else next time, and those keys
      // would be lost. A Ledger always puts a header of its own before the text.
      throw new Error(
        'Your wallet didn’t sign Moor’s message as it is, so it can’t open a private balance. Ledger accounts on Solana can’t do this yet.',
        { cause: e },
      );
    }
  }
  const address = getAddress(owner.address);
  const wallet = createWalletClient({
    account: address,
    transport: walletTransport(owner.provider),
  });
  const signature = await wallet.signMessage({ message: KEY_ROOT_MESSAGE });
  await verifyKeyRootSignature({ address, signature });
  return keyRootFromSignature(signature);
}

/**
 * The root every key of a wallet comes from: out of this browser's sealed copy, or from the wallet's signature. One
 * signature opens every chain (ADR-0055 K1), so a later visit, or another chain, does not ask the wallet again.
 */
export async function walletRoot({
  owner,
  rootChainId,
  mayAsk,
}: {
  owner: Owner;
  /** The chain id the root is kept under (keyRootChain.ts). */
  rootChainId: number;
  /** False opens from the sealed root only: the wallet is never asked without a press. */
  mayAsk: boolean;
}) {
  const { address: account, signsAlike } = owner;

  async function fromWallet(): Promise<Uint8Array> {
    try {
      return await signedRoot(owner);
    } catch (e) {
      if (isRejection(e)) throw new RejectedError('You rejected the signature in your wallet.');
      throw e;
    }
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
