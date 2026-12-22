import { describe, expect, it } from 'vitest';

import { matchWalletChain, WalletNetworkError, type Eip1193 } from '../src/lib/onchain';

type Refusal = { code: number; data?: unknown };

/** A wallet on Ethereum that knows `known`; `refuse` answers the switch or the add with an error instead. */
function wallet({
  at = 1,
  known = [1, 4663],
  refuse = {},
  lag = 0,
}: {
  at?: number;
  known?: number[];
  refuse?: { switch?: Refusal; add?: Refusal };
  lag?: number;
}) {
  let current = at;
  let stale = 0;
  let before = at;
  const asked: string[] = [];
  const move = (id: number) => {
    before = current;
    current = id;
    stale = lag;
    return null;
  };
  const request = ({ method, params }: { method: string; params?: unknown[] }) => {
    if (method === 'eth_chainId')
      return Promise.resolve(`0x${(stale-- > 0 ? before : current).toString(16)}`);
    asked.push(method);
    const id = parseInt((params![0] as { chainId: string }).chainId, 16);
    const refusal =
      method === 'wallet_addEthereumChain'
        ? refuse.add
        : (refuse.switch ?? (known.includes(id) ? undefined : { code: 4902 }));
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- wallets reject with plain objects
    return refusal ? Promise.reject(refusal) : Promise.resolve(move(id));
  };
  return { provider: { request } as unknown as Eip1193, asked, at: () => current };
}

const match = (provider: Eip1193) =>
  matchWalletChain(provider, 'robinhood', 'Robinhood Chain', 'ETH');

describe('matchWalletChain', () => {
  it('asks nothing of a wallet already on the chain', async () => {
    const w = wallet({ at: 4663 });
    await match(w.provider);
    expect(w.asked).toEqual([]);
  });

  it('switches a wallet on another chain, even one that reports it late', async () => {
    const w = wallet({ lag: 2 });
    await match(w.provider);
    expect(w.asked).toEqual(['wallet_switchEthereumChain']);
    expect(w.at()).toBe(4663);
  });

  it('adds a chain the wallet does not know, however it says so', async () => {
    for (const refusal of [
      { code: 4902 },
      { code: -32603, data: { originalError: { code: 4902 } } },
    ]) {
      const w = wallet({ refuse: { switch: refusal } });
      await match(w.provider);
      expect(w.asked).toEqual(['wallet_switchEthereumChain', 'wallet_addEthereumChain']);
    }
  });

  it('says what to do when the wallet cannot switch or the user declines', async () => {
    const cannot = wallet({ known: [1], refuse: { add: { code: 4200 } } });
    await expect(match(cannot.provider)).rejects.toThrow(/Turn that network on/);
    const declined = wallet({ refuse: { switch: { code: 4001 } } });
    const error = await match(declined.provider).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WalletNetworkError);
    expect((error as Error).message).toBe(
      'Your wallet has to be on Robinhood Chain. Switch to it and try again.',
    );
  });
});
