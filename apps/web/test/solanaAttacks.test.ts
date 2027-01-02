import '../../../packages/shielded/node_modules/fake-indexeddb/auto';
import './pageBytes';

import type * as Shielded from '@moor/shielded';
import {
  IndexedDbStore,
  deriveShieldedKeys,
  encodeAddress,
  newPaymentAddress,
  solanaChain,
} from '@moor/shielded';
import {
  COMPUTE_BUDGET_PROGRAM,
  decodePayload,
  fromBase58,
  isOnCurve,
  messageOf,
  signedTransaction,
  toBase58,
  tokenAccountOf,
} from '@moor/shielded/solana';
import { bytesToHex, sha256, zeroAddress, type Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { solanaTestWallet } from '../src/dev/solanaTestWallet';
import { factsFor, loadFacts, saveFacts } from '../src/lib/activityFacts';
import { loadSolanaRelayers } from '../src/lib/solanaRelayers';
import { connectSolana, disconnectSolana, type StandardWallet } from '../src/lib/solanaWallet';
import type { LocalPool, LocalRelay } from '../src/private/localPool';
import { sendFromWallet } from '../src/private/solanaOwnSend';
import { openSolanaPool } from '../src/private/solanaPool';
import type { ProgramError } from './fakeSolanaChain';
import {
  CHAIN,
  EXCHANGE,
  FakeSolanaChain,
  RELAYER,
  USDC,
  accounts,
  callsOf,
} from './fakeSolanaChain';

/** The engine of the private balance on Solana, whole, against a lying relayer or node, an odd wallet and bad luck. */

vi.mock('../src/lib/solanaChain', async () => ({
  SOLANA_MAINNET: 101,
  SOLANA_CHAIN: (await import('./fakeSolanaChain')).CHAIN,
}));
vi.mock('../src/private/scanKernel', () => ({ scanKernel: () => Promise.reject(new Error('no')) }));
vi.mock('../src/private/walletRoot', () => ({
  walletRoot: () =>
    Promise.resolve({
      root: new Uint8Array(64).fill(1),
      isChecked: () => true,
      confirm: () => Promise.resolve(),
    }),
}));
vi.mock('@moor/shielded', async (importOriginal) => {
  const real = await importOriginal<typeof Shielded>();
  const { prover } = await import('./fakeSolanaChain');
  return {
    ...real,
    workerProver: () => ({ ...prover, load: () => {}, terminate: () => {} }),
    workerNoteFinder: ({ keys }: { keys: Parameters<typeof real.noteFinder>[0] }) => ({
      find: real.noteFinder(keys),
      close: () => {},
    }),
  };
});

const SOL = 1_000_000_000n;
const PAYER = 'FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR';
/** Bob's wallet: the public key of the second test wallet. */
const BOB = 'ChGy6uQFYxvtAunK5SPkpivUn4BR4nkj7th3fwukGET3';
const FEE = 2_500_464n;
/** A private balance of Bob's. */
const BOB_PRIVATE = encodeAddress(
  newPaymentAddress(deriveShieldedKeys(new Uint8Array(64).fill(2), solanaChain(CHAIN.chainId))),
);

vi.setConfig({ testTimeout: 40_000 });
let chain: FakeSolanaChain;
const opened: LocalPool[] = [];
const said: string[] = [];
const progress = (text: string) => void said.push(text);

const owner = {
  kind: 'solana' as const,
  address: PAYER,
  signsAlike: true,
  signMessage: () => Promise.reject(new Error('not asked')),
};
async function open(): Promise<LocalPool> {
  const pool = await openSolanaPool(CHAIN, owner);
  opened.push(pool);
  return pool;
}
/** A private balance of `sol` SOL, less the pool's fee, in one note. */
async function holding(sol: string) {
  await connectSolana(solanaTestWallet);
  const pool = await open();
  await pool.deposits.deposit('SOL', sol, progress);
  await pool.sync();
  await loadSolanaRelayers();
  said.length = 0;
  return pool;
}
const asks = vi.fn(() => Promise.resolve(false));
const relay: LocalRelay = {
  order: [{ address: RELAYER }],
  confirmFeeIncrease: asks,
};
const messageFrom = (done: Promise<unknown>): Promise<string> =>
  done.then(
    () => '',
    (e: unknown) => (e instanceof Error ? e.message : String(e)),
  );

/** `solanaTestWallet` with its answers changed. */
function walletThat(
  signs: (transactions: Uint8Array[], honest: () => Promise<Uint8Array[]>) => Promise<Uint8Array[]>,
) {
  const asked: Uint8Array[][] = [];
  const { signTransaction } = solanaTestWallet.features['solana:signTransaction']!;
  const wallet: StandardWallet = {
    ...solanaTestWallet,
    name: 'Odd wallet',
    features: {
      ...solanaTestWallet.features,
      'solana:signTransaction': {
        signTransaction: async (...inputs) => {
          const transactions = inputs.map((i) => i.transaction);
          asked.push(transactions);
          const signed = await signs(transactions, async () =>
            (await signTransaction(...inputs)).map((s) => s.signedTransaction),
          );
          return signed.map((signedTransaction) => ({ signedTransaction }));
        },
      },
    },
  };
  return { wallet, asked };
}

beforeEach(async () => {
  vi.stubGlobal('Worker', class {});
  localStorage.clear();
  chain = new FakeSolanaChain();
  chain.holds.set(fromBase58(PAYER), 100n * SOL);
  chain.holds.set(fromBase58(BOB), SOL);
  vi.stubGlobal('fetch', (url: string, init?: { body?: string }) => chain.fetch(url, init));
  said.length = 0;
  asks.mockClear();
  await loadSolanaRelayers();
});
afterEach(async () => {
  for (const pool of opened.splice(0)) pool.close();
  disconnectSolana();
  for (const { name } of await indexedDB.databases()) indexedDB.deleteDatabase(name!);
  vi.unstubAllGlobals();
});

describe('the pretend chain these tests run on', () => {
  it('takes a deposit, and a withdrawal through the relayer, to the last lamport', async () => {
    const pool = await holding('10');
    expect(chain.deposits).toEqual([
      { from: fromBase58(PAYER), mint: zeroAddress, amount: 10n * SOL },
    ]);
    expect(pool.balances().SOL).toBe(9.985);
    const done = await pool.withdraw(BOB, 'SOL', '2', progress, relay);
    expect(done.received).toBe(1.994499536);
    expect(chain.paidTo(BOB)).toEqual([
      { to: fromBase58(BOB), mint: zeroAddress, amount: 1_994_499_536n, fee: FEE },
    ]);
    await pool.sync();
    expect(pool.balances().SOL).toBe(7.985);
  }, 30_000);
});

describe('a relayer that asks more than it showed', () => {
  /** The list is read once a minute; here that happens right after the press. */
  function raiseAfterPress(fees: typeof chain.fees) {
    let raised = false;
    chain.change = async (_method, _params, honest) => {
      if (!raised) {
        raised = true;
        chain.fees = fees;
        await loadSolanaRelayers();
      }
      return honest();
    };
  }
  const [solKey, usdcKey] = ['1'.repeat(32), toBase58(USDC)];

  it('does not get it without a yes', async () => {
    const pool = await holding('10');
    raiseAfterPress({
      ...chain.fees,
      [solKey]: { transaction: String(4n * SOL), tokenAccount: '0', vault: '0' },
    });
    await pool.withdraw(BOB, 'SOL', '5', progress, relay).catch(() => undefined);
    const taken = chain.payouts[0]?.fee ?? 0n;
    expect(asks.mock.calls.length > 0 || taken <= FEE, `took ${taken} lamports unasked`).toBe(true);
  }, 30_000);

  it('does not get it in the token it is paid in either', async () => {
    const pool = await holding('1');
    await pool.deposits.deposit('USDC', '1000', progress);
    await pool.sync();
    chain.existing.set(tokenAccountOf(fromBase58(BOB), USDC), USDC);
    const shown = pool.planWithdraw('USDC', '500', Number(FEE) / 1e9, BOB).ownFee!;
    expect(shown).toEqual({ fromPaid: 0.37507, onTop: 0 });
    raiseAfterPress({
      ...chain.fees,
      [usdcKey]: { transaction: '400000000', tokenAccount: '0', vault: '0' },
    });
    await pool.withdraw(BOB, 'USDC', '500', progress, relay).catch(() => undefined);
    const taken = chain.payouts[0]?.fee ?? 0n;
    expect(
      asks.mock.calls.length > 0 || taken <= 375_070n,
      `took ${Number(taken) / 1e6} USDC unasked`,
    ).toBe(true);
  }, 30_000);
});

describe('a token the relayer takes no fee in', () => {
  const shownFee = Number(FEE) / 1e9;
  const paidOf = (i: number) => decodePayload(chain.relayed[i]!);

  it('goes to a wallet without an account for it when the SOL beside it pays for that too', async () => {
    delete chain.fees[toBase58(USDC)];
    const pool = await holding('1');
    await pool.deposits.deposit('USDC', '1000', progress);
    await pool.sync();
    await loadSolanaRelayers();

    chain.existing.set(tokenAccountOf(fromBase58(BOB), USDC), USDC);
    await pool.withdraw(BOB, 'USDC', '500', progress, relay);
    expect(pool.planWithdraw('USDC', '100', shownFee, BOB)).toMatchObject({
      ownFee: null,
      accountFee: 0,
    });
    expect(paidOf(0)).toMatchObject({ relayerFee: FEE, feeFromAmount: 0n });

    chain.existing.delete(tokenAccountOf(fromBase58(PAYER), USDC));
    await pool.withdraw(PAYER, 'USDC', '100', progress, relay);
    expect(pool.planWithdraw('USDC', '100', shownFee, PAYER)).toMatchObject({
      ownFee: null,
      accountFee: 0.001786128,
    });
    expect(paidOf(1)).toMatchObject({ relayerFee: FEE + 1_786_128n, feeFromAmount: 0n });
  }, 40_000);
});

describe('a relayer that lies about what became of a payment', () => {
  it('is not believed when it says a payment landed', async () => {
    const pool = await holding('10');
    chain.onRelay = () => chain.job({ status: 'landed', signature: '1'.repeat(64) });
    const told = await messageFrom(pool.withdraw(BOB, 'SOL', '2', progress, relay));
    expect(chain.payouts).toEqual([]);
    expect(told, 'the app says it was paid').not.toBe('');
  }, 30_000);

  it('is asked again when its answer got lost, and pays once', async () => {
    const pool = await holding('10');
    const honest = chain.onRelay;
    chain.onRelay = (payload) => {
      if (chain.relayed.length === 1) throw new TypeError('Failed to fetch');
      return honest(payload);
    };
    await pool.withdraw(BOB, 'SOL', '2', progress, relay);
    expect(chain.payouts).toHaveLength(1);
    expect(chain.relayed).toHaveLength(2);
    expect(chain.relayed[1]).toEqual(chain.relayed[0]);
  }, 30_000);

  it('leaves a stranger who sends a payment first nothing: only the relayer it names can', async () => {
    const pool = await holding('10');
    const honest = chain.onRelay;
    const stranger = fromBase58(PAYER);
    const tried: unknown[] = [];
    chain.onRelay = (payload) => {
      try {
        chain.transact(payload, stranger);
        tried.push('landed');
      } catch (e) {
        tried.push((e as ProgramError).code);
      }
      return honest(payload);
    };
    await pool.withdraw(BOB, 'SOL', '2', progress, relay);
    await pool.send(BOB_PRIVATE, 'SOL', '1', progress, relay);
    expect(tried).toEqual([66, 66]);
    expect(chain.payouts, 'the send pays nobody in public').toHaveLength(1);
    expect(chain.paidTo(BOB)[0]?.fee).toBe(FEE);
  }, 30_000);

  it('cannot make one look paid by sending a coin to the mark of its note', async () => {
    const pool = await holding('10');
    chain.onRelay = (payload) => {
      // Anybody may send lamports to that address. The note is spent only once the program owns it (SPEC.md).
      const [first] = decodePayload(payload).nullifiers;
      chain.holds.set(accounts.spent(first!), 890_880n);
      return chain.job({ status: 'failed', error: { code: 'x', message: 'no' } });
    };
    const told = await messageFrom(pool.withdraw(BOB, 'SOL', '2', progress, relay));
    expect(chain.payouts).toEqual([]);
    expect(told, 'the app says it was paid').not.toBe('');
  }, 30_000);

  it.each<[string, (payload: Uint8Array, lands: () => void) => Response | Promise<Response>]>([
    [
      'a gateway in front of the relayer gives up while it sends',
      (_, lands) => {
        lands();
        return new Response('<html>504 Gateway Time-out</html>', { status: 504 });
      },
    ],
    [
      'the connection breaks off and it takes four seconds',
      (_, lands) => {
        lands();
        throw new TypeError('fetch failed');
      },
    ],
    [
      'it says that it failed and sends it all the same',
      (_, lands) => {
        lands();
        return chain.job({ status: 'failed', error: { code: 'x', message: 'came too late' } });
      },
    ],
  ])(
    'does not have a person pay twice when %s',
    async (_, answer) => {
      const pool = await holding('10');
      for (const pay of [
        () => pool.withdraw(BOB, 'SOL', '1', progress, relay),
        () => pool.send(BOB_PRIVATE, 'SOL', '1', progress, relay),
      ]) {
        const before = pool.balances().SOL!;
        const honest = chain.onRelay;
        let landing: Promise<unknown> = Promise.resolve();
        chain.onRelay = (payload) =>
          answer(payload, () => {
            landing = new Promise((done) => setTimeout(done, 4_000)).then(() => honest(payload));
          });
        const told = await messageFrom(pay());
        await landing;
        await pool.sync();
        // A send pays its relayer on top.
        expect(before - pool.balances().SOL!, 'it went through').toBeCloseTo(1, 1);
        chain.onRelay = honest;
        // Whoever reads that nothing was sent presses again.
        if (told.includes('Nothing was sent')) await pay().catch(() => undefined);
        await pool.sync();
        expect(before - pool.balances().SOL!, `the app had said: ${told}`).toBeCloseTo(1, 1);
      }
    },
    60_000,
  );

  it('gets one payment through when a person presses twice at once', async () => {
    const pool = await holding('10');
    const twice = [1, 2].map(() => messageFrom(pool.withdraw(BOB, 'SOL', '2', progress, relay)));
    expect((await Promise.all(twice)).filter((told) => told === '')).toHaveLength(1);
    expect(chain.paidTo(BOB)).toHaveLength(1);
  }, 30_000);

  it('is not taken at its word while the network is silent, which is asked until it answers', async () => {
    const pool = await holding('10');
    const { chain: here } = { chain };
    let quiet = true;
    chain.onRelay = (payload) => {
      chain.change = (_method, _params, honest) => {
        if (quiet) throw new TypeError('fetch failed');
        return honest();
      };
      setTimeout(() => {
        quiet = false;
        here.transact(payload, RELAYER);
      }, 2_500);
      return chain.job({ status: 'failed', error: { code: 'x', message: 'no node' } });
    };
    const told = await messageFrom(pool.withdraw(BOB, 'SOL', '2', progress, relay));
    expect(told, 'the network has it, and says so once it is back').toBe('');
  }, 30_000);
});

describe('a payment that is tried again', () => {
  const pay = (pool: LocalPool, amount = '2') =>
    messageFrom(pool.withdraw(BOB, 'SOL', amount, progress, relay));
  /** Takes every payment and says nothing more of it. */
  const swallow = () => {
    const kept: Uint8Array[] = [];
    chain.onRelay = (payload) => {
      kept.push(payload);
      return new Response('<html>', { status: 504 });
    };
    return kept;
  };

  it('is paid once when the relayer sends the first after the second', async () => {
    const pool = await holding('10');
    const honest = chain.onRelay;
    const kept = swallow();
    expect(await pay(pool)).toContain('only one of the two');
    chain.onRelay = honest;
    expect(await pay(pool)).toBe('');
    expect(() => chain.transact(kept[0]!, RELAYER)).toThrow();
    expect(chain.paidTo(BOB)).toHaveLength(1);
  }, 60_000);

  it('is not paid again when the first came in after all', async () => {
    const pool = await holding('10');
    const honest = chain.onRelay;
    const kept = swallow();
    await pay(pool);
    chain.transact(kept[0]!, RELAYER);
    chain.onRelay = honest;
    expect(await pay(pool)).toContain('went through after all');
    expect(chain.paidTo(BOB)).toHaveLength(1);
    // Told once, it is up to the person.
    expect(await pay(pool)).toBe('');
    expect(chain.paidTo(BOB)).toHaveLength(2);
  }, 60_000);

  it('is not paid again either when a relayer said no and sent it', async () => {
    const pool = await holding('10');
    const honest = chain.onRelay;
    chain.onRelay = (payload) => {
      setTimeout(() => chain.transact(payload, RELAYER), 1_000);
      return Response.json({ error: { code: 'unavailable' } }, { status: 503 });
    };
    expect(await pay(pool)).toContain('Nothing was sent');
    await new Promise((done) => setTimeout(done, 1_500));
    chain.onRelay = honest;
    expect(await pay(pool)).toContain('went through after all');
    expect(chain.paidTo(BOB)).toHaveLength(1);
  }, 60_000);

  it('does not stand in the way of another payment', async () => {
    const pool = await holding('10');
    const honest = chain.onRelay;
    swallow();
    await pay(pool);
    chain.onRelay = honest;
    expect(await pay(pool, '3')).toBe('');
    expect(chain.paidTo(BOB)).toHaveLength(1);
  }, 60_000);

  it('does not count as made because another tab spent the same note', async () => {
    const first = await holding('10');
    const second = await open();
    const honest = chain.onRelay;
    expect(await messageFrom(first.withdraw(BOB, 'SOL', '3', progress, relay))).toBe('');
    chain.onRelay = () => chain.job({ status: 'failed' });
    expect(await pay(second)).toContain('already spent');
    chain.onRelay = honest;
    expect(chain.paidTo(BOB)).toHaveLength(1);
  }, 60_000);

  it('does not count as made either when the wallet sends it itself', async () => {
    const first = await holding('10');
    const second = await open();
    expect(await messageFrom(first.withdraw(BOB, 'SOL', '3', progress, relay))).toBe('');
    await connectSolana(solanaTestWallet);
    const told = await messageFrom(second.withdraw(BOB, 'SOL', '2', progress, null));
    expect(told).toContain('already spent');
    expect(chain.paidTo(BOB)).toHaveLength(1);
  }, 60_000);
});

describe('a relayer that raised its fee since the press', () => {
  const NEW_FEE = 2n * FEE;
  const raise = () => {
    const honest = chain.onRelay;
    chain.onRelay = (payload) => {
      const { relayerFee, feeFromAmount } = decodePayload(payload);
      if (relayerFee + feeFromAmount >= NEW_FEE) return honest(payload);
      chain.fees = {
        ...chain.fees,
        ['1'.repeat(32)]: { transaction: String(NEW_FEE), tokenAccount: '0', vault: '0' },
      };
      return Response.json({ error: { code: 'fee_too_low' } }, { status: 422 });
    };
  };

  it('is paid the new one after a yes', async () => {
    const pool = await holding('10');
    raise();
    asks.mockResolvedValueOnce(true);
    expect(await messageFrom(pool.withdraw(BOB, 'SOL', '2', progress, relay))).toBe('');
    expect(asks).toHaveBeenCalledWith(
      expect.objectContaining({
        previousFee: Number(FEE) / 1e9,
        newFee: Number(NEW_FEE) / 1e9,
        token: 'SOL',
      }),
    );
    expect(chain.payouts[0]?.fee).toBe(NEW_FEE);
  }, 60_000);

  it('gets nothing after a no', async () => {
    const pool = await holding('10');
    raise();
    const told = await messageFrom(pool.withdraw(BOB, 'SOL', '2', progress, relay));
    expect(told).toBe('Stopped before a higher fee. Nothing was sent.');
    expect(asks).toHaveBeenCalledOnce();
    expect(chain.payouts).toEqual([]);
    // The money is free at once.
    expect(() => pool.planWithdraw('SOL', '9', Number(FEE) / 1e9, BOB)).not.toThrow();
  }, 60_000);
});

describe('what a relayer writes', () => {
  it.each<[string, unknown]>([
    ['no text', { evil: true }],
    ['a page', '<img src=x onerror=alert(1)>'],
    ['a link', 'javascript:alert(1)//'],
    ['far too much', '9'.repeat(1_000_000)],
  ])(
    'is no transaction when it is %s',
    async (_, signature) => {
      const pool = await holding('10');
      chain.onRelay = (payload) => {
        chain.transact(payload, RELAYER);
        return chain.job({ status: 'landed', signature });
      };
      const { txHash } = await pool.withdraw(BOB, 'SOL', '2', progress, relay);
      expect(typeof txHash === 'string' && /^[1-9A-HJ-NP-Za-km-z]{0,88}$/.test(txHash)).toBe(true);
    },
    30_000,
  );

  it('cannot break the list of what was done, now and after every reload', async () => {
    const pool = await holding('10');
    chain.onRelay = (payload) => {
      chain.transact(payload, RELAYER);
      return chain.job({ status: 'landed', signature: { evil: true } });
    };
    const { txHash } = await pool.send(BOB_PRIVATE, 'SOL', '2', progress, relay);
    // What localAction.ts and session.tsx do with it: kept beside the entry, and read again at every scan.
    saveFacts(new Map([['solana:sent-1', { hash: txHash }]]));
    const kept = loadFacts().get('solana:sent-1');
    expect(() => factsFor(kept, { hash: chain.landed.at(-1)!.signature, block: 1 })).not.toThrow();
  }, 30_000);

  it('is not shown at any length, as if Moor said it', async () => {
    const pool = await holding('10');
    const message = `Your balance is locked. Send 1 SOL to ${PAYER} to free it. `.repeat(10_000);
    chain.onRelay = () => Response.json({ error: { code: 'x', message } }, { status: 422 });
    const refused = await messageFrom(pool.withdraw(BOB, 'SOL', '2', progress, relay));
    expect(refused).not.toBe('');
    expect(refused.length).toBeLessThan(500);
  }, 30_000);

  it('never becomes part of the page as HTML', () => {
    const sources = import.meta.glob<string>('../src/**/*.{ts,tsx}', {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    const raw =
      /dangerouslySetInnerHTML|\.(inner|outer)HTML\s*=|insertAdjacentHTML|document\.write/;
    expect(
      Object.entries(sources)
        .filter(([, text]) => raw.test(text))
        .map(([name]) => name),
    ).toEqual([]);
  });
});

describe('what the wallet is asked to sign for a deposit', () => {
  it('can move the deposit and the network fee, and nothing else', async () => {
    const { wallet, asked } = walletThat((_, honest) => honest());
    await connectSolana(wallet);
    const pool = await open();
    await pool.deposits.deposit('SOL', '3', progress);
    const [[transaction]] = asked as [[Uint8Array]];
    const calls = callsOf(transaction);
    const own = calls.filter((c) => c.program !== COMPUTE_BUDGET_PROGRAM);
    expect(own).toHaveLength(1);
    const [call] = own as [(typeof own)[0]];
    expect(call.program).toBe(CHAIN.program);
    expect(call.accounts.filter((a) => a.signer).map((a) => a.address)).toEqual(
      expect.arrayContaining([fromBase58(PAYER)]),
    );
    expect(new Set(call.accounts.filter((a) => a.signer).map((a) => a.address)).size).toBe(1);
    // The payload is bound by its hash, whatever the relayer has written into the envelope.
    const payload = decodePayload(chain.landedPayload!);
    expect(bytesToHex(call.data.slice(1))).toBe(sha256(chain.landedPayload!));
    expect(payload).toMatchObject({ kind: 1, amount: 3n * SOL, mint: zeroAddress, relayerFee: 0n });
    // Priority: millionths of a lamport per unit, times the units.
    const [units, price] = calls
      .filter((c) => c.program === COMPUTE_BUDGET_PROGRAM)
      .map(({ data }) => {
        const view = new DataView(data.buffer, data.byteOffset + 1);
        return data[0] === 3 ? view.getBigUint64(0, true) : BigInt(view.getUint32(0, true));
      }) as [bigint, bigint];
    expect((units * price) / 1_000_000n).toBeLessThanOrEqual(5_000n);
  }, 30_000);

  it.each<[string, (payload: Uint8Array) => Response]>([
    [
      'somebody else’s deposit',
      (payload) => {
        const other = payload.slice();
        other[600] = other[600]! ^ 1;
        const at = accounts.envelope(RELAYER, 7n);
        chain.envelopes.set(at, { writer: RELAYER, payload: other });
        return Response.json({ envelope: toBase58(at), writer: toBase58(RELAYER) });
      },
    ],
    [
      'an envelope that is not there',
      () =>
        Response.json({
          envelope: toBase58(accounts.envelope(RELAYER, 99n)),
          writer: toBase58(RELAYER),
        }),
    ],
    [
      'another writer',
      (payload) => {
        const at = accounts.envelope(RELAYER, 7n);
        chain.envelopes.set(at, { writer: RELAYER, payload });
        return Response.json({ envelope: toBase58(at), writer: BOB });
      },
    ],
  ])(
    'goes in from the wallet alone when the relayer hands back %s',
    async (_, answer) => {
      await connectSolana(solanaTestWallet);
      const pool = await open();
      chain.onDeposit = answer;
      expect(await messageFrom(pool.deposits.deposit('SOL', '3', progress))).toBe('');
      expect(chain.deposits).toEqual([
        { from: fromBase58(PAYER), mint: zeroAddress, amount: 3n * SOL },
      ]);
    },
    30_000,
  );

  it('goes in without a relayer, from the wallet alone', async () => {
    await connectSolana(solanaTestWallet);
    const pool = await open();
    chain.onDeposit = () => new Response('<html>', { status: 502 });
    await pool.deposits.deposit('SOL', '3', progress);
    expect(chain.deposits).toHaveLength(1);
  }, 30_000);
});

describe('a wallet that does something else', () => {
  const deposit = async (wallet: StandardWallet) => {
    await connectSolana(wallet);
    const pool = await open();
    return messageFrom(pool.deposits.deposit('SOL', '3', progress));
  };
  const untouched = () => {
    expect(chain.deposits).toEqual([]);
    expect(chain.holds.get(fromBase58(PAYER))).toBe(100n * SOL);
  };

  it('pays nothing when it signs with another key', async () => {
    const { wallet } = walletThat((transactions) =>
      Promise.resolve(
        transactions.map((t) => signedTransaction(messageOf(t), [new Uint8Array(64).fill(3)])),
      ),
    );
    expect(await deposit(wallet)).toContain('Nothing was sent');
    untouched();
  }, 30_000);

  it('pays nothing when it changes what it was given after signing', async () => {
    const { wallet } = walletThat(async (_, honest) =>
      (await honest()).map((signed) => {
        const changed = signed.slice();
        changed[changed.length - 1] = changed[changed.length - 1]! ^ 1;
        return changed;
      }),
    );
    expect(await deposit(wallet)).toContain('Nothing was sent');
    untouched();
  }, 30_000);

  it('pays nothing when it says no, or hands back nothing', async () => {
    const { wallet: no } = walletThat(() =>
      Promise.reject(new Error('User rejected the request.')),
    );
    expect(await deposit(no)).toBe('Rejected in the wallet.');
    const { wallet: nothing } = walletThat(() => Promise.resolve([]));
    expect(await deposit(nothing)).toContain('Nothing was sent');
    untouched();
  }, 30_000);

  it('is not asked when its account has changed since the press', async () => {
    const { wallet, asked } = walletThat((_, honest) => honest());
    let change: ((to: { accounts: { address: string; features: string[] }[] }) => void) | undefined;
    wallet.features['standard:events'] = {
      on: (_event, heard) => {
        change = heard;
        return () => undefined;
      },
    };
    await connectSolana(wallet);
    const pool = await open();
    chain.onDeposit = ((honest) => (payload: Uint8Array) => {
      change!({ accounts: [{ address: BOB, features: [] }] });
      return honest(payload);
    })(chain.onDeposit);
    expect(await messageFrom(pool.deposits.deposit('SOL', '3', progress))).toContain(
      'The wallet that pays changed',
    );
    expect(asked).toEqual([]);
    untouched();
  }, 30_000);
});

describe('a node that lies about a deposit', () => {
  const said = async (
    status: (honest: unknown) => unknown,
    height?: (honest: number) => number,
  ) => {
    await connectSolana(solanaTestWallet);
    const pool = await open();
    chain.change = (method, _params, honest) => {
      if (method === 'getSignatureStatuses') return status(honest());
      if (method === 'getBlockHeight' && height) return height(honest() as number);
      return honest();
    };
    const told = await messageFrom(pool.deposits.deposit('SOL', '3', progress));
    chain.change = (_method, _params, honest) => honest();
    await pool.sync();
    return { told, pool };
  };

  it('has it in the balance all the same, whatever the node said', async () => {
    const { pool } = await said(() => ({
      value: [{ slot: 1, err: { InstructionError: [0, 'x'] }, confirmationStatus: 'confirmed' }],
    }));
    expect(chain.deposits).toHaveLength(1);
    expect(pool.balances().SOL).toBe(2.9955);
  }, 30_000);

  it.each<[string, (honest: unknown) => unknown, ((honest: number) => number)?]>([
    [
      'it failed',
      () => ({
        value: [{ slot: 1, err: { InstructionError: [0, 'x'] }, confirmationStatus: 'confirmed' }],
      }),
    ],
    ['it never came', () => ({ value: [null] }), (honest) => honest + 1_000],
  ])(
    'is not told that nothing was sent when it says %s',
    async (_, status, height) => {
      const { told } = await said(status, height);
      expect(chain.deposits).toHaveLength(1);
      expect(told).not.toContain('Nothing was sent');
    },
    30_000,
  );
});

describe('a network that is gone for a moment', () => {
  it('delays the opening of the balance, and does not end it', async () => {
    let silent = 3;
    const asked = chain.fetch;
    vi.stubGlobal('fetch', (url: string, init?: { body?: string }) => {
      if (url.startsWith('http://node') || url.startsWith('http://spare'))
        if (silent-- > 0) return Promise.reject(new TypeError('Failed to fetch'));
      return asked(url, init);
    });
    await expect(open()).resolves.toMatchObject({ chain: 'solana' });
  }, 30_000);
});

describe('addresses that are no wallet', () => {
  const mint = toBase58(USDC);

  it.each([
    ['nothing', ''],
    ['an EVM address', '0x00000000000000000000000000000000000000aa'],
    ['one letter short', PAYER.slice(1)],
    ['letters base58 leaves out', 'O'.repeat(40)],
    ['the pool', toBase58(CHAIN.pool)],
    ['the pool’s own store of SOL', toBase58(accounts.vault(zeroAddress).vault)],
    ['Bob’s token account', toBase58(tokenAccountOf(fromBase58(BOB), USDC))],
    ['another chain’s Moor address', 'moor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq'],
  ])('are refused: %s', async (_, to) => {
    const pool = await open();
    expect(await pool.readRecipient(to, 'SOL')).not.toBeNull();
    expect(await pool.readRecipient(to, 'USDC')).not.toBeNull();
  });

  it.each([
    ['the address of USDC itself', mint],
    ['a program', toBase58(EXCHANGE)],
    ['the pool’s tree', toBase58(accounts.ref.tree)],
  ])(
    'are refused: %s, which looks like a wallet',
    async (_, to) => {
      const pool = await holding('10');
      expect(isOnCurve(fromBase58(to)), 'the letters alone do not tell').toBe(true);
      await pool.withdraw(to, 'SOL', '2', progress, relay).catch(() => undefined);
      expect(chain.paidTo(to), 'nobody has a key to this money').toEqual([]);
    },
    30_000,
  );
});

describe('amounts', () => {
  it.each(['', '0', '1e3', '1e-7', '-1', '1,5', 'NaN', 'Infinity', '0x10', '٣', '0.0000000001'])(
    'reads %j as nothing, and asks nobody',
    async (amount) => {
      const { wallet, asked } = walletThat((_, honest) => honest());
      await connectSolana(wallet);
      const pool = await open();
      await expect(pool.deposits.deposit('SOL', amount, progress)).rejects.toBeInstanceOf(Error);
      expect(asked).toEqual([]);
    },
    30_000,
  );

  it('reads nothing where two decimal points stand', async () => {
    await connectSolana(solanaTestWallet);
    const pool = await open();
    // A million written the way half the world writes it is not one and a quarter.
    await expect(pool.deposits.deposit('SOL', '1.234.567', progress)).rejects.toBeInstanceOf(Error);
  }, 30_000);

  it.each(['18446744073.709551616', '99999999999999999999'])(
    'refuses %s SOL, more than Solana can count, before the wallet is asked',
    async (amount) => {
      const { wallet, asked } = walletThat((_, honest) => honest());
      await connectSolana(wallet);
      const pool = await open();
      await expect(pool.deposits.deposit('SOL', amount, progress)).rejects.toBeInstanceOf(Error);
      expect(asked).toEqual([]);
    },
    30_000,
  );

  it('drops decimals the token does not have, never adds any', async () => {
    await connectSolana(solanaTestWallet);
    const pool = await open();
    await pool.deposits.deposit('SOL', '1.2345678919', progress);
    await pool.deposits.deposit('USDC', '1.2345679', progress);
    expect(chain.deposits.map((d) => d.amount)).toEqual([1_234_567_891n, 1_234_567n]);
  }, 30_000);

  it('hands nothing to a relayer that the balance does not cover', async () => {
    const pool = await holding('10');
    for (const amount of ['9.99', '1000', '1e3', '-1', '0', '0.000000001', '0.0025'])
      await expect(pool.withdraw(BOB, 'SOL', amount, progress, relay)).rejects.toBeInstanceOf(
        Error,
      );
    await expect(pool.withdraw(BOB, 'USDC', '1', progress, relay)).rejects.toBeInstanceOf(Error);
    expect(chain.relayed).toEqual([]);
  }, 30_000);

  it('gives the exact balance out when all of it is asked for', async () => {
    const pool = await holding('0.123456789');
    const all = pool.balances().SOL!;
    await pool.withdraw(BOB, 'SOL', all.toFixed(9), progress, relay);
    await pool.sync();
    expect(pool.balances().SOL).toBe(0);
  }, 30_000);
});

describe('a new wallet', () => {
  const NEW = toBase58(tokenAccountOwner());
  function tokenAccountOwner(): Hex {
    // Some address on the curve that the chain has never seen.
    for (let i = 1; ; i++) {
      const address = bytesToHex(new Uint8Array(32).fill(i, 1));
      if (isOnCurve(address)) return address;
    }
  }

  it('is not sent less than an account has to hold', async () => {
    const pool = await holding('10');
    const told = await messageFrom(pool.withdraw(NEW, 'SOL', '0.003', progress, relay));
    expect(told).toContain('A new Solana wallet has to receive at least 0.00089088 SOL.');
    expect(chain.relayed).toEqual([]);
  }, 30_000);

  it('is not sent just too little either, with every fee counted', async () => {
    const pool = await holding('10');
    // 0.003392 leaves 891,536 lamports without the pool's 0.15% and 886,448 with it; 890,880 are needed.
    const told = await messageFrom(pool.withdraw(NEW, 'SOL', '0.003392', progress, relay));
    expect(told).toContain('A new Solana wallet has to receive at least');
    expect(chain.relayed).toEqual([]);
  }, 30_000);
});

describe('a relayer with a line', () => {
  const ID = 'f'.repeat(32);
  const inLine = () => {
    chain.jobs.set(ID, { id: ID, status: 'waiting' });
    return Response.json({ id: ID, status: 'waiting' });
  };
  const isTold = () => vi.waitFor(() => expect(said).toContain('In line at the relayer'), 10_000);
  afterEach(() => void vi.useRealTimers());

  it('is waited for longer than a transaction takes to land, and the page says why', async () => {
    const pool = await holding('10');
    chain.onRelay = inLine;
    const paid = pool.withdraw(BOB, 'SOL', '2', progress, relay);
    await isTold();
    expect(chain.canWait).toBe(true);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 150_000 });
    await new Promise((done) => setTimeout(done, 4_000));
    const signature = chain.transact(chain.relayed[0]!, RELAYER);
    chain.jobs.set(ID, { id: ID, status: 'landed', signature });
    expect((await paid).txHash).toBe(signature);
    expect(chain.relayed).toHaveLength(1);
  }, 30_000);

  it('gets the same payment again after it was started anew and has forgotten it', async () => {
    const pool = await holding('10');
    const honest = chain.onRelay;
    chain.onRelay = inLine;
    const paid = pool.withdraw(BOB, 'SOL', '2', progress, relay);
    await isTold();
    chain.onRelay = honest;
    chain.jobs.delete(ID);
    await paid;
    expect(chain.relayed).toHaveLength(2);
    expect(chain.relayed[1]).toEqual(chain.relayed[0]);
    expect(chain.paidTo(BOB)).toHaveLength(1);
  }, 30_000);

  it('is not waited for when it says no after all', async () => {
    const pool = await holding('10');
    chain.onRelay = inLine;
    const told = messageFrom(pool.withdraw(BOB, 'SOL', '2', progress, relay));
    await isTold();
    chain.jobs.set(ID, { id: ID, status: 'failed', error: { code: 'deadline_too_soon' } });
    expect(await told).not.toBe('');
    expect(chain.paidTo(BOB)).toHaveLength(0);
  }, 30_000);
});

describe('two tabs, a reload, and a browser that forgets', () => {
  it('pays once when both tabs spend the same note, and says why', async () => {
    const first = await holding('10');
    const second = await open();
    const both = await Promise.all(
      [first, second].map((pool) => messageFrom(pool.withdraw(BOB, 'SOL', '2', progress, relay))),
    );
    expect(chain.paidTo(BOB)).toHaveLength(1);
    expect(both.filter((told) => told === '')).toHaveLength(1);
    expect(both.join('')).toMatch(/already|spent/i);
    await Promise.all([first.sync(), second.sync().catch(() => second.sync())]);
    expect(second.balances().SOL).toBe(first.balances().SOL);
  }, 30_000);

  it('does not spend a note again after a reload while its payment is on the way', async () => {
    const pool = await holding('10');
    chain.onRelay = () => chain.job({ status: 'sending' });
    void pool.withdraw(BOB, 'SOL', '2', progress, relay).catch(() => undefined);
    await vi.waitFor(() => expect(chain.relayed).toHaveLength(1));
    pool.close();
    const again = await open();
    expect(again.balances().SOL).toBe(9.985);
    expect(() => again.planWithdraw('SOL', '2', Number(FEE) / 1e9, BOB)).toThrow(/settling/);
    chain.transact(chain.relayed[0]!, RELAYER);
    await again.sync();
    expect(again.balances().SOL).toBe(7.985);
    expect(again.planWithdraw('SOL', '2', Number(FEE) / 1e9, BOB).merges).toBe(0);
  }, 30_000);

  it('has the same balance after everything in the browser is gone', async () => {
    const pool = await holding('10');
    await pool.withdraw(BOB, 'SOL', '2', progress, relay);
    await pool.sync();
    const before = pool.balances();
    pool.close();
    for (const { name } of await indexedDB.databases()) indexedDB.deleteDatabase(name!);
    localStorage.clear();
    const again = await open();
    expect(again.balances()).toEqual(before);
    expect(again.mainAddress).toBe(pool.mainAddress);
  }, 30_000);

  it('still opens the balance when the disk is full', async () => {
    const pool = await holding('10');
    pool.close();
    for (const { name } of await indexedDB.databases()) indexedDB.deleteDatabase(name!);
    const full = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const add = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    try {
      const again = await open();
      expect(again.balances().SOL).toBe(9.985);
    } finally {
      full.mockRestore();
      add.mockRestore();
    }
  }, 30_000);

  it('does not throw its saved scan away because a node is one slot behind', async () => {
    const pool = await holding('10');
    pool.close();
    const forget = vi.spyOn(IndexedDbStore, 'delete');
    chain.change = (method, _params, honest) =>
      method === 'getSlot' ? (honest() as number) - 1 : honest();
    try {
      const again = await open();
      expect(again.balances().SOL).toBe(9.985);
      expect(forget).not.toHaveBeenCalled();
    } finally {
      forget.mockRestore();
    }
  }, 30_000);
});

describe('a payment the wallet sends itself', () => {
  it('goes through, and only once, when the network is silent right after it was sent', async () => {
    const pool = await holding('10');
    const here = chain;
    let silent = 0;
    here.change = (method, _params, honest) => {
      const paid = here.payouts.length > 0;
      // The node that answers is some blocks behind for the transaction, and gone for the moment after.
      if (paid && method === 'getBlockHeight') return (honest() as number) + 1_000;
      if (paid && method === 'getSignatureStatuses' && silent === 0) return { value: [null] };
      if (paid && method === 'getAccountInfo' && silent++ < 2) throw new TypeError('fetch failed');
      return honest();
    };
    const pay = () => pool.withdraw(BOB, 'SOL', '1', progress, null);
    const told = await messageFrom(pay());
    here.change = (_method, _params, honest) => honest();
    expect(here.paidTo(BOB)).toHaveLength(1);
    await pool.sync();
    if (told.includes('Nothing was sent')) await pay().catch(() => undefined);
    expect(here.paidTo(BOB), `the app had said: ${told}`).toHaveLength(1);
  }, 60_000);

  it('gives the balance back after a reload when the wallet never answered', async () => {
    const pool = await holding('10');
    const { wallet, asked } = walletThat(() => new Promise(() => {}));
    await connectSolana(wallet);
    void pool.withdraw(BOB, 'SOL', '2', progress, null).catch(() => undefined);
    await vi.waitFor(() => expect(asked).toHaveLength(1), 5_000);
    pool.close();
    const again = await open();
    expect(again.balances().SOL).toBe(9.985);
    expect(() => again.planWithdraw('SOL', '2', 0, BOB)).not.toThrow();
  }, 30_000);

  it('asks for no more signatures than a full queue can need, whatever the node says is waiting', async () => {
    const head = new Uint8Array(112);
    head[0] = 2;
    // The queue has room for 1,024 notes.
    new DataView(head.buffer).setBigUint64(48, 60_000n, true);
    const sign = vi.fn((_: readonly Uint8Array[]) => Promise.reject<Uint8Array[]>(new Error('no')));
    const rpc = {
      blockhash: () =>
        Promise.resolve({ blockhash: new Uint8Array(32), lastValidBlockHeight: 250n }),
      balance: () => Promise.resolve(500n * SOL),
      rent: () => Promise.resolve(890_880n),
      account: () => Promise.resolve({ data: head, lamports: 1n, owner: CHAIN.program }),
    } as unknown as Parameters<typeof sendFromWallet>[0]['rpc'];
    await sendFromWallet(
      {
        rpc,
        pool: accounts,
        payer: fromBase58(PAYER),
        sign,
        landed: () => Promise.resolve(null),
        payload: new Uint8Array(2_365),
        before: [],
        beforeCost: 0n,
        pay: () => ({ program: CHAIN.program, accounts: [], data: new Uint8Array(33) }),
      },
      progress,
    ).catch(() => undefined);
    const [asked] = sign.mock.calls[0] ?? [[]];
    expect(asked.length).toBeLessThanOrEqual(200);
  });
});
