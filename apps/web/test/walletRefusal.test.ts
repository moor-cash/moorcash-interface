import { createWalletClient, defineChain } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import type { Eip1193 } from '../src/lib/onchain';
import { senderNow, walletTransport } from '../src/lib/walletSender';
import { GasMoneyError, needGasMoney } from '../src/private/gasMoney';
import { runErrorText } from '../src/swap/inlineRun';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const OTHER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

const network = defineChain({
  id: 4663,
  name: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['http://127.0.0.1:1'] } },
});

/** A wallet that turns the transaction down with `code`, and allows no method it does not know, as Phantom does. */
const refusing = (code: number, message: string) => {
  const asked: string[] = [];
  const provider: Eip1193 = {
    request: ({ method }) => {
      asked.push(method);
      if (method === 'eth_chainId') return Promise.resolve('0x1237');
      const [c, text] =
        method === 'eth_sendTransaction'
          ? [code, message]
          : [4100, 'The requested method and/or account has not been authorized by the user.'];
      return Promise.reject(Object.assign(new Error(text), { code: c }));
    },
  };
  const send = () =>
    createWalletClient({
      account: ME,
      chain: network,
      transport: walletTransport(provider),
    }).sendTransaction({ to: OTHER, value: 0n });
  return { asked, send };
};
const refusal = (send: () => Promise<unknown>) =>
  send().then(
    () => null,
    (e: unknown) => e,
  );

describe('a transaction the wallet turns down', () => {
  it('says the wallet is short of gas money, not that it was never authorized', async () => {
    const w = refusing(-32000, 'insufficient funds for gas * price + value');
    const error = await refusal(w.send);
    expect(runErrorText(error)).toBe(
      'Your wallet does not have enough for this plus network gas. Nothing was sent.',
    );
    expect(w.asked).not.toContain('wallet_sendTransaction');
  });

  it('keeps the wallet’s own words for any other reason', async () => {
    const w = refusing(-32602, 'from should be same as current address');
    expect(runErrorText(await refusal(w.send))).toBe('from should be same as current address');
  });
});

describe('gas money', () => {
  const node = (balance: bigint, price = 20_012_000n) => ({
    getBalance: vi.fn().mockResolvedValue(balance),
    getGasPrice: vi.fn().mockResolvedValue(price),
  });
  const chain = { id: 'robinhood', name: 'Robinhood Chain', native: 'ETH' } as const;

  it('is asked for by amount and account when the wallet cannot cover the gas limit', async () => {
    const short = needGasMoney(node(29_359_227_503_513n), chain, ME, 2_256_699n);
    await expect(short).rejects.toBeInstanceOf(GasMoneyError);
    await expect(short).rejects.toThrow(
      'Your wallet 0x7099…79C8 has 0.000029 ETH, too little for network gas. Add about 0.00015 ETH on Robinhood Chain, then try again.',
    );
  });

  it('asks for more while gas is dear', async () => {
    const dear = needGasMoney(node(0n, 1_000_000_000n), chain, ME, 2_000_000n);
    await expect(dear).rejects.toThrow(
      'has 0 ETH, too little for network gas. Add about 0.006 ETH',
    );
  });

  it('is no obstacle when there is enough, or when the node does not answer', async () => {
    await expect(needGasMoney(node(10n ** 15n), chain, ME, 2_256_699n)).resolves.toBeUndefined();
    const silent = { ...node(0n), getGasPrice: vi.fn().mockRejectedValue(new Error('busy')) };
    await expect(needGasMoney(silent, chain, ME, 2_256_699n)).resolves.toBeUndefined();
  });

  it('is counted for the account that will send', async () => {
    const listing = (accounts: string[]): Eip1193 => ({ request: () => Promise.resolve(accounts) });
    expect(await senderNow(listing([OTHER, ME]), ME)).toBe(ME);
    expect(await senderNow(listing([OTHER]), ME)).toBe(OTHER);
    expect(await senderNow(listing([]), ME)).toBe(ME);
  });
});
