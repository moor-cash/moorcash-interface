import { moorFeeOf, solanaOrderKeys } from '@moor/shielded';
import {
  CANCEL_LAMPORTS,
  TOKEN_PROGRAM,
  bridgeOrderAccount,
  fromBase58,
  lookupTables,
  toBase58,
  tokenAccountOf,
} from '@moor/shielded/solana';
import { hexToBytes, type Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import cancellation from '../../../packages/shielded/test/fixtures/bridge-cancel.txt?raw';
import { SOLANA_USDC } from '../src/lib/bridge';
import { NETWORKS } from '../src/lib/onchain';
import {
  ETH,
  SOL,
  WALLET,
  asked,
  bridge,
  keys,
  resetBridge,
  sentThere,
  setup,
  testWallet,
} from './fakeBridge';

/**
 * How a swap to Solana could lose money or say too much on the app's side: a price that moved, a bridge that answers
 * badly or changes its fee, an order nobody fills, an address that is no wallet, tokens with odd decimals.
 */
const FEE = 3n * 10n ** 14n;
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';

beforeEach(resetBridge);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a price that moved', () => {
  it('is asked for again after a minute, and a worse one than agreed is refused', async () => {
    const s = setup();
    const quoted = await s.quote();
    vi.setSystemTime(Date.now() + 61_000);
    bridge.perMillion = (bridge.perMillion * 98n) / 100n;
    await expect(s.swap(quoted)).rejects.toThrow('The price moved');
    expect(s.made).toEqual([]);
  });

  it.each([
    ['less', FEE - 10n ** 14n],
    ['one wei more', FEE + 1n],
  ])('is refused also when the relayer that sends it asks %s', async (_, charged) => {
    const s = setup({ accepted: FEE, charged });
    const quoted = await s.quote(0.0003);
    bridge.perMillion = (bridge.perMillion * 97n) / 100n;
    await expect(s.swap(quoted)).rejects.toThrow('The price moved');
    expect(s.made).toEqual([]);
  });

  it('is not what a higher fee makes of it, which was agreed to on its own', async () => {
    const s = setup({ accepted: FEE, charged: 100n * FEE });
    const quoted = await s.quote(0.0003);
    await s.swap(quoted);
    expect(s.made[0]!.fee).toBe(100n * FEE);
    expect(Number(s.made[0]!.minTake) / Number(quoted.priced.minTake)).toBeCloseTo(0.97, 2);
  });

  it('counts the bridge’s own fee as it is now', async () => {
    const s = setup();
    await s.quote();
    bridge.fee *= 2n;
    expect((await s.quote()).priced.maxBridgeFee).toBe(bridge.fee);
  });

  it('signs for the share the bridge takes now and for no larger one', async () => {
    const s = setup();
    bridge.share = 7;
    await s.swap(await s.quote());
    expect(s.made[0]!.maxBridgeBps).toBe(7n);
  });
});

describe('a bad price', () => {
  it('needs a yes of its own when it loses a lot, whatever the bridge says it is worth', async () => {
    bridge.perMillion = (bridge.perMillion * 80n) / 100n;
    const s = setup();
    const quoted = await s.quote();
    expect(quoted.loss).toBeCloseTo(0.2, 2);
    // Its own word for the value would be the full price.
    expect(quoted.price! * quoted.out).toBeLessThan(2_500);
    await expect(s.swap(quoted)).rejects.toThrow('would lose about 20% of its value');
    expect(s.made).toEqual([]);
    await s.swap(quoted, { acceptedLoss: quoted.loss! });
    expect(s.made).toHaveLength(1);
  });

  it('is not covered by the yes to a smaller loss', async () => {
    bridge.perMillion = (bridge.perMillion * 80n) / 100n;
    const s = setup();
    const quoted = await s.quote();
    vi.setSystemTime(Date.now() + 61_000);
    bridge.perMillion /= 2n;
    await expect(s.swap(quoted, { acceptedLoss: quoted.loss! })).rejects.toThrow('about 60%');
    expect(s.made).toEqual([]);
  });

  it('says nothing about an ordinary one, or one nobody can value', async () => {
    const s = setup();
    expect((await s.quote()).loss).toBeLessThan(0.001);
    bridge.worth = 0;
    expect((await s.quote()).loss).toBeLessThan(0.001);
  });

  it('is what rounding makes of a small order for a token that hardly divides', async () => {
    // At 50 dollars each, 100.30 dollars buys two, and the order would ask for one.
    Object.assign(bridge, { decimals: 0, perMillion: 20_000n, worth: 50 });
    const s = setup();
    await expect(s.quote(0, '0.034485')).rejects.toThrow('Swap a larger amount');
    expect((await s.quote(0, '10')).out).toBeGreaterThan(590);
  });
});

