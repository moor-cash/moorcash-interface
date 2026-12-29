import { KEY_ROOT_MESSAGE, keyRootFromSignature, keyRootFromSolanaSignature } from '@moor/shielded';
import { stringToBytes, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { toBase58 } from '@moor/shielded/solana';
import { isRootChecked, keyRootTag } from '../src/private/keyRootCheck';
import { setSealKeyForTests } from '../src/private/keyRootSession';
import { walletRoot, type Owner } from '../src/private/walletRoot';

const CHAIN = 4663;
const TEXT = stringToBytes(KEY_ROOT_MESSAGE);

async function solanaAccount() {
  const { publicKey, privateKey } = await crypto.subtle.generateKey('Ed25519', true, [
    'sign',
    'verify',
  ]);
  return {
    bytes: new Uint8Array(await crypto.subtle.exportKey('raw', publicKey)),
    sign: async (message: Uint8Array) =>
      new Uint8Array(await crypto.subtle.sign('Ed25519', privateKey, new Uint8Array(message))),
  };
}
const mine = await solanaAccount();
const SOLANA_ROOT = toHex(
  keyRootFromSolanaSignature({ wallet: mine.bytes, signature: await mine.sign(TEXT) }),
);

const signMessage = vi.fn((message: Uint8Array) => mine.sign(message));
const solana = (over: Partial<Owner> = {}): Owner =>
  ({
    kind: 'solana',
    address: toBase58(toHex(mine.bytes)),
    signMessage,
    signsAlike: false,
    ...over,
  }) as Owner;

const open = (owner: Owner, mayAsk = true) => walletRoot({ owner, rootChainId: CHAIN, mayAsk });

beforeEach(async () => {
  localStorage.clear();
  signMessage.mockClear();
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  setSealKeyForTests(() => Promise.resolve(key));
});

describe('the root of a wallet with only a Solana account', () => {
  it('comes from one signature of the text, and from this browser after that', async () => {
    const first = await open(solana());
    expect(toHex(first.root)).toBe(SOLANA_ROOT);
    expect(signMessage.mock.calls).toEqual([[TEXT]]);
    const again = await open(solana(), false);
    expect(toHex(again.root)).toBe(SOLANA_ROOT);
    expect(signMessage).toHaveBeenCalledOnce();
  });

  it('is checked with a second signature before anything is paid into it', async () => {
    const { root, isChecked, confirm } = await open(solana());
    expect(isChecked(() => false)).toBe(false);
    await confirm(() => false);
    expect(signMessage).toHaveBeenCalledTimes(2);
    expect(isRootChecked(CHAIN, solana().address, keyRootTag(root))).toBe(true);
  });

  it('is turned away when the wallet signed for another account', async () => {
    const other = await solanaAccount();
    const lying = solana({
      signMessage: (message: Uint8Array) => other.sign(message),
    });
    await expect(open(lying)).rejects.toThrow(/didn’t sign Moor’s message as it is/);
    await expect(open(solana(), false)).rejects.toThrow('Open your private balance to go on.');
  });

  it('says so when the person refuses, however the wallet words it', async () => {
    const refusing = solana({
      signMessage: () => Promise.reject(new Error('User rejected the request.')),
    });
    await expect(open(refusing)).rejects.toMatchObject({
      code: 4001,
      message: 'You rejected the signature in your wallet.',
    });
  });

  it('is kept apart from the root of an EVM wallet', async () => {
    const account = privateKeyToAccount(`0x${'11'.repeat(32)}`);
    const provider = {
      request: ({ method, params }: { method: string; params?: unknown[] }) => {
        expect(method).toBe('personal_sign');
        return account.signMessage({ message: { raw: params![0] as `0x${string}` } });
      },
    };
    const evm: Owner = { kind: 'evm', address: account.address, provider, signsAlike: true };
    const opened = await open(evm);
    const signature = await account.signMessage({ message: KEY_ROOT_MESSAGE });
    expect(toHex(opened.root)).toBe(toHex(keyRootFromSignature(signature)));
    expect(opened.isChecked(() => false)).toBe(true);
    await expect(open(solana(), false)).rejects.toThrow('Open your private balance to go on.');
  });
});
