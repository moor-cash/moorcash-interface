import '../../../packages/shielded/node_modules/fake-indexeddb/auto';
import './pageBytes';

import type * as Shielded from '@moor/shielded';
import {
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  accountKeys,
  decodePayload,
  fromBase58,
  messageOf,
  toBase58,
  tokenAccountOf,
  type SolanaAddress,
} from '@moor/shielded/solana';
import { LISTED_TOKENS } from '@moor/shielded/solana-tokens';
import { concatBytes, hexToBytes } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import recordings from '@moor/shielded/solana/recorded-pools/amm4';
import { recordedPool, written, type Recording } from '@moor/shielded/solana/recorded-pools';
import { solanaTestWallet } from '../src/dev/solanaTestWallet';
import { unanswered } from '../src/lib/keepAsking';
import { NO_SOLANA_ROUTE, TOO_LARGE } from '../src/lib/market';
import { readSolanaBalances } from '../src/lib/solanaBalances';
import { SOLANA_CHAIN } from '../src/lib/solanaChain';
import { forgetCoins, loadSolanaRelayers } from '../src/lib/solanaRelayers';
import {
  addCustomToken,
  customTokens,
  describeSolanaToken,
  removeCustomToken,
} from '../src/lib/tokens';
import { connectSolana, disconnectSolana } from '../src/lib/solanaWallet';
import type { LocalPool, LocalRelay } from '../src/private/localPool';
import { openSolanaPool } from '../src/private/solanaPool';
import { CHAIN, FakeSolanaChain, RELAYER, accounts, callsOf, mintOf } from './fakeSolanaChain';

/** Swaps of the private balance through real pools of Raydium, as mainnet had them, against a pretend chain. */

vi.mock('../src/lib/solanaChain', async () => {
  const [{ CHAIN: play }, { LISTED_TOKENS: tokens }] = await Promise.all([
    import('./fakeSolanaChain'),
    import('@moor/shielded/solana-tokens'),
  ]);
  return { SOLANA_MAINNET: 101, SOLANA_CHAIN: { ...play, tokens, exchange: null } };
});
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
  const fake = await import('./fakeSolanaChain');
  return {
    ...real,
    workerProver: () => ({ ...fake.prover, load: () => {}, terminate: () => {} }),
    workerNoteFinder: ({ keys }: { keys: Parameters<typeof real.noteFinder>[0] }) => ({
      find: real.noteFinder(keys),
      close: () => {},
    }),
  };
});

const recorded = (id: string) =>
  recordedPool((recordings as unknown as Recording[]).find((r) => r.pool.startsWith(id))!);
const solUsdc = recorded('58oQ');
const rayUsdc = recorded('6Umm');
const solUsdcAddress = '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2';
const tokenOf = (symbol: string) => LISTED_TOKENS.find((t) => t.symbol === symbol)!;
const USDC = tokenOf('USDC').mint;
const PUMP = tokenOf('PUMP').mint;
const RAY = tokenOf('RAY');
const PAYER = 'FLDdCkJxsFKAK9b5LCY7qLwZ45mLQyxwpkjqmYoWUrsR';
const SOL = 1_000_000_000n;

vi.setConfig({ testTimeout: 40_000 });
let chain: FakeSolanaChain;
const opened: LocalPool[] = [];
const progress = () => undefined;
const relay: LocalRelay = {
  order: [{ address: RELAYER }],
  confirmFeeIncrease: () => Promise.resolve(false),
};

/** The relayer keeps an account for swaps through USDC. */
function setMiddle() {
  const between = fromBase58('B7b7k3RZHtMWHUj3jDD87srQD7ae8HnnhZa4DkYBUTUt');
  const data = new Uint8Array(165);
  data.set(concatBytes([hexToBytes(USDC), hexToBytes(accounts.scratch)]));
  data[108] = 1;
  chain.others.push({ get: (a) => (a === between ? { owner: TOKEN_PROGRAM, data } : null) });
  chain.middles = { [toBase58(USDC)]: [toBase58(between)] };
}

async function holding(sol: string, table?: SolanaAddress, tokens = LISTED_TOKENS) {
  await connectSolana(solanaTestWallet);
  const pool = await openSolanaPool(
    { ...CHAIN, tokens, exchange: null, table: table ?? null },
    {
      kind: 'solana',
      address: PAYER,
      signsAlike: true,
      signMessage: () => Promise.reject(new Error('not asked')),
    },
  );
  opened.push(pool);
  await pool.deposits.deposit('SOL', sol, progress);
  await pool.sync();
  await loadSolanaRelayers();
  return pool;
}
/** Everything the quote promises, less half a percent. */
const least = (amountOut: bigint) => (amountOut * 995n) / 1_000n;