describe('an order nobody fills', () => {
  let mine: Awaited<ReturnType<typeof testWallet>>;
  beforeEach(async () => {
    mine = await testWallet();
  });
  /** The order's key in the sample. */
  const SAMPLE_KEY = 'fd1724385aa0c75b64fb78cd602fa1d991fdebf76b13c58ed702eac835e9f618';
  /** A real cancellation from the bridge's server, made out for this order. */
  const serve = (orderKey: Hex, refundTo: string) => {
    bridge.cancelTx = `0x${cancellation
      .trim()
      .replaceAll(SAMPLE_KEY, orderKey.slice(2))
      .replaceAll(`${'00'.repeat(19)}a1`, refundTo.slice(2).toLowerCase())}`;
    const [table] = lookupTables(hexToBytes(bridge.cancelTx));
    const data = new Uint8Array(56 + 64 * 32).map((_, i) => (i < 56 ? 0 : (i % 251) + 1));
    bridge.accounts.set(table!, { owner: SOL, data });
  };
  const stuck = async (age = 301) => {
    const s = setup();
    bridge.state = 'returned';
    await s.swap(await s.quote());
    bridge.state = 'open';
    const id = s.later({ age });
    serve(solanaOrderKeys(keys.spending, s.made[0]!.salt).orderKey, id);
    return { ...s, id };
  };

  it('can be cancelled once the bridge has had its time', async () => {
    const early = await stuck(200);
    expect(await early.engine.open()).toMatchObject([{ state: 'open', overdue: false }]);
    const s = await stuck();
    expect(await s.engine.open()).toMatchObject([{ id: s.id, state: 'open', overdue: true }]);
    await s.engine.cancel(s.id, mine, () => undefined);
    const [sent] = sentThere;
    const message = sent!.subarray(1 + 64 * 2);
    const { orderKey } = solanaOrderKeys(keys.spending, s.made[0]!.salt);
    const signedBy = async (key: Hex, n: number) =>
      crypto.subtle.verify(
        'Ed25519',
        await crypto.subtle.importKey('raw', new Uint8Array(hexToBytes(key)), 'Ed25519', false, [
          'verify',
        ]),
        sent!.slice(1 + 64 * n, 65 + 64 * n),
        message.slice(),
      );
    expect(await signedBy(fromBase58(mine.address), 0)).toBe(true);
    expect(await signedBy(orderKey, 1)).toBe(true);
    expect(await s.engine.open()).toMatchObject([{ id: s.id, state: 'cancelled' }]);
  });

  it('is not signed when the bridge’s server sends something else', async () => {
    const s = await stuck();
    serve(solanaOrderKeys(keys.spending, s.made[0]!.salt).orderKey, '0x'.padEnd(42, 'e'));
    const asks = vi.spyOn(mine, 'sign');
    await expect(s.engine.cancel(s.id, mine, () => undefined)).rejects.toThrow('was not signed');
    expect(asks).not.toHaveBeenCalled();
    expect(sentThere).toEqual([]);
  });

  it('says what cancelling costs to a wallet that has less', async () => {
    const s = await stuck();
    bridge.lamports = CANCEL_LAMPORTS;
    await expect(s.engine.cancel(s.id, mine, () => undefined)).rejects.toThrow('0.037 SOL');
  });

  it('says so when it arrives in the same moment', async () => {
    const s = await stuck();
    vi.spyOn(mine, 'sign').mockImplementationOnce(() => {
      bridge.state = 'arrived';
      return Promise.resolve([new Uint8Array(10)]);
    });
    await expect(s.engine.cancel(s.id, mine, () => undefined)).rejects.toThrow('just arrived');
  });
});

