import { UnauthorizedProviderError } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import type { Eip1193 } from '../src/lib/onchain';
import { sendFrom } from '../src/lib/walletSender';

const FIRST = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SECOND = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

/** A wallet that lets the page use `allowed`, and `after` once it has been asked to connect. */
function wallet(allowed: string[], after = allowed) {
  const asked: string[] = [];
  const provider: Eip1193 = {
    request: ({ method }) => {
      asked.push(method);
      return Promise.resolve(method === 'eth_requestAccounts' ? after : allowed);
    },
  };
  const usable = () => (asked.includes('eth_requestAccounts') ? after : allowed);
  const send = vi.fn((from: string) =>
    usable().some((a) => a.toLowerCase() === from.toLowerCase())
      ? Promise.resolve(from)
      : Promise.reject(new UnauthorizedProviderError(new Error('not authorized'))),
  );
  return { provider, asked, send };
}

describe('who sends a transaction', () => {
  it('is the connected account while the wallet allows it, whatever else it lists', async () => {
    const w = wallet([SECOND, FIRST.toLowerCase()]);
    expect(await sendFrom(w.provider, FIRST, true, w.send)).toBe(FIRST);
    expect(w.asked).toEqual(['eth_accounts']);
  });

  it('is the account the wallet is on now, for a transaction anyone can send', async () => {
    const w = wallet([SECOND]);
    expect(await sendFrom(w.provider, FIRST, true, w.send)).toBe(SECOND);
    expect(w.asked).toEqual(['eth_accounts']);
  });

  it('is asked for when the wallet no longer allows any account', async () => {
    const w = wallet([], [SECOND]);
    expect(await sendFrom(w.provider, FIRST, true, w.send)).toBe(SECOND);
  });

  it('is asked for once more when the wallet lists an account and still refuses it', async () => {
    const w = wallet([FIRST], [SECOND]);
    w.send.mockRejectedValueOnce(new UnauthorizedProviderError(new Error('not authorized')));
    expect(await sendFrom(w.provider, FIRST, true, w.send)).toBe(SECOND);
    expect(w.send).toHaveBeenCalledTimes(2);
  });

  it('is never another account for a deposit, which takes the money of whoever sends it', async () => {
    const w = wallet([SECOND]);
    await expect(sendFrom(w.provider, FIRST, false, w.send)).rejects.toThrow(
      'Your wallet is on 0x3C44…93BC. Switch it to 0x7099…79C8, then try again.',
    );
    expect(w.send).not.toHaveBeenCalled();
  });

  it('is not tried again after any other failure', async () => {
    const w = wallet([FIRST]);
    w.send.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 4001 }));
    await expect(sendFrom(w.provider, FIRST, true, w.send)).rejects.toThrow('no');
    expect(w.send).toHaveBeenCalledTimes(1);
  });
});
