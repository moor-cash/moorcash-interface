import {
  CIPHERTEXT_BYTES,
  crossingAccount,
  crossingSolanaKey,
  depositFeeOf,
  deriveShieldedKeys,
  solanaChain,
} from '@moor/shielded';
import type { NotedCrossing, PreparedTransaction } from '@moor/shielded';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  PoolAccounts,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  WRAPPED_SOL,
  decodePayload,
  encodePayload,
  fromBase58,
  messageOf,
  readMessage,
  tokenAccountOf,
} from '@moor/shielded/solana';
import type { ReadInstruction, SolanaAddress } from '@moor/shielded/solana';
import { LISTED_TOKENS } from '@moor/shielded/solana-tokens';
import { bytesToHex, getAddress, pad, slice, zeroAddress, zeroHash } from 'viem';
import type { Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import debridge from '../../../packages/shielded/test/fixtures/bridges/debridge-solana-base.json';
import mayan from '../../../packages/shielded/test/fixtures/bridges/mayan-solana-base.json';
import { bridgePrices } from '../src/lib/bridgePrices';
import type { SolanaRelayer } from '../src/lib/solanaRelayers';
import { solanaCrossings } from '../src/private/crossingSolana';
import type { Coming } from '../src/private/lastSteps';
import { playMarket } from '../src/private/solanaMarket';
import { SolanaRelayError } from '../src/private/solanaRelay';
import { solanaSponsorship } from '../src/private/solanaSponsor';

const USDC = LISTED_TOKENS[0]!.mint;
const ACCOUNTS = getAddress(pad('0xacc0', { size: 20 }));
const BASE_USDC = pad('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');
const [EXCHANGE, RELAYER, POOL, PROGRAM, TREE] = [
  'FeKSvjfnsqR68ZiqakNXZMuMqZQjE1a3Pjnjk7iNCr34',
  'B7b7k3RZHtMWHUj3jDD87srQD7ae8HnnhZa4DkYBUTUt',
  '7xDFzvdtEFAxepHToWKJjTaXwk2kZYFh4sjUsVkaQisS',
  'HfNzvJ1CZhKRGg1uWGp9sPJQeJdNoxU1CmYeUYr1dFMs',
  '5xwUhX7sJ4sJRbhScJ9getbgjp1mbBcdL4Kj83xkHw3H',
].map((a) => fromBase58(a)) as [SolanaAddress, ...SolanaAddress[]] & SolanaAddress[];
const keys = deriveShieldedKeys(new Uint8Array(64).fill(5), solanaChain(101));
const pool = new PoolAccounts({
  ...{ program: PROGRAM!, pool: POOL!, tree: TREE!, feeRecipient: RELAYER! },
});
const rentOf = (bytes: number) => 329_600n + 2_575n * BigInt(bytes);
const ACCOUNT = rentOf(165);
const someone = (seed: number) => bytesToHex(new Uint8Array(32).fill(seed));
const NO_TEXTS = Array.from({ length: 5 }, () => new Uint8Array(CIPHERTEXT_BYTES));
const u64 = ({ data }: { data: Uint8Array }, at: number) =>
  new DataView(data.buffer, data.byteOffset).getBigUint64(at, true);

/** What a transaction of a one-time key does to everybody's money, as the programs it names would do it. */
class Ledger {
  sol = new Map<SolanaAddress, bigint>();
  /** By token account. */
  coins = new Map<SolanaAddress, bigint>();
  pooled: [SolanaAddress, bigint][] = [];
  taken = new Set<string>();
  ran: string[][] = [];

  add(where: Map<SolanaAddress, bigint>, to: SolanaAddress, amount: bigint) {
    const now = (where.get(to) ?? 0n) + amount;
    if (now < 0n) throw new SolanaRelayError('simulation_failed', 'too little', '1');
    where.set(to, now);
  }
  open(account: SolanaAddress, payer: SolanaAddress) {
    if (this.coins.has(account)) return;
    this.add(this.sol, payer, -ACCOUNT);
    this.coins.set(account, 0n);
  }
  run(transaction: Uint8Array) {
    const before = [new Map(this.sol), new Map(this.coins)] as const;
    const { signers, limits, instructions } = readMessage(messageOf(transaction));
    try {
      this.add(this.sol, signers[0]!, -10_000n - (limits.priorityFee ?? 0n));
      this.ran.push(instructions.map((i) => this.apply(i)));
      this.assertRent();
    } catch (e) {
      [this.sol, this.coins] = before;
      throw e;
    }
  }
  /** An account may end with nothing, but not with less than its rent. */
  private assertRent() {
    for (const amount of this.sol.values())
      if (amount > 0n && amount < rentOf(0))
        throw new SolanaRelayError('simulation_failed', 'insufficient funds for rent');
  }
  private apply(instruction: ReadInstruction): string {
    const { program, data, accounts } = instruction;
    const at = (i: number) => accounts[i]!.address;
    const tag = data[0];
    if (program === SYSTEM_PROGRAM && tag === 4) return 'nonce';
    if (program === SYSTEM_PROGRAM) {
      this.add(this.sol, at(0), -u64(instruction, 4));
      // SOL sent to a token account is the coin once it is counted.
      if (this.coins.has(at(1))) this.add(this.coins, at(1), u64(instruction, 4));
      else this.add(this.sol, at(1), u64(instruction, 4));
      return 'sol';
    }
    if (program === ASSOCIATED_TOKEN_PROGRAM) {
      this.open(at(1), at(0));
      return 'open';
    }
    if (program === TOKEN_PROGRAM && tag === 17) return 'count';
    if (program === TOKEN_PROGRAM && tag === 9) {
      if (this.coins.get(at(0)) !== 0n) throw new SolanaRelayError('simulation_failed', 'full');
      this.coins.delete(at(0));
      this.add(this.sol, at(1), ACCOUNT);
      return 'close';
    }
    if (program === TOKEN_PROGRAM) {
      const to = tag === 12 ? 2 : 1;
      this.add(this.coins, at(0), -u64(instruction, 1));
      this.add(this.coins, at(to), u64(instruction, 1));
      return 'pay';
    }
    if (program === EXCHANGE) {
      this.add(this.coins, at(1), -u64(instruction, 1));
      this.add(this.coins, at(2), u64(instruction, 9));
      return 'sell';
    }
    if (program === PROGRAM) return this.intoThePool(instruction, at);
    const isDebridge = program === fromBase58('src5qyZHqTqecJV4aY6Cb6zDZLMDzrDKKezs22MPHr4');
    if (isDebridge) this.add(this.coins, at(5), -u64(instruction, 8));
    // Either of them opens its accounts with what the key was lent for that.
    this.sol.delete(at(isDebridge ? 0 : 1));
    return isDebridge ? 'debridge' : 'mayan';
  }
  private intoThePool({ data, accounts }: ReadInstruction, at: (i: number) => SolanaAddress) {
    if (accounts.length === 7) {
      this.add(this.sol, at(0), -rentOf(152) - ACCOUNT);
      return 'vault';
    }
    const { mint, amount } = decodePayload(data.slice(1));
    this.add(this.sol, at(0), -3n * rentOf(0));
    if (mint === zeroAddress) this.add(this.sol, at(0), -amount);
    else this.add(this.coins, tokenAccountOf(at(0), mint), -amount);
    this.pooled.push([mint, amount]);
    this.taken.add(bytesToHex(data.slice(1)));
    return 'pool';
  }
  held(owner: SolanaAddress, mint: SolanaAddress) {
    return mint === zeroAddress
      ? (this.sol.get(owner) ?? 0n)
      : (this.coins.get(tokenAccountOf(owner, mint)) ?? 0n);
  }
  /** Nothing at all is left behind at a key. */
  isEmpty(owner: SolanaAddress) {
    return (
      this.held(owner, zeroAddress) === 0n &&
      [USDC, WRAPPED_SOL].every((mint) => !this.coins.has(tokenAccountOf(owner, mint)))
    );
  }
}

/** As the relayer has it: 60 USDC for one SOL, and a fifth on top. */
const PER_SOL = new Map<SolanaAddress, bigint>([
  [USDC, 72_000_000n],
  [zeroAddress, 1_200_000_000n],
]);
const FEE = 100_000n;

let ledger: Ledger;
let refusals: (Error | null)[];
/** The relayer takes a step, and its answer is lost. */
let mumbles: boolean;
let transfers: object[];
let answers: Record<string, unknown>;
let withoutVault: Set<SolanaAddress>;
let sponsor: SolanaRelayer['sponsor'];
let withdrawn: NotedCrossing[];
/** What the relayer lent nonces for, what it keeps, and how long its deposits are good. */
let lentFor: object[];
let kept: { transaction: Uint8Array; nonce: SolanaAddress; waitsFor: object }[];
let validFor: (bigint | undefined)[];
let status: 'waiting' | 'landed';
const inAnHour = <T>(answer: T, was: string): T =>
  JSON.parse(
    JSON.stringify(answer).replaceAll(was, String(Math.floor(Date.now() / 1_000) + 3_600)),
  ) as T;

const relay = {
  sponsor: (transaction: Uint8Array) => {
    const refusal = refusals.shift();
    if (refusal) return Promise.reject(refusal);
    try {
      ledger.run(transaction);
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
    return Promise.resolve({ id: 'a'.repeat(32), status: 'landed' as const });
  },
  job: (id: string) => Promise.resolve({ id, status }),
  lend: (swap: object) => {
    const refusal = refusals.shift();
    if (refusal) return Promise.reject(refusal);
    lentFor.push(swap);
    return Promise.resolve({ nonce: someone(lentFor.length), value: new Uint8Array(32).fill(5) });
  },
  keep: (transaction: Uint8Array, nonce: SolanaAddress, waitsFor: object) => {
    kept.push({ transaction, nonce, waitsFor });
    if (mumbles) return Promise.reject(new Error('no answer'));
    return Promise.resolve('b'.repeat(31) + String(kept.length));
  },
};
const rpc = {
  rent: (bytes: number) => Promise.resolve(rentOf(bytes)),
  blockhash: () => Promise.resolve({ blockhash: new Uint8Array(32), lastValidBlockHeight: 9n }),
  accounts: (addresses: readonly SolanaAddress[]) =>
    Promise.resolve(
      addresses.map((a) => {
        const coins = ledger.coins.get(a);
        if (coins === undefined)
          return ledger.sol.has(a)
            ? { lamports: ledger.sol.get(a)!, data: new Uint8Array() }
            : null;
        const data = new Uint8Array(165);
        new DataView(data.buffer).setBigUint64(64, coins, true);
        return { lamports: ACCOUNT, data };
      }),
    ),
} as never;

const engine = () =>
  solanaCrossings({
    at: { accounts: ACCOUNTS, stable: USDC, prices: 'https://quotes.example' },
    ...{ pool, keys, rpc, scanner: { transfers: () => transfers } as never },
    market: playMarket({ program: EXCHANGE, usdcPerSol: 60 }, pool, USDC),
    prices: bridgePrices('https://quotes.example'),
    sponsorship: solanaSponsorship({
      ...{ rpc, pollMs: 1, landedMs: 60, settleMs: 5 },
      payers: () => {
        const one = { address: RELAYER!, relay, sponsor };
        return Promise.resolve([one as never]);
      },
    }),
    usd: (token) => (token === 'SOL' ? 60 : token === 'USDC' ? 1 : null),
    coin: (token) =>
      token === 'SOL' ? { mint: zeroAddress, decimals: 9 } : { mint: USDC, decimals: 6 },
    tokenOf: (mint) => (mint === zeroAddress ? 'SOL' : mint === USDC ? 'USDC' : null),
    needsVault: (mint) => Promise.resolve(withoutVault.has(mint)),
    vaultRent: () => Promise.resolve(rentOf(152) + ACCOUNT),
    withdraw: ({ token, amount, crossing, key }) => {
      withdrawn.push(crossing);
      if (token === 'SOL') ledger.add(ledger.sol, key, amount - FEE);
      else ledger.coins.set(tokenAccountOf(key, USDC), amount - FEE);
      return Promise.resolve({ txHash: 'withdrawal', relayer: null, proofSeconds: 1, proofs: 1 });
    },
    received: (_, amount) => amount - FEE,
    deposit: ({ token, amount, validFor: seconds }) => {
      validFor.push(seconds);
      const payload = encodePayload({
        ...{ proof: new Uint8Array(192), root: 1n, nullifiers: [1n, 2n, 3n] },
        ...{
          commitments: [4n, 5n, 6n, 7n, 8n],
          assocRoot: 7n,
          recipient: zeroAddress,
          mint: token,
        },
        ...{ kind: 1, amount, relayerFee: 0n, refund: 0n, deadline: 9n, feeFromAmount: 0n },
        ...{ moorFee: depositFeeOf(amount), ciphertexts: NO_TEXTS },
      } as never);
      return Promise.resolve({
        ...{ data: bytesToHex(payload), fees: { moorFee: depositFeeOf(amount) } },
      } as PreparedTransaction);
    },
    landed: ({ data }) => Promise.resolve(ledger.taken.has(data) ? 'deposit' : null),
  });

const wish = { take: BASE_USDC, takeDecimals: 6, slippage: 0.005 };
const to = { chain: 8453, take: BASE_USDC, takeDecimals: 6 };
const progress = () => undefined;
const AMOUNT = 100_500_000n;
const byRelayer = { order: [], confirmFeeIncrease: () => Promise.resolve(true) };
const swap = async (token: 'SOL' | 'USDC', amount: bigint, receiver?: Hex) => {
  const own = engine();
  const agreed = (await own.quote({ ...wish, token, amount, toChain: 8453 }, FEE))!;
  const left = await own.leave(
    { token, amount, agreed, slippage: 0.005, to: { ...to, ...(receiver && { receiver }) } },
    progress,
    byRelayer,
  );
  const { key } = crossingSolanaKey(keys.spending, left.crossing.salt, 'departure');
  return { agreed, left, key };
};

beforeEach(() => {
  ledger = new Ledger();
  ledger.sol.set(RELAYER!, 10n ** 9n);
  ledger.coins.set(tokenAccountOf(RELAYER!, USDC), 0n);
  [refusals, transfers, withdrawn, withoutVault] = [[], [], [], new Set()];
  mumbles = false;
  [lentFor, kept, validFor, status] = [[], [], [], 'landed'];
  sponsor = { perSol: PER_SOL, priorityFee: 14_000n };
  answers = { mayan: inAnHour(mayan.answer, '1798794025'), debridge: debridge.answer };
  vi.stubGlobal('fetch', () =>
    Promise.resolve(
      new Response(
        [
          { asked: { sender: fromBase58(mayan.sender), receiver: pad(mayan.receiver as Hex) } },
          ...Object.entries(answers).map(([bridge, answer]) => ({ bridge, answer })),
        ]
          .map((line) => `${JSON.stringify(line)}\n`)
          .join(''),
      ),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

/** What the relayer has more than before, its coins at the price of the day. */
const earned = () =>
  ledger.held(RELAYER!, zeroAddress) -
  10n ** 9n +
  (ledger.held(RELAYER!, USDC) * 10n ** 9n) / 60_000_000n;

describe('leaving Solana for another chain', () => {
  it('takes a dollar coin to the bridge that leaves the most, and leaves nothing behind', async () => {
    const { agreed, left, key } = await swap('USDC', AMOUNT);
    expect(agreed.bridge).toBe('mayan');
    expect(ledger.ran.map((steps) => steps.join())).toEqual(['pay,open,sol,pay,mayan,close']);
    // To the last unit, which the price rounds down once more.
    expect(left.arrives - agreed.arrives).toBeLessThanOrEqual(1n);
    expect(left.least).toBeGreaterThanOrEqual(agreed.least);
    expect(ledger.isEmpty(key)).toBe(true);
    expect(earned()).toBeGreaterThanOrEqual(0n);
  });

  it('sells SOL first, all of it', async () => {
    const { agreed, left, key } = await swap('SOL', 1_700_000_000n);
    expect(ledger.ran[0]!.join()).toBe('open,open,sol,count,sell,pay,pay,close');
    expect(ledger.ran).toHaveLength(2);
    expect(left.arrives).toBeGreaterThanOrEqual(agreed.least);
    expect(left.arrives).toBeGreaterThan(100_000_000n);
    expect(ledger.isEmpty(key)).toBe(true);
    expect(earned()).toBeGreaterThanOrEqual(0n);
  });

  it('counts what a bridge has lent to it: the fixed part, and the accounts it opens', async () => {
    delete answers.mayan;
    const { agreed, left, key } = await swap('USDC', AMOUNT);
    expect(agreed.bridge).toBe('debridge');
    // 0.015 SOL and three accounts at 72 USDC for one SOL: more than a dollar.
    expect(agreed.arrives).toBeLessThan(99_200_000n);
    expect(left.arrives - agreed.arrives).toBeLessThanOrEqual(1n);
    expect(left.arrives).toBeGreaterThanOrEqual(agreed.arrives);
    expect(ledger.isEmpty(key)).toBe(true);
    expect(earned()).toBeGreaterThanOrEqual(0n);
  });

  it('says who sent it to the bridge, and where it can end', async () => {
    const { left } = await swap('USDC', AMOUNT);
    expect(await left.ends!()).toMatchObject({
      by: { chain: 101, relayer: RELAYER, job: 'a'.repeat(32) },
      arrives: [left.least],
      returns: [{ token: USDC }],
    });
    refusals = [new SolanaRelayError('unavailable', 'no')];
    const { ends } = (await swap('USDC', AMOUNT)).left;
    expect(ends).toBeDefined();
  });

  it('waits for no more than the order lets arrive, to the last digit', async () => {
    const take = pad('0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d');
    const quotes = mayan.answer.quotes.map((quote) => ({
      ...{ ...quote, toChain: 'bsc', toToken: { ...quote.toToken, contract: slice(take, 12) } },
      minAmountOutBaseUnits: `${quote.minAmountOutBaseUnits}123456789012`,
    }));
    answers = { mayan: inAnHour({ ...mayan.answer, quotes }, '1798794025') };
    const own = engine();
    const wanted = { ...wish, take, takeDecimals: 18, toChain: 56 };
    const agreed = (await own.quote({ ...wanted, token: 'USDC', amount: AMOUNT }, FEE))!;
    const left = await own.leave(
      {
        ...{ token: 'USDC', amount: AMOUNT, agreed, slippage: 0.005 },
        to: { chain: 56, take, takeDecimals: 18 },
      },
      progress,
      byRelayer,
    );
    // Mayan's order counts in eight decimals, and the coin on BNB Chain has eighteen.
    expect(left.least % 10n ** 10n).toBe(0n);
    expect((await left.ends!()).arrives).toEqual([left.least]);
  });

  it('pays the address it was asked to, and names the own account there for what goes wrong', async () => {
    const receiver = pad('0xb0b');
    const { left } = await swap('USDC', AMOUNT, receiver);
    expect(left.crossing).toMatchObject({ receiver, toChain: 8453, contract: ACCOUNTS });
  });

  it('pays the relayer what it says it needs, up to twice as much', async () => {
    refusals = [new SolanaRelayError('fee_too_low', 'more', undefined, 50_000n)];
    const { left, agreed } = await swap('USDC', AMOUNT);
    expect(left.seconds).not.toBeNull();
    expect(left.arrives).toBeLessThan(agreed.arrives);
    expect(ledger.held(RELAYER!, USDC)).toBe(50_000n);
  });

  it('does not begin when nobody would carry it on from the key', async () => {
    const own = engine();
    const agreed = (await own.quote(
      { ...wish, token: 'USDC', amount: AMOUNT, toChain: 8453 },
      FEE,
    ))!;
    sponsor = null;
    const params = { token: 'USDC', amount: AMOUNT, agreed, slippage: 0.005, to };
    await expect(own.leave(params, progress, byRelayer)).rejects.toThrow('No relayer');
    await expect(own.leave(params, progress, null)).rejects.toThrow('No relayer');
    expect(withdrawn).toEqual([]);
  });

  it('leaves the money at the key when no bridge takes it after all', async () => {
    const own = engine();
    const agreed = (await own.quote(
      { ...wish, token: 'USDC', amount: AMOUNT, toChain: 8453 },
      FEE,
    ))!;
    answers = {};
    const params = { token: 'USDC', amount: AMOUNT, agreed, slippage: 0.005, to };
    const left = await own.leave(params, progress, byRelayer);
    expect(left).toMatchObject({ txHash: 'withdrawal', seconds: null });
    const { key } = crossingSolanaKey(keys.spending, left.crossing.salt, 'departure');
    expect(ledger.held(key, USDC)).toBe(AMOUNT - FEE);
    expect(ledger.ran).toEqual([]);
  });

  it('does not give it to a bridge for less than was agreed to', async () => {
    const own = engine();
    const agreed = { bridge: 'mayan', arrives: 120_000_000n, least: 119_000_000n, seconds: 5 };
    const params = { token: 'USDC', amount: AMOUNT, agreed, slippage: 0.005, to } as const;
    expect(await own.leave(params as never, progress, byRelayer)).toMatchObject({ seconds: null });
    expect(ledger.ran).toEqual([]);
  });

  it('has no price for what the fees would eat, and none where no bridge goes', async () => {
    const ask = (amount: bigint) =>
      engine().quote({ ...wish, token: 'USDC', amount, toChain: 8453 }, FEE);
    await expect(ask(FEE)).rejects.toThrow('fees');
    answers = {};
    expect(await ask(AMOUNT)).toBeNull();
  });
});

describe('arriving on Solana', () => {
  const SALT = pad('0x5a17');
  const { key } = crossingSolanaKey(keys.spending, SALT, 'arrival');
  const put = { owner: keys.spending, salt: SALT, side: 'arrival' as const };
  const arrive = (token: Hex, amount: bigint) => {
    if (token === zeroHash) ledger.sol.set(key, amount);
    else ledger.coins.set(tokenAccountOf(key, token), amount);
    return engine().putIn({ ...put, held: { token, amount } }, progress);
  };

  it('puts a dollar coin in with borrowed SOL, no less than was said before', async () => {
    const said = await engine().left(USDC, AMOUNT);
    const done = await arrive(USDC, AMOUNT);
    expect(done.txHash).toBe('deposit');
    expect(done.amount).toBeGreaterThan(said);
    expect(await engine().left(USDC, AMOUNT, true)).toBeLessThan(said);
    expect(ledger.ran[0]!.join()).toBe('sol,pay,pool,close');
    expect(ledger.isEmpty(key)).toBe(true);
    expect(earned()).toBeGreaterThanOrEqual(0n);
  });

  it('puts SOL in, which pays for its own accounts', async () => {
    const said = await engine().left(zeroHash, 10n ** 9n);
    expect((await arrive(zeroHash, 10n ** 9n)).amount).toBeGreaterThan(said);
    expect(ledger.ran[0]!.join()).toBe('pool,sol');
    expect(ledger.isEmpty(key)).toBe(true);
    expect(earned()).toBeGreaterThanOrEqual(0n);
  });

  it('opens the vault of a coin nobody had here before', async () => {
    withoutVault.add(USDC);
    const said = await engine().left(USDC, AMOUNT);
    expect((await arrive(USDC, AMOUNT)).amount).toBeGreaterThan(said);
    expect(ledger.ran[0]!.join()).toBe('sol,pay,vault,pool,close');
    expect(ledger.isEmpty(key)).toBe(true);
    expect(earned()).toBeGreaterThanOrEqual(0n);
  });

  it('proves it again when the relayer wants more', async () => {
    refusals = [new SolanaRelayError('fee_too_low', 'more', undefined, 30_000n)];
    const done = await arrive(USDC, AMOUNT);
    expect(ledger.held(RELAYER!, USDC)).toBe(30_000n);
    expect(done.amount).toBe(AMOUNT - 30_000n - depositFeeOf(AMOUNT - 30_000n));
  });

  it('says when it is less than the fees', async () => {
    await expect(arrive(USDC, 5_000n)).rejects.toThrow('fees');
    await expect(engine().left(zeroHash, 900_000n)).rejects.toThrow('fees');
  });
});

describe('money on its way to Solana, left with a relayer', () => {
  const SALT = pad('0x5a17');
  const JOB = '5f'.repeat(16);
  const WEEK = 7n * 24n * 3_600n;
  const { key } = crossingSolanaKey(keys.spending, SALT, 'arrival');
  const leave = (coins: Coming[], chain = 8453) =>
    engine().waiting!({
      ...{ owner: keys.spending, salt: SALT, side: 'arrival', coins },
      by: { chain, relayer: '0x01', job: JOB },
    });
  const dollars = [{ token: USDC, amounts: [AMOUNT] }];
  const arrives = (amount: bigint) => {
    ledger.coins.set(tokenAccountOf(key, USDC), amount);
  };

  it('goes in by itself, all of it, for the fee of now with some room', async () => {
    const [step, ...more] = await leave(dollars)(0);
    expect(more).toEqual([]);
    expect(lentFor).toEqual([{ from: 8453, job: JOB }]);
    expect(validFor).toEqual([WEEK]);
    expect(kept).toMatchObject([
      { nonce: someone(1), waitsFor: { account: tokenAccountOf(key, USDC), amount: AMOUNT } },
    ]);
    arrives(AMOUNT);
    ledger.run(kept[0]!.transaction);
    expect(ledger.ran[0]!.join()).toBe('nonce,sol,pay,pool,close');
    const [[, amount]] = ledger.pooled as [[SolanaAddress, bigint]];
    expect(step).toMatchObject({ token: USDC, amount: amount - depositFeeOf(amount) });
    expect(amount).toBe(AMOUNT - ledger.held(RELAYER!, USDC));
    expect(ledger.isEmpty(key)).toBe(true);
    // The room in the fee was counted in what the swap was said to bring.
    const said = AMOUNT - (await engine().left(USDC, AMOUNT)) - depositFeeOf(AMOUNT);
    expect(Number(ledger.held(RELAYER!, USDC)) / Number(said)).toBeCloseTo(1, 1);
  });

  it('also goes in when more came than was waited for, and when the network got dearer', async () => {
    const round = leave(dollars);
    for (const n of [0, 1, 2]) await round(n);
    expect(lentFor).toHaveLength(1);
    expect(kept).toHaveLength(3);
    const fees = kept.map(({ transaction }, n) => {
      ledger = new Ledger();
      ledger.sol.set(RELAYER!, 10n ** 9n);
      ledger.coins.set(tokenAccountOf(RELAYER!, USDC), 0n);
      arrives(AMOUNT + 1n);
      if (n === 0) expect(() => ledger.run(transaction)).toThrow('full');
      else ledger.run(transaction);
      expect(ledger.held(key, USDC)).toBe(n === 0 ? AMOUNT + 1n : 1n);
      return ledger.held(RELAYER!, USDC);
    });
    expect(fees[1]! > 2n * fees[2]!).toBe(true);
    expect(await round(3)).toEqual([]);
  });

  it('leaves what is over at the lowest fee first, when the bridge may bring more', async () => {
    const round = leave([{ ...dollars[0]!, mayBeMore: true }]);
    for (const n of [0, 1, 2]) await round(n);
    const fees = kept.slice(0, 2).map(({ transaction }) => {
      ledger = new Ledger();
      ledger.sol.set(RELAYER!, 10n ** 9n);
      ledger.coins.set(tokenAccountOf(RELAYER!, USDC), 0n);
      arrives(AMOUNT + 20_000n);
      ledger.run(transaction);
      expect(ledger.held(key, USDC)).toBe(20_000n);
      return ledger.held(RELAYER!, USDC);
    });
    expect(2n * fees[0]! < fees[1]!).toBe(true);
  });

  it.each([0n, 1n, 296_009n, rentOf(0), 5_000_000n])(
    'goes in as SOL when %d lamports more come than the least',
    async (more) => {
      const least = 986_698_040n;
      const round = leave([{ token: zeroHash, amounts: [least], mayBeMore: true }]);
      for (const n of [0, 1, 2]) await round(n);
      kept.slice(0, 2).forEach(({ transaction, waitsFor }) => {
        expect(waitsFor).toEqual({ account: key, amount: least });
        ledger = new Ledger();
        ledger.sol.set(RELAYER!, 10n ** 9n);
        ledger.sol.set(key, least + more);
        ledger.run(transaction);
        expect(ledger.held(key, zeroAddress)).toBe(rentOf(0) + more);
      });
    },
  );

  it('is both coins of an order that is called back, each with a nonce of its own', async () => {
    const coins = [...dollars, { token: zeroHash, amounts: [18_553_380n, 15_000_000n] }];
    const round = leave(coins, 101);
    for (const n of [0, 1, 2]) await round(n);
    // The swap left here, so there is no other chain to ask.
    expect(lentFor).toEqual([{ job: JOB }, { job: JOB }]);
    const inSol = kept.filter(({ nonce }) => nonce === someone(2));
    expect(inSol.map(({ waitsFor }) => waitsFor)).toEqual(
      [18_553_380n, 15_000_000n, 15_000_000n].map((amount) => ({ account: key, amount })),
    );
    ledger.sol.set(key, 18_553_380n);
    ledger.run(inSol[0]!.transaction);
    expect(ledger.held(key, zeroAddress)).toBe(0n);
  });

  it('is offered again as it was signed when the answer was lost', async () => {
    const round = leave(dollars);
    mumbles = true;
    await expect(round(0)).rejects.toThrow('no answer');
    mumbles = false;
    expect(await round(0)).toHaveLength(1);
    expect(lentFor).toHaveLength(1);
    expect(kept).toHaveLength(2);
    expect(kept[1]).toEqual(kept[0]);
    expect(validFor).toHaveLength(1);
  });

  it('asks again for the nonces that are still missing', async () => {
    const coins = [...dollars, { token: zeroHash, amounts: [18_553_380n] }];
    const round = leave(coins, 101);
    refusals = [new SolanaRelayError('unavailable', 'no')];
    await expect(round(0)).rejects.toThrow(/No relayer/);
    refusals = [null, new SolanaRelayError('unavailable', 'no')];
    await expect(round(0)).rejects.toThrow(/No relayer/);
    expect(await round(0)).toHaveLength(2);
    // A relayer lends one swap no more than its two coins need.
    expect(lentFor).toHaveLength(2);
    expect(kept.map(({ nonce }) => nonce)).toEqual([someone(1), someone(2)]);
  });

  it('is through when the relayer says so', async () => {
    const [step] = await leave(dollars)(0);
    status = 'waiting';
    expect(await step!.ran()).toBe(false);
    status = 'landed';
    expect(await step!.ran()).toBe(true);
  });

  it('stays with the page when no relayer waits for it or the fee takes it all', async () => {
    refusals = [new SolanaRelayError('unsupported_transaction', 'no', 'no_departure')];
    await expect(leave(dollars)(0)).rejects.toThrow(/No relayer/);
    await expect(leave([{ token: USDC, amounts: [5_000n] }])(0)).rejects.toThrow(/fees/);
    expect(kept).toEqual([]);
  });
});

describe('the swaps between chains of Solana', () => {
  it('are its own withdrawals to one-time keys, with SOL as the zero word', () => {
    const crossing = { contract: ACCOUNTS, toChain: 8453, salt: pad('0x1') };
    const withdrawal = { token: zeroAddress, amount: 5n, time: 9n, transactionHash: 'sig' };
    transfers = [
      { ...withdrawal, crossing },
      { ...withdrawal, crossing: { ...crossing, contract: getAddress(pad('0x0d', { size: 20 })) } },
      withdrawal,
    ];
    expect(engine().noted()).toEqual([
      { crossing, token: zeroHash, amount: 5n, time: 9, hash: 'sig' },
    ]);
  });

  it('are known to have come in once the scan found the deposit their key made', () => {
    const { key } = crossingSolanaKey(keys.spending, pad('0x5a17'), 'arrival');
    const came = { kind: 'deposit', token: USDC, amount: 5n, account: key };
    transfers = [came, { ...came, account: pad('0x0d') }, { ...came, kind: 'withdrawal' }];
    expect(engine().deposited(key)).toEqual([{ token: USDC, amount: 5n }]);
  });

  it('leave a stranger’s dust where it is, and SOL that is used up by fetching it', () => {
    const { isWorth } = engine();
    expect(isWorth(USDC, 49_999n)).toBe(false);
    expect(isWorth(USDC, 50_000n)).toBe(true);
    expect(isWorth(zeroHash, 1_999_999n)).toBe(false);
    expect(isWorth(zeroHash, 2_000_000n)).toBe(true);
    expect(isWorth(pad('0x77'), 1n)).toBe(true);
  });

  it('end at the same account on the other chain as its own engine finds', async () => {
    const { left } = await swap('USDC', AMOUNT);
    expect(crossingAccount(ACCOUNTS, keys.spending, left.crossing.salt, 'arrival')).toMatch(/^0x/);
  });
});