beforeEach(async () => {
  vi.stubGlobal('Worker', class {});
  localStorage.clear();
  chain = new FakeSolanaChain();
  chain.others = [solUsdc, rayUsdc];
  chain.holds.set(fromBase58(PAYER), 100n * SOL);
  vi.stubGlobal('fetch', (url: string, init?: { body?: string }) => chain.fetch(url, init));
  await loadSolanaRelayers();
});
afterEach(async () => {
  for (const pool of opened.splice(0)) pool.close();
  disconnectSolana();
  for (const { name } of await indexedDB.databases()) indexedDB.deleteDatabase(name!);
  vi.unstubAllGlobals();
});

describe('a swap of the private balance on Solana', () => {
  it('is priced by the pool and sent through the relayer with the accounts of the route', async () => {
    const pool = await holding('10');
    expect(pool.canSwap).toBe(true);
    const quote = (await pool.quoteSwap('SOL', 'USDC', '2'))!;
    expect(quote.route).toBe('Raydium');
    // At some 60 dollars per SOL that day, without the 0.2% that stay with Moor and the 0.25% of the pool.
    const perSol = Number(quote.out) / 2;
    expect(perSol).toBeGreaterThan(50);
    expect(perSol).toBeLessThan(100);

    const minOut = least(quote.amountOut);
    await pool.swap(
      { from: 'SOL', to: 'USDC', amount: '2', minOut, recipients: [] },
      progress,
      relay,
    );
    const { swap } = decodePayload(chain.relayed.at(-1)!);
    expect(swap).toMatchObject({ mintOut: USDC, minOut });
    const named = chain.posted.accounts as { address: string; writable: boolean }[];
    expect(named.map((a) => a.address)).toEqual(
      expect.arrayContaining([toBase58(accounts.scratchIn), toBase58(accounts.scratchOut)]),
    );
    expect(chain.posted).toMatchObject({
      tokenProgram: toBase58(TOKEN_PROGRAM),
      tokenProgramOut: toBase58(TOKEN_PROGRAM),
    });
    await pool.sync();
    expect(pool.balances().USDC).toBeGreaterThanOrEqual(Number(minOut) / 1e6);
  });

  it('goes through a third token where the relayer keeps an account for it, and the form says so', async () => {
    const pool = await holding('10');
    await expect(pool.quoteSwap('SOL', 'RAY', '1')).rejects.toThrow(NO_SOLANA_ROUTE);
    setMiddle();
    await loadSolanaRelayers();
    // The answer without that account is still fresh, so only a while later the form asks again.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    const quote = (await pool.quoteSwap('SOL', 'RAY', '1'))!;
    expect(quote.route).toBe('Raydium, through USDC');
    expect(quote.out).toBeGreaterThan(0);
    vi.restoreAllMocks();
  });

  it('is not begun when the price fell below what the person agreed to', async () => {
    const pool = await holding('10');
    const { amountOut } = (await pool.quoteSwap('SOL', 'USDC', '2'))!;
    // Somebody bought most of the USDC meanwhile.
    const vaults = solUsdc.addresses.filter((a) => solUsdc.get(a)!.owner === TOKEN_PROGRAM);
    const dollars = vaults.find((a) =>
      concatBytes([solUsdc.get(a)!.data.slice(0, 32)]).every((b, i) => b === hexToBytes(USDC)[i]),
    )!;
    chain.others = [solUsdc.with(dollars, written(64, [0, 0, 0, 1, 0, 0, 0, 0]))];
    const sent = chain.relayed.length;
    await expect(
      pool.swap(
        { from: 'SOL', to: 'USDC', amount: '2', minOut: least(amountOut), recipients: [] },
        progress,
        relay,
      ),
    ).rejects.toThrow('The price moved below your minimum, so nothing was swapped.');
    expect(chain.relayed).toHaveLength(sent);
    expect(pool.balances().SOL).toBe(9.985);
  });

  it('says that nothing trades a pair no pool has', async () => {
    const pool = await holding('10');
    await expect(pool.quoteSwap('SOL', 'WIF', '1')).rejects.toThrow(NO_SOLANA_ROUTE);
    expect(await pool.quoteSwap('SOL', 'SOL', '1')).toBeNull();
  });

  it('says so when a trade is too large for the pools, before it costs anybody more than 5%', async () => {
    const pool = await holding('10');
    expect((await pool.quoteSwap('SOL', 'USDC', '1000'))!.out).toBeGreaterThan(0);
    for (const amount of ['5000', '1000000', '9000000000'])
      await expect(pool.quoteSwap('SOL', 'USDC', amount)).rejects.toThrow(TOO_LARGE);
    // Too little to buy one unit of it is no question of size.
    expect(await pool.quoteSwap('SOL', 'USDC', '0.000000001')).toBeNull();
  });
});

