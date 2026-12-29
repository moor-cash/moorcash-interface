import { messageOf, signedTransaction } from '@moor/shielded/solana';
import { concatBytes, hexToBytes, stringToBytes } from 'viem';
import type { StandardWallet } from '../lib/solanaWallet';

/**
 * Dev only, loaded through a dynamic import behind import.meta.env.DEV, so production builds never contain it. The key is
 * the hash of a name anyone can read, and scripts/solana-trial.mjs funds it: never send it anything real.
 */
const NAME = 'moor local depositor';
const account = {
  address: 'FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR',
  features: ['solana:signTransaction'],
};

/** What comes before the 32 secret bytes in an Ed25519 key written as PKCS #8, the only form browsers take. */
const PKCS8 = hexToBytes('0x302e020100300506032b657004220420');

let key: Promise<CryptoKey> | undefined;
const secretKey = async () => {
  const seed = await crypto.subtle.digest('SHA-256', new Uint8Array(stringToBytes(NAME)));
  const encoded = new Uint8Array(concatBytes([PKCS8, new Uint8Array(seed)]));
  return crypto.subtle.importKey('pkcs8', encoded, 'Ed25519', false, ['sign']);
};

/** Whether this site may see the account, kept as a real wallet does: a silent request gets nothing before the first yes. */
const ALLOWED = 'moor.dev.solana-test-wallet';

/** The Solana side of the local test wallet, by the same name: it signs without asking and is found like any other. */
export const solanaTestWallet: StandardWallet = {
  name: 'Local test wallet',
  icon: '',
  accounts: [],
  features: {
    'standard:connect': {
      connect: ({ silent } = {}) => {
        if (!silent) localStorage.setItem(ALLOWED, '1');
        return Promise.resolve({ accounts: localStorage.getItem(ALLOWED) ? [account] : [] });
      },
    },
    'standard:disconnect': {
      disconnect: () => {
        localStorage.removeItem(ALLOWED);
        return Promise.resolve();
      },
    },
    'solana:signTransaction': {
      signTransaction: (...inputs) =>
        Promise.all(
          inputs.map(async ({ transaction }) => {
            const message = new Uint8Array(messageOf(transaction));
            const signature = await crypto.subtle.sign(
              'Ed25519',
              await (key ??= secretKey()),
              message,
            );
            return { signedTransaction: signedTransaction(message, [new Uint8Array(signature)]) };
          }),
        ),
    },
  },
};
