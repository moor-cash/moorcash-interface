import { messageOf, signedTransaction } from '@moor/shielded/solana';
import { concatBytes, hexToBytes, stringToBytes } from 'viem';
import type { StandardWallet } from '../lib/solanaWallet';

/**
 * Dev only, loaded through a dynamic import behind import.meta.env.DEV, so production builds never contain it. Each key is
 * the hash of a name anyone can read, and scripts/solana-local.ts funds it: never send it anything real.
 */
const FEATURES = ['solana:signTransaction', 'solana:signMessage'];

/** What comes before the 32 secret bytes in an Ed25519 key written as PKCS #8, the only form browsers take. */
const PKCS8 = hexToBytes('0x302e020100300506032b657004220420');

const secretKey = async (label: string) => {
  const seed = await crypto.subtle.digest('SHA-256', new Uint8Array(stringToBytes(label)));
  const encoded = new Uint8Array(concatBytes([PKCS8, new Uint8Array(seed)]));
  return crypto.subtle.importKey('pkcs8', encoded, 'Ed25519', false, ['sign']);
};

/** A wallet that signs without asking and is found like any other. */
function testWallet(name: string, label: string, address: string, allowed: string): StandardWallet {
  const account = { address, features: FEATURES };
  let key: Promise<CryptoKey> | undefined;
  const sign = async (bytes: Uint8Array) =>
    new Uint8Array(
      await crypto.subtle.sign('Ed25519', await (key ??= secretKey(label)), new Uint8Array(bytes)),
    );
  return {
    name,
    icon: '',
    accounts: [],
    features: {
      'standard:connect': {
        // As a real wallet does: a silent request gets nothing before the first yes.
        connect: ({ silent } = {}) => {
          if (!silent) localStorage.setItem(allowed, '1');
          return Promise.resolve({ accounts: localStorage.getItem(allowed) ? [account] : [] });
        },
      },
      'standard:disconnect': {
        disconnect: () => {
          localStorage.removeItem(allowed);
          return Promise.resolve();
        },
      },
      'solana:signTransaction': {
        signTransaction: (...inputs) =>
          Promise.all(
            inputs.map(async ({ transaction }) => {
              const message = messageOf(transaction);
              return { signedTransaction: signedTransaction(message, [await sign(message)]) };
            }),
          ),
      },
      'solana:signMessage': {
        signMessage: (...inputs) =>
          Promise.all(
            inputs.map(async ({ message }) => ({
              signedMessage: message,
              signature: await sign(message),
            })),
          ),
      },
    },
  };
}

/** The Solana side of the local test wallet, by the same name. */
export const solanaTestWallet = testWallet(
  'Local test wallet',
  'moor local depositor',
  'FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR',
  'moor.dev.solana-test-wallet',
);

/** One with nothing on the other networks. */
export const solanaOnlyTestWallet = testWallet(
  'Local Solana wallet',
  'moor local saver',
  'ChGy6uQFYxvtAunK5SPkpivUn4BR4nkj7th3fwukGET3',
  'moor.dev.solana-only-test-wallet',
);