describe('a swap the wallet sends itself', () => {
  const TABLE = fromBase58('8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR');
  const params = { from: 'SOL', to: 'RAY', amount: '1', minOut: 1n, recipients: [] };
  let sent: Uint8Array[] = [];
  /** The transaction that made the swap, whichever of the many sent. */
  const swapping = () =>
    sent.find((t) =>
      callsOf(t, chain.tables).some((c) => c.program === CHAIN.program && c.data[0] === 5),
    )!;
  beforeEach(() => {
    sent = [];
    chain.change = (method, [transaction], honest) => {
      if (method === 'sendTransaction')
        sent.push(Uint8Array.from(atob(transaction), (c) => c.charCodeAt(0)));
      return honest();
    };
  });
  const readyFor = async (table?: SolanaAddress) => {
    setMiddle();
    await loadSolanaRelayers();
    const pool = await holding('10', table);
    await pool.quoteSwap('SOL', 'RAY', '1');
    return pool;
  };

  it('goes through two pools with a table of addresses, which one transaction has no room for otherwise', async () => {
    chain.tables.set(TABLE, [...solUsdc.addresses, ...rayUsdc.addresses, TOKEN_PROGRAM]);
    const pool = await readyFor(TABLE);
    await pool.swap(params, progress);
    const swap = swapping();
    expect(messageOf(swap)[0]).toBe(0x80);
    expect(swap.length).toBeLessThanOrEqual(1_232);
    // Our own program still gets every account by its full address.
    const named = callsOf(swap, chain.tables)
      .find((c) => c.program === CHAIN.program)!
      .accounts.map((a) => a.address);
    expect(named).toEqual(
      expect.arrayContaining([accounts.scratch, ...rayUsdc.addresses.slice(0, 1)]),
    );
    expect(accountKeys(swap).length).toBeLessThan(named.length);
  });

  it('is an ordinary transaction, which every wallet knows, whenever that has room', async () => {
    chain.tables.set(TABLE, [...solUsdc.addresses, TOKEN_PROGRAM]);
    const pool = await holding('10', TABLE);
    await pool.quoteSwap('SOL', 'USDC', '1');
    await pool.swap({ ...params, to: 'USDC' }, progress);
    expect(messageOf(swapping())[0]).not.toBe(0x80);
  });

  it.each([
    ['there is no table', undefined],
    ['the table is gone', TABLE],
  ])('says that a relayer can send it when %s', async (_what, table) => {
    const pool = await readyFor(table);
    const landed = chain.landed.length;
    await expect(pool.swap(params, progress)).rejects.toThrow(
      'This swap is too long for one wallet transaction. Send it through a relayer instead.',
    );
    expect(chain.landed).toHaveLength(landed);
    expect(pool.balances().SOL).toBe(9.985);
  });
});