describe('where the money goes', () => {
  it('is never the address of a token or a program', async () => {
    const account = toBase58(tokenAccountOf(fromBase58(WALLET), fromBase58(SOLANA_USDC.mint)));
    for (const token of [BONK, account])
      bridge.accounts.set(fromBase58(token), { owner: TOKEN_PROGRAM, data: new Uint8Array() });
    const { engine, quote, swap, made } = setup();
    expect(engine.checkWallet(SOL)).toContain('a token or a program');
    expect(engine.checkWallet(SOLANA_USDC.mint)).toContain('a token or a program');
    expect(engine.checkWallet('not an address')).not.toBeNull();
    for (const to of [BONK, account]) {
      expect(await engine.readWallet(to)).toContain('a token or a program');
      await expect(swap(await quote(), { to })).rejects.toThrow('a token or a program');
    }
    expect(made).toEqual([]);
  });

  it('is a wallet, new or used, also one that several people own together', async () => {
    const { engine } = setup();
    expect(engine.checkWallet(WALLET)).toBeNull();
    expect(await engine.readWallet(WALLET)).toBeNull();
    const shared = bridgeOrderAccount(`0x${'01'.repeat(32)}`);
    expect(await engine.readWallet(toBase58(shared))).toContain('No wallet has this address');
    const other = bridgeOrderAccount(`0x${'02'.repeat(32)}`);
    bridge.accounts.set(other, { owner: `0x${'00'.repeat(32)}`, data: new Uint8Array() });
    expect(await engine.readWallet(toBase58(other))).toBeNull();
  });
});

describe('what the bridge learns', () => {
  it('is asked for prices with two digits of the amount and no address', async () => {
    await setup().quote(0, '1.234567');
    const [url] = asked;
    expect(url!.searchParams.get('srcChainTokenInAmount')).toMatch(/^\d\d0+$/);
    expect(url!.search.toLowerCase()).not.toContain(WALLET.toLowerCase());
    expect([url!.searchParams.get('srcChainId'), url!.searchParams.get('dstChainId')]).toEqual([
      '31337',
      '7565164',
    ]);
  });

  it('is never told which orders are this visitor’s', async () => {
    const s = setup();
    await s.swap(await s.quote());
    bridge.state = 'open';
    s.later();
    await s.engine.open();
    expect(asked.map((url) => url.pathname)).toEqual(['/v1.0/dln/order/quote']);
  });
});

describe('decimals', () => {
  it('come out the same where the stablecoin has 18 of them, as on BNB Chain', async () => {
    const six = (await setup().quote()).priced;
    bridge.stableDecimals = 18;
    const eighteen = (await setup().quote()).priced;
    expect(eighteen.minStable / 10n ** 12n).toBe(six.minStable);
    expect(Number(eighteen.minTake) / Number(six.minTake)).toBeCloseTo(1, 6);
  });

  it('of the stablecoin sold on its own are not lost either', async () => {
    bridge.stableDecimals = 18;
    const { minStable, feeSale } = (await setup().quote(0, '1000', 'USDG')).priced;
    const entered = 1_000n * ETH;
    expect(minStable).toBe(entered - moorFeeOf(entered) - feeSale!.sold);
  });

  it('and addresses are those Circle, Paxos and Binance publish', () => {
    const paidIn = (id: 'ethereum' | 'base' | 'bnb' | 'robinhood') => {
      const { chainId, tokens } = NETWORKS[id];
      // As solanaOrdersAt picks it (lib/poolChains.ts): USDG where it is listed, and USDC otherwise.
      const { address, decimals } = (tokens.USDG ?? tokens.USDC)!;
      return [chainId, address, decimals];
    };
    expect(paidIn('ethereum')).toEqual([1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 6]);
    expect(paidIn('base')).toEqual([8453, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 6]);
    expect(paidIn('bnb')).toEqual([56, '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', 18]);
    expect(paidIn('robinhood')[2]).toBe(6);
  });
});
