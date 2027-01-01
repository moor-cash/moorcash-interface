import { ed25519 } from '@noble/curves/ed25519';
import { zeroAddress } from 'viem';
import { describe, expect, it } from 'vitest';

import { toHex } from '../src/bytes';
import {
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WRAPPED_SOL,
  accountKeys,
  advanceNonce,
  depositInstructions,
  fromBase58,
  keptTransaction,
  messageOf,
  orderInstructions,
  payersCost,
  readMessage,
  saleInstructions,
  sponsoredTransaction,
  tokenAccountOf,
  transactionBytes,
} from '../src/solana';
import type { Instruction } from '../src/solana';

const SECRET = new Uint8Array(32).fill(7);
const KEY = toHex(ed25519.getPublicKey(SECRET));
const PAYER = fromBase58('6Ns1Pq6GotyGd7DGQ1qUD8CPUiHjf7hBWmTgtteZ2vK3');
const USDC = fromBase58('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const COIN = fromBase58('JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN');
const ROUTER = fromBase58('CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C');
const usdc = { mint: USDC, decimals: 6 };
const own = (mint: typeof USDC, program = TOKEN_PROGRAM) => tokenAccountOf(KEY, mint, program);
const route = {
  program: ROUTER,
  accounts: [{ address: KEY, writable: false, signer: true }],
  data: Uint8Array.of(1, 2, 3),
};
const u64At = (i: Instruction, at: number) =>
  new DataView(i.data.buffer, i.data.byteOffset).getBigUint64(at, true);
/** A token instruction as [what, amount, from, to]. */
const move = (i: Instruction) => [
  { 9: 'close', 12: 'transfer', 17: 'sync' }[i.data[0]!],
  ...(i.data[0] === 12 ? [u64At(i, 1)] : []),
  i.accounts[0]!.address,
  i.data[0] === 12 ? i.accounts[2]!.address : i.accounts[1]?.address,
];
/** Everything that asks for the payer's signature, which is all the payer can lose by. */
const signedByPayer = (all: readonly Instruction[]) =>
  all.filter((i) => i.accounts.some((a) => a.address === PAYER && a.signer));

describe('a transaction of a one-time key on Solana', () => {
  const instructions = orderInstructions({
    ...{ key: KEY, payer: PAYER, token: usdc, held: 1_000_000n, fee: 30_000n },
    order: [{ program: ROUTER, accounts: route.accounts, data: route.data }],
  });
  const params = {
    ...{ secret: SECRET, payer: PAYER, instructions, blockhash: new Uint8Array(32).fill(9) },
    limits: { units: 200_000, priorityFee: 5_000n },
  };

  it('is signed by the key and waits for the one who pays', () => {
    const transaction = sponsoredTransaction(params);
    const message = messageOf(transaction);
    expect(accountKeys(transaction).slice(0, 2)).toEqual([PAYER, KEY]);
    expect(transaction.slice(1, 65)).toEqual(new Uint8Array(64));
    expect(ed25519.verify(transaction.slice(65, 129), message, KEY.slice(2))).toBe(true);
  });

  it('takes the large format only when it does not fit the small one', () => {
    expect(sponsoredTransaction(params)[0]).toBe(2);
    const big = { ...route, data: new Uint8Array(2_400) };
    const transaction = sponsoredTransaction({ ...params, instructions: [...instructions, big] });
    expect(transaction[0]).toBe(0x81);
    expect(transactionBytes(messageOf(transaction))).toBe(transaction.length);
    const signatures = transaction.slice(-128);
    expect(signatures.slice(0, 64)).toEqual(new Uint8Array(64));
    expect(ed25519.verify(signatures.slice(64), messageOf(transaction), KEY.slice(2))).toBe(true);
  });

  it('is not made for a key that has nothing to sign in it', () => {
    expect(() => sponsoredTransaction({ ...params, secret: new Uint8Array(32).fill(8) })).toThrow(
      'key',
    );
  });

  it('stays good until the payer sends it when it goes by a nonce of the payer', () => {
    const nonce = { nonce: COIN, value: new Uint8Array(32).fill(5) };
    const { blockhash: _, ...rest } = params;
    const transaction = keptTransaction({ ...rest, nonce });
    const message = readMessage(messageOf(transaction));
    expect(message.signers).toEqual([PAYER, KEY]);
    expect(message.blockhash).toEqual(nonce.value);
    // The network looks for it in the first place only. The small format has its limits there.
    expect(transaction[0]).toBe(0x81);
    const [first, ...others] = message.instructions;
    expect(first!.data).toEqual(advanceNonce(COIN, PAYER).data);
    expect(first!.accounts.map((a) => a.address)[0]).toBe(COIN);
    expect(others).toHaveLength(instructions.length);
    const signature = transaction.slice(-64);
    expect(ed25519.verify(signature, messageOf(transaction), KEY.slice(2))).toBe(true);
    const stranger = new Uint8Array(32).fill(8);
    expect(() => keptTransaction({ ...rest, nonce, secret: stranger })).toThrow('key');
  });
});

describe('the order of a key', () => {
  const order = [{ program: ROUTER, accounts: route.accounts, data: route.data }];
  const base = { key: KEY, payer: PAYER, token: usdc, held: 1_000_000n, fee: 30_000n, order };

  it('pays the payer in the token, places the order and hands the account back', () => {
    const [fee, placed, close, ...more] = orderInstructions(base);
    expect(more).toEqual([]);
    const theirs = tokenAccountOf(PAYER, USDC, TOKEN_PROGRAM);
    expect(move(fee!)).toEqual(['transfer', 30_000n, own(USDC), theirs]);
    expect(placed).toBe(order[0]);
    expect(move(close!)).toEqual(['close', own(USDC), PAYER]);
    expect(signedByPayer([fee!, close!])).toEqual([]);
  });

  it('leaves an account of the newer token program, which may hold fees that stop it from closing', () => {
    const token = { ...usdc, program: TOKEN_2022_PROGRAM };
    const all = orderInstructions({ ...base, token });
    expect(all).toHaveLength(2);
    expect(all[0]!.program).toBe(TOKEN_2022_PROGRAM);
  });

  it('is not written when the fee leaves nothing', () => {
    expect(() => orderInstructions({ ...base, fee: 1_000_000n })).toThrow('fee');
  });
});

describe('a sale of a key', () => {
  const base = { key: KEY, payer: PAYER, into: usdc, minimum: 900_000n, fee: 20_000n, route };

  it('holds the sale to its least amount, which the route itself does not name', () => {
    const all = saleInstructions({ ...base, token: { mint: COIN, decimals: 6 }, amount: 5_000n });
    const at = all.findIndex((i) => i.program === ROUTER);
    expect(all[at]).toMatchObject({ data: route.data });
    // A transfer to itself fails unless that much is there, and moves nothing.
    expect(move(all[at + 1]!)).toEqual(['transfer', 900_000n, own(USDC), own(USDC)]);
    const theirs = tokenAccountOf(PAYER, USDC, TOKEN_PROGRAM);
    expect(move(all[at + 2]!)).toEqual(['transfer', 20_000n, own(USDC), theirs]);
    expect(move(all[at + 3]!)).toEqual(['close', own(COIN), PAYER]);
    // The payer signs for one new account and for nothing else.
    expect(signedByPayer(all).map((i) => i.accounts[1]!.address)).toEqual([own(USDC)]);
  });

  it('wraps SOL that waits at the key itself', () => {
    const all = saleInstructions({
      ...base,
      token: { mint: zeroAddress, decimals: 9 },
      amount: 10n ** 9n,
    });
    const wrap = all.find((i) => i.program === SYSTEM_PROGRAM)!;
    expect(wrap.accounts.map((a) => a.address)).toEqual([KEY, own(WRAPPED_SOL)]);
    expect(u64At(wrap, 4)).toBe(10n ** 9n);
    expect(all.map(move)).toContainEqual(['sync', own(WRAPPED_SOL), undefined]);
    expect(all.map(move)).toContainEqual(['close', own(WRAPPED_SOL), PAYER]);
  });

  it('gives a route through two pools an account of the coin between them', () => {
    const all = saleInstructions({
      ...base,
      ...{ token: { mint: COIN, decimals: 6 }, amount: 5_000n, middle: WRAPPED_SOL },
    });
    const made = signedByPayer(all).map((i) => i.accounts[1]!.address);
    expect(made).toEqual([own(USDC), own(WRAPPED_SOL)]);
    expect(move(all.at(-1)!)).toEqual(['close', own(WRAPPED_SOL), PAYER]);
  });
});

describe('a deposit of a key', () => {
  const deposit = { program: ROUTER, accounts: route.accounts, data: route.data };

  it('borrows the SOL for its accounts, and gives back what is left and the fee', () => {
    const all = depositInstructions({
      ...{ key: KEY, payer: PAYER, token: usdc, held: 1_000_000n, fee: 30_000n },
      ...{ lent: 4_000_000n, spent: 3_000_000n, deposit },
    });
    const [loan, fee, put, rest, close] = all;
    expect(loan!.accounts.map((a) => a.address)).toEqual([PAYER, KEY]);
    expect(u64At(loan!, 4)).toBe(4_000_000n);
    expect(move(fee!).slice(0, 2)).toEqual(['transfer', 30_000n]);
    expect(put).toBe(deposit);
    expect([u64At(rest!, 4), rest!.accounts[1]!.address]).toEqual([1_000_000n, PAYER]);
    expect(move(close!)[0]).toBe('close');
    expect(signedByPayer(all)).toEqual([loan]);
  });

  it('leaves the account when more than that may have come', () => {
    const params = {
      ...{ key: KEY, payer: PAYER, token: usdc, held: 1_000_000n, fee: 30_000n },
      ...{ lent: 3_000_000n, spent: 3_000_000n, deposit },
    };
    const closed = depositInstructions(params);
    expect(move(closed.at(-1)!)[0]).toBe('close');
    expect(depositInstructions({ ...params, mayHoldMore: true })).toEqual(closed.slice(0, -1));
  });

  it('opens the vault of a token the Pool never had before it goes in', () => {
    const before = [{ ...deposit, data: Uint8Array.of(9) }];
    const all = depositInstructions({
      ...{ key: KEY, payer: PAYER, token: usdc, held: 1_000_000n, fee: 30_000n },
      ...{ lent: 3_000_000n, spent: 3_000_000n, before, deposit },
    });
    expect(all.slice(2, 4)).toEqual([before[0], deposit]);
  });

  it('of SOL borrows nothing: the key pays for all of it', () => {
    const all = depositInstructions({
      ...{ key: KEY, payer: PAYER, token: { mint: zeroAddress, decimals: 9 }, held: 10n ** 9n },
      ...{ fee: 500_000n, lent: 0n, spent: 10n ** 9n - 500_000n, deposit },
    });
    expect(all).toHaveLength(2);
    expect(all[0]).toBe(deposit);
    expect(u64At(all[1]!, 4)).toBe(500_000n);
    expect(signedByPayer(all)).toEqual([]);
  });

  it('is not written when the payer would not get its loan back', () => {
    expect(() =>
      depositInstructions({
        ...{ key: KEY, payer: PAYER, token: usdc, held: 1_000_000n, fee: 30_000n },
        ...{ lent: 1n, spent: 2n, deposit },
      }),
    ).toThrow('SOL');
  });
});

describe('what a transaction of a key costs whoever pays for it', () => {
  const rates = { rent: 750_000n, priorityFee: 14_000n };
  const cost = (instructions: readonly Instruction[], payer = PAYER) =>
    payersCost({ instructions, payer, ...rates });
  const sale = (token = { mint: COIN, decimals: 6 }) =>
    saleInstructions({
      ...{ key: KEY, payer: PAYER, into: usdc, minimum: 900_000n, fee: 20_000n, route },
      ...{ token, amount: 5_000n },
    });

  it('is the two signatures and the place in the block when nothing is left behind', () => {
    // One account is made and another closed.
    expect(cost(sale())).toBe(24_000n);
  });

  it('counts an account that stays, and takes off one that is handed over', () => {
    expect(cost(sale({ mint: zeroAddress, decimals: 9 }))).toBe(24_000n + 750_000n);
    const order = { ...{ key: KEY, payer: PAYER, token: usdc, held: 9n, fee: 1n }, order: [] };
    expect(cost(orderInstructions(order))).toBe(24_000n - 750_000n);
  });

  it('counts what is lent and not given back, and gains nothing by what is', () => {
    const put = (lent: bigint, spent: bigint) =>
      depositInstructions({
        ...{ key: KEY, payer: PAYER, token: usdc, held: 9n, fee: 1n, lent, spent },
        deposit: { program: ROUTER, accounts: route.accounts, data: route.data },
      });
    expect(cost(put(4_000_000n, 3_000_000n))).toBe(24_000n + 3_000_000n - 750_000n);
    const ofSol = depositInstructions({
      ...{ key: KEY, payer: PAYER, token: { mint: zeroAddress, decimals: 9 }, held: 900n },
      ...{ fee: 500n, lent: 0n, spent: 400n, deposit: route },
    });
    expect(cost(ofSol)).toBe(24_000n);
  });

  it('is none of anybody else’s', () => {
    expect(cost(sale(), fromBase58('11111111111111111111111111111112'))).toBe(24_000n);
  });
});