describe('a token the pool has never had', () => {
  const VAULT_FEE = 3_483_648n;

  it('gets its vault with the first swap that buys it, which pays the relayer for that once', async () => {
    const pool = await holding('10');
    const params = { from: 'SOL', to: 'USDC', amount: '2', minOut: 1n, recipients: [] };
    const usual = (await pool.quoteSwap('SOL', 'USDC', '2', 0.002500464))!;
    expect(usual.relayerTakes).toBe(0.002500464);
    await pool.swap(params, progress, relay);
    const { feeFromAmount } = decodePayload(chain.relayed.at(-1)!);
    await pool.sync();

    chain.vaultless.add(USDC);
    const fresh = await holding('10');
    const first = (await fresh.quoteSwap('SOL', 'USDC', '2', 0.002500464))!;
    expect(first.amountOut).toBeLessThan(usual.amountOut);
    expect(first.relayerTakes).toBeCloseTo(0.002500464 + 0.003483648, 12);
    // It is in what the relayer takes, so nothing is asked on top of it.
    expect(fresh.planSwap(params, 0.002500464).accountFee).toBe(0);
    await fresh.swap(params, progress, relay);
    const paid = decodePayload(chain.relayed.at(-1)!);
    expect(paid.feeFromAmount).toBe(feeFromAmount + VAULT_FEE);
    await fresh.sync();

    // Somebody made it meanwhile, which the press finds out.
    await fresh.quoteSwap('SOL', 'USDC', '1', 0.002500464);
    chain.vaultless.clear();
    await fresh.swap({ ...params, amount: '1' }, progress, relay);
    expect(decodePayload(chain.relayed.at(-1)!).feeFromAmount).toBe(feeFromAmount);
  });

  it('gets it with the first deposit, in the wallet’s own transaction', async () => {
    const pool = await holding('1');
    chain.vaultless.add(PUMP);
    let sent = new Uint8Array();
    chain.change = (method, [transaction], honest) => {
      if (method === 'sendTransaction')
        sent = Uint8Array.from(atob(transaction), (c) => c.charCodeAt(0));
      return honest();
    };
    await pool.deposits.deposit('PUMP', '5', progress);
    const calls = callsOf(sent).filter((c) => c.program === CHAIN.program);
    expect(calls).toHaveLength(2);
    expect([...calls[0]!.data]).toEqual([1]);
    expect(calls[0]!.accounts.map((a) => a.address)).toEqual([
      fromBase58(PAYER),
      CHAIN.pool,
      PUMP,
      accounts.vault(PUMP).vault,
      accounts.vault(PUMP).token,
      TOKEN_2022_PROGRAM,
      `0x${'00'.repeat(32)}`,
    ]);
  });
});

describe('a token of the newer token program', () => {
  it('goes in from the account that program made for the wallet', async () => {
    const pool = await holding('1');
    let sent = new Uint8Array();
    chain.change = (method, [transaction], honest) => {
      if (method === 'sendTransaction')
        sent = Uint8Array.from(atob(transaction), (c) => c.charCodeAt(0));
      return honest();
    };
    await pool.deposits.deposit('PUMP', '5', progress);
    const call = callsOf(sent).find((c) => c.program === CHAIN.program)!;
    const named = call.accounts.map((a) => a.address);
    expect(named).toContain(TOKEN_2022_PROGRAM);
    expect(named).not.toContain(TOKEN_PROGRAM);
    expect(named).toContain(tokenAccountOf(fromBase58(PAYER), PUMP, TOKEN_2022_PROGRAM));
    await pool.sync();
    expect(pool.balances().PUMP).toBeCloseTo(4.9925, 6);
  });
});

