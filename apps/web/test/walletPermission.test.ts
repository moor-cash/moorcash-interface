import { createWalletClient, defineChain, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';

import type { Eip1193 } from '../src/lib/onchain';
import { sendFrom, walletTransport } from '../src/lib/walletSender';
import { runErrorText } from '../src/swap/inlineRun';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const OTHER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const HASH: Hex = `0x${'ab'.repeat(32)}`;
const SIGNED: Hex = `0x${'cd'.repeat(65)}`;

const network = defineChain({
  id: 4663,
  name: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['http://127.0.0.1:1'] } },
});

const fail = (code: number, message: string) =>
  Promise.reject(Object.assign(new Error(message), { code }));

/**
 * MetaMask after a site added the network: it names the account to the site, but the network's own list is empty, so it
 * refuses to sign and send there until the permission is given again. `answer` is what the user does when asked.
 */
function metamask(
  answer: 'allows' | 'declines' | 'still refused' | 'cannot ask',
  refusal: [number, string] = [
    4100,
    'The requested account and/or method has not been authorized by the user.',
  ],
) {
  const asked: string[] = [];
  let listed: string[] = [];
  const provider: Eip1193 = {
    request: ({ method, params }) => {
      asked.push(method);
      const allowed = (account: unknown) => listed.includes(String(account).toLowerCase());
      switch (method) {
        case 'eth_chainId':
          return Promise.resolve('0x1237');
        case 'eth_accounts':
        case 'eth_requestAccounts':
          return Promise.resolve([ME.toLowerCase()]);
        case 'wallet_requestPermissions':
          expect(params).toEqual([{ eth_accounts: {} }]);
          if (answer === 'declines') return fail(4001, 'User rejected the request.');
          if (answer === 'cannot ask') return fail(-32601, 'The method does not exist.');
          if (answer === 'allows') listed = [ME.toLowerCase()];
          return Promise.resolve([{ parentCapability: 'eth_accounts' }]);
        case 'eth_sendTransaction':
          return allowed((params as [{ from: string }])[0].from)
            ? Promise.resolve(HASH)
            : fail(...refusal);
        case 'wallet_sendCalls':
          return allowed((params as [{ from: string }])[0].from)
            ? Promise.resolve({ id: '0xb1' })
            : fail(...refusal);
        case 'personal_sign':
          return allowed((params as string[])[1]) ? Promise.resolve(SIGNED) : fail(...refusal);
        default:
          return fail(4100, 'not allowed');
      }
    },
  };
  const wallet = createWalletClient({
    account: ME,
    chain: network,
    transport: walletTransport(provider),
  });
  const send = () =>
    sendFrom(provider, ME, true, (from) =>
      wallet.sendTransaction({ account: from, to: OTHER, value: 0n }),
    );
  const times = (method: string) => asked.filter((m) => m === method).length;
  return { wallet, send, times };
}
const refusal = (run: Promise<unknown>) =>
  run.then(
    () => null,
    (e: unknown) => e,
  );

describe('a wallet that lists the account but not on this network', () => {
  it('is asked for the permission once, and then sends', async () => {
    const w = metamask('allows');
    expect(await w.send()).toBe(HASH);
    expect(await w.send()).toBe(HASH);
    expect(w.times('wallet_requestPermissions')).toBe(1);
  });

  it('is asked before a signature too', async () => {
    const w = metamask('allows');
    expect(await w.wallet.signMessage({ message: 'key' })).toBe(SIGNED);
    expect(w.times('wallet_requestPermissions')).toBe(1);
  });

  it('is asked before calls sent together too', async () => {
    const w = metamask('allows');
    const calls = [{ to: OTHER, value: 0n }] as const;
    expect(await w.wallet.sendCalls({ calls })).toEqual({ id: '0xb1' });
    expect(w.times('wallet_requestPermissions')).toBe(1);
  });

  it('is asked when it puts the refusal as MetaMask’s phone app does', async () => {
    const w = metamask('allows', [-32602, 'Invalid parameters: must provide an Ethereum address.']);
    expect(await w.wallet.signMessage({ message: 'key' })).toBe(SIGNED);
  });

  it('takes a no as a no', async () => {
    const w = metamask('declines');
    expect(runErrorText(await refusal(w.send()))).toBe(
      'You said no in your wallet. Nothing was sent.',
    );
    expect(w.times('eth_sendTransaction')).toBe(1);
  });

  it('is asked once a try, and the user is told how to put it right', async () => {
    for (const answer of ['still refused', 'cannot ask'] as const) {
      const w = metamask(answer);
      expect(runErrorText(await refusal(w.send()))).toBe(
        'Your wallet won’t let this site use that account. Disconnect this site in the wallet, connect again, then try once more.',
      );
      expect(w.times('wallet_requestPermissions')).toBe(1);
    }
  });
});