describe('a coin Moor does not list', () => {
  const others = LISTED_TOKENS.filter((t) => t !== RAY);
  const FEES = { transaction: '900000', tokenAccount: '700000', vault: '1000000' };
  const pools = RAY.pools.map(({ venue, address }) => ({ venue, address: toBase58(address) }));
  const coin = describeSolanaToken({
    ...{ address: RAY.mint, symbol: 'RAY', name: 'Raydium', decimals: 6 },
    program: RAY.tokenProgram,
  });
  const LABEL = coin.label;

  beforeEach(() => {
    setMiddle();
    chain.coins = { [RAY.base58]: { pools, fees: FEES } };
    chain.others.push(mintOf(RAY.mint, 6));
    forgetCoins();
  });
  afterEach(() => removeCustomToken('solana', RAY.mint));

  it('is swapped through the pools the relayer names, read from the chain like any other', async () => {
    const pool = await holding('10', undefined, others);
    expect(await pool.quoteSwap('SOL', 'USDC', '2')).not.toBeNull();
    expect(chain.coinsAsked).toEqual([]);

    // Added while the balance is open.
    addCustomToken('solana', coin);
    const quote = (await pool.quoteSwap('SOL', LABEL, '2'))!;
    expect(quote.route).toBe('Raydium, through USDC');
    expect(chain.coinsAsked).toEqual([RAY.base58]);
    const listed = (await (await holding('10')).quoteSwap('SOL', 'RAY', '2'))!;
    expect(quote.amountOut).toBe(listed.amountOut);

    await pool.swap(
      { from: 'SOL', to: LABEL, amount: '2', minOut: least(quote.amountOut), recipients: [] },
      progress,
      relay,
    );
    await pool.sync();
    expect(pool.balances()[LABEL]).toBeGreaterThan(0);
  });

  it('pays the relayer out of the amount like a listed one, once the form has asked for its fee', async () => {
    addCustomToken('solana', coin);
    const pool = await holding('10', undefined, others);
    await pool.deposits.deposit(LABEL, '100', progress);
    await pool.sync();
    await pool.priceRelayFee(0.002500464, LABEL, 'SOL');
    await pool.withdraw(PAYER, LABEL, '50', progress, relay);
    const paid = decodePayload(chain.relayed.at(-1)!);
    expect(paid.mint).toBe(RAY.mint);
    // This wallet has no account for it yet.
    expect(paid.feeFromAmount).toBe(1_600_000n);
    // The relayers are read again every minute, and what one asks in the coin stays known.
    await loadSolanaRelayers();
    await pool.sync();
    await pool.withdraw(PAYER, LABEL, '10', progress, relay);
    expect(decodePayload(chain.relayed.at(-1)!).feeFromAmount).toBe(1_600_000n);
  });

  it('is priced after the relayer’s fee from the first time on, and the quote says what that is', async () => {
    addCustomToken('solana', coin);
    const pool = await holding('10', undefined, others);
    const first = (await pool.quoteSwap(LABEL, 'USDC', '50', 0.002500464))!;
    expect(first.relayerTakes).toBe(0.9);
    const again = (await pool.quoteSwap(LABEL, 'USDC', '50', 0.002500464))!;
    expect(again.amountOut).toBe(first.amountOut);
    const own = (await pool.quoteSwap(LABEL, 'USDC', '50'))!;
    expect(own.relayerTakes).toBeUndefined();
    expect(own.amountOut).toBeGreaterThan(first.amountOut);
  });

  it('is asked for its name again when nobody answered the first time', async () => {
    addCustomToken('solana', coin);
    const pool = await holding('1', undefined, others);
    await pool.deposits.deposit(LABEL, '5', progress);
    await pool.sync();
    pool.close();
    removeCustomToken('solana', RAY.mint);

    let down = true;
    chain.change = (method, params, honest) => {
      if (down && method === 'getMultipleAccounts' && JSON.stringify(params).includes(RAY.base58))
        throw new Error('down');
      return honest();
    };
    const later = await holding('1', undefined, others);
    expect(customTokens('solana')).toEqual([]);
    // Nothing is said to be complete meanwhile.
    expect(later.readingOlder()).toBe(true);
    down = false;
    expect(await later.watch()).toBe(true);
    expect(later.readingOlder()).toBe(false);
    const [{ label } = coin] = customTokens('solana');
    expect(later.balances()[label]).toBeCloseTo(4.9925, 6);
    expect(await later.watch()).toBe(false);
  });

  it('stays in the history of a new browser once all of it is gone', async () => {
    addCustomToken('solana', coin);
    const pool = await holding('5', undefined, others);
    await pool.deposits.deposit(LABEL, '5', progress);
    await pool.sync();
    await pool.withdraw(PAYER, LABEL, String(pool.balances()[LABEL]), progress, null);
    await pool.sync();
    expect(pool.balances()[LABEL]).toBe(0);
    const moves = pool.transfers().length;
    pool.close();
    removeCustomToken('solana', RAY.mint);

    const later = await holding('1', undefined, others);
    expect(later.transfers().length).toBe(moves + 1);
  });

  it('is looked up along with every other coin of the pool, so nobody learns which one is held', async () => {
    addCustomToken('solana', coin);
    const pool = await holding('1', undefined, others);
    await pool.deposits.deposit(LABEL, '5', progress);
    await pool.deposits.deposit('WIF', '5', progress);
    await pool.sync();
    pool.close();
    removeCustomToken('solana', RAY.mint);

    const asked: string[][] = [];
    chain.change = (method, params, honest) => {
      if (method === 'getMultipleAccounts') asked.push(params[0] as unknown as string[]);
      return honest();
    };
    await holding(
      '1',
      undefined,
      others.filter((t) => t.symbol !== 'WIF'),
    );
    const naming = asked.filter((addresses) => addresses.includes(RAY.base58));
    expect(naming).toHaveLength(1);
    expect(naming[0]).toContain(tokenOf('WIF').base58);
  });

  it('found in a private balance, is not asked for in the wallet until it is used there', async () => {
    addCustomToken('solana', coin);
    const pool = await holding('1', undefined, others);
    await pool.deposits.deposit(LABEL, '5', progress);
    await pool.sync();
    pool.close();
    removeCustomToken('solana', RAY.mint);
    const later = await holding('1', undefined, others);
    const inWallet = toBase58(tokenAccountOf(fromBase58(PAYER), RAY.mint, RAY.tokenProgram));
    const isAsked = async () => {
      let found = false;
      chain.change = (_method, params, honest) => {
        found ||= JSON.stringify(params).includes(inWallet);
        return honest();
      };
      const listed = SOLANA_CHAIN!.tokens;
      Object.assign(SOLANA_CHAIN!, { tokens: others });
      await readSolanaBalances(PAYER);
      Object.assign(SOLANA_CHAIN!, { tokens: listed });
      return found;
    };
    const [{ label } = coin] = customTokens('solana');
    expect(await isAsked()).toBe(false);
    await later.withdraw(PAYER, label, '1', progress, relay);
    expect(await isAsked()).toBe(true);
  });

  it('leaves nothing behind when all of it is taken out', async () => {
    addCustomToken('solana', coin);
    const pool = await holding('10', undefined, others);
    for (const amount of ['5', '6', '7', '8', '9'])
      await pool.deposits.deposit(LABEL, amount, progress);
    await pool.sync();
    await pool.priceRelayFee(0.002500464, LABEL);
    const whole = pool.balances()[LABEL]!;
    // The wallet pays the network itself, and a send is paid from private SOL.
    expect(pool.spendable('withdraw', LABEL)).toBe(whole);
    expect(pool.spendable('send', LABEL, 0.002500464)).toBe(whole);
    const most = pool.spendable('withdraw', LABEL, 0.002500464);
    const { merges, ownFee } = pool.planWithdraw(LABEL, String(most), 0.002500464, PAYER);
    expect(merges).toBeGreaterThan(0);
    expect(whole - most).toBeCloseTo(ownFee!.onTop, 6);
  });

  it('waits for the relayer’s fee rather than asking for SOL when that was not read', async () => {
    addCustomToken('solana', coin);
    const pool = await holding('0.001', undefined, others);
    await pool.deposits.deposit(LABEL, '5', progress);
    await pool.sync();
    const { fetch } = globalThis;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url.includes('/tokens/') ? Promise.reject(new TypeError('down')) : fetch(url, init),
    );
    await expect(pool.priceRelayFee(0.002500464, LABEL)).rejects.toThrow();
    const plan = () => pool.planWithdraw(LABEL, '2', 0.002500464, PAYER);
    expect(plan).toThrow('Waiting for the relayer’s fee');
    // A price is asked for until somebody answers, like any other that a silent network leaves out.
    const quoted = await pool.quoteSwap('SOL', LABEL, '0.0005').catch((e: unknown) => e);
    expect(unanswered(quoted)).toBe(true);
    vi.stubGlobal('fetch', fetch);
    await pool.priceRelayFee(0.002500464, LABEL);
    expect(plan().ownFee?.fromPaid).toBeGreaterThan(0);
  });

  it('says that an amount is too small when it is less than the smallest unit', async () => {
    const pool = await holding('1', undefined, others);
    expect(() => pool.planWithdraw('SOL', '0.00000000001', 0, PAYER)).toThrow(
      'Enter a larger amount',
    );
  });

  it('has no price where the relayer finds no pool, and none that a pool of something else gives', async () => {
    addCustomToken('solana', coin);
    const pool = await holding('10', undefined, others);
    chain.coins = {};
    await expect(pool.quoteSwap('SOL', LABEL, '2')).rejects.toThrow(NO_SOLANA_ROUTE);
    chain.coins = { [RAY.base58]: { pools: [{ venue: 'amm4', address: solUsdcAddress }] } };
    forgetCoins();
    await expect(pool.quoteSwap('SOL', LABEL, '2')).rejects.toThrow(NO_SOLANA_ROUTE);
  });

  it('gets its name back in a browser that never heard of it, from the records of the pool', async () => {
    addCustomToken('solana', coin);
    const pool = await holding('1', undefined, others);
    await pool.deposits.deposit(LABEL, '5', progress);
    await pool.sync();
    pool.close();
    removeCustomToken('solana', RAY.mint);
    expect(customTokens('solana')).toEqual([]);

    // The saved scan is past the deposit by now.
    const later = await holding('1', undefined, others);
    expect(customTokens('solana').map((t) => t.address)).toEqual([RAY.mint]);
    const [{ label } = coin] = customTokens('solana');
    expect(later.balances()[label]).toBeCloseTo(4.9925, 6);
  });
});
