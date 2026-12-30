import { describe, expect, it } from 'vitest';

import { concatBytes, toHex } from '../src/bytes';
import {
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WRAPPED_SOL,
  fromBase58,
  keyBytes,
  programAddress,
  toBase58,
} from '../src/solana/address';
import { u16, u64 } from '../src/solana/layout';
import { CPMM_CONFIG_INDEXES, cpmm, cpmmPoolAddress } from '../src/solana/venues/cpmm';
import { isFrozen, readClock, readSwapMint, vaultBalance } from '../src/solana/venues/mint';
import { CLOCK } from '../src/solana/venues/venue';
import type { HeldAccount, Snapshot } from '../src/solana/venues/venue';
import recordings from './fixtures/raydium/cpmm.json';
import { gone, recordedPool, written } from './fixtures/raydium/recorded';
import type { Change, RecordedPool } from './fixtures/raydium/recorded';

const U64_MAX = (1n << 64n) - 1n;
const PUMP = fromBase58('pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn');
const USDC = fromBase58('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');

/** A mint with 6 decimals and these extensions, laid out as Token-2022 does it. */
function mintOf(...extensions: [type: number, data: Uint8Array][]): HeldAccount {
  const base = new Uint8Array(82);
  base[44] = 6;
  base[45] = 1;
  if (extensions.length === 0) return { owner: TOKEN_2022_PROGRAM, data: base };
  const list = extensions.map(([type, data]) => concatBytes(u16(type), u16(data.length), data));
  const data = concatBytes(base, new Uint8Array(83), Uint8Array.of(1), ...list);
  return { owner: TOKEN_2022_PROGRAM, data };
}

const schedule = (epoch: bigint, maximum: bigint, basisPoints: number) =>
  concatBytes(u64(epoch), u64(maximum), u16(basisPoints));
const feeConfig = (older: Uint8Array, newer: Uint8Array): [number, Uint8Array] => [
  1,
  concatBytes(new Uint8Array(72), older, newer),
];
const usable = (...extensions: Parameters<typeof mintOf>) =>
  readSwapMint(PUMP, mintOf(...extensions))?.usable;

describe('a token in a swap', () => {
  it('has a program and decimals, and withholds nothing when it is a plain one', () => {
    for (const program of [TOKEN_PROGRAM, TOKEN_2022_PROGRAM]) {
      const mint = readSwapMint(USDC, { ...mintOf(), owner: program });
      expect(mint).toMatchObject({ address: USDC, program, decimals: 6, usable: true });
      expect(mint?.transferFee(U64_MAX, 1_000n)).toBe(0n);
    }
  });

  it('withholds the fee of the current epoch, rounded up and no more than the most', () => {
    const fee = readSwapMint(
      PUMP,
      mintOf(feeConfig(schedule(5n, 700n, 100), schedule(9n, 50n, 300))),
    );
    expect(fee?.usable).toBe(true);
    expect(fee?.transferFee(0n, 8n)).toBe(0n);
    expect(fee?.transferFee(1n, 8n)).toBe(1n);
    expect(fee?.transferFee(10_000n, 8n)).toBe(100n);
    expect(fee?.transferFee(10_001n, 8n)).toBe(101n);
    expect(fee?.transferFee(U64_MAX, 8n)).toBe(700n);
    expect(fee?.transferFee(1_000n, 9n)).toBe(30n);
    expect(fee?.transferFee(U64_MAX, 10n)).toBe(50n);
  });

  it('is of no use while it is paused, calls a hook, starts accounts frozen or does something unknown', () => {
    const pausable = (paused: number) => concatBytes(new Uint8Array(32), Uint8Array.of(paused));
    const hook = (program: number) =>
      concatBytes(new Uint8Array(32), new Uint8Array(32).fill(program));
    expect(usable([26, pausable(0)], [14, hook(0)], [6, Uint8Array.of(1)])).toBe(true);
    expect(usable([26, pausable(1)])).toBe(false);
    expect(usable([14, hook(3)])).toBe(false);
    expect(usable([6, Uint8Array.of(2)])).toBe(false);
    expect(usable([9, new Uint8Array(0)])).toBe(false);
    expect(usable([99, new Uint8Array(4)])).toBe(false);
    expect(usable([18, new Uint8Array(64)], [26, pausable(1)])).toBe(false);
    expect(usable([18, new Uint8Array(64)], [0, new Uint8Array(8)])).toBe(true);
  });

  it('is nothing when the account is no mint, or one whose extensions cannot be read', () => {
    const { data } = mintOf();
    const readable = mintOf([26, new Uint8Array(33)]).data;
    expect(readSwapMint(USDC, null)).toBeNull();
    expect(readSwapMint(USDC, { owner: USDC, data })).toBeNull();
    expect(readSwapMint(USDC, { owner: TOKEN_PROGRAM, data: data.slice(0, 81) })).toBeNull();
    expect(readSwapMint(USDC, { owner: TOKEN_PROGRAM, data: new Uint8Array(82) })).toBeNull();
    expect(readSwapMint(USDC, { owner: TOKEN_PROGRAM, data: new Uint8Array(165) })).toBeNull();
    expect(
      readSwapMint(PUMP, { owner: TOKEN_2022_PROGRAM, data: readable.slice(0, -1) }),
    ).toBeNull();
    expect(readSwapMint(PUMP, mintOf([26, new Uint8Array(32)]))).toBeNull();
    const account = concatBytes(readable.slice(0, 165), Uint8Array.of(2), readable.slice(166));
    expect(readSwapMint(PUMP, { owner: TOKEN_2022_PROGRAM, data: account })).toBeNull();
  });

  it('lies in token accounts, unless they are frozen, of another token or none at all', () => {
    const data = new Uint8Array(165);
    data.set(keyBytes(USDC));
    data.set(u64(12_345n), 64);
    data[108] = 1;
    const plain = { address: USDC, program: TOKEN_PROGRAM };
    const held = { owner: TOKEN_PROGRAM, data };
    expect(isFrozen(data)).toBe(false);
    expect(vaultBalance(held, plain)).toBe(12_345n);
    expect(vaultBalance(null, plain)).toBeNull();
    expect(vaultBalance(held, { ...plain, address: PUMP })).toBeNull();
    expect(vaultBalance({ ...held, owner: TOKEN_2022_PROGRAM }, plain)).toBeNull();
    expect(vaultBalance({ ...held, data: data.slice(0, 164) }, plain)).toBeNull();
    data[108] = 2;
    expect(isFrozen(data)).toBe(true);
    expect(vaultBalance(held, plain)).toBeNull();
  });

  it('has its fee and its pools timed by the clock of the network', () => {
    const data = concatBytes(u64(1n), u64(2n), u64(1_020n), u64(4n), u64(1_798_000_000n));
    const clock = (account: HeldAccount | null) =>
      readClock({ get: (address) => (address === CLOCK ? account : null) });
    expect(clock({ owner: USDC, data })).toEqual({ epoch: 1_020n, time: 1_798_000_000n });
    expect(clock({ owner: USDC, data: data.slice(1) })).toBeNull();
    expect(clock(null)).toBeNull();
  });
});

const pools = new Map(recordings.map((r) => [r.pool, recordedPool(r)]));
const pool = (address: string): RecordedPool => pools.get(address)!;
/** WSOL and FLOAT, both of SPL Token; whoever made it takes a fee in WSOL. */
const FLOAT_POOL = 'FJk9sajdc2Q4heRPPu3yLzkmf2ZByZkpiHQLv9e2bn5A';
const FLOAT = fromBase58('Bv1a7cEj5aRnJQhMw4kRQqAFesMSd5LwcDnUzq52BMmr');
/** NVDAx and SI, both of Token-2022; SI keeps 1% of a transfer. */
const FEE_POOL = 'B4VFURUHHzyt8YzBGBV9jiarBvjh1EbMAbRNBnNqaxUD';
const UNOPENED_POOL = '7KHAvUFpCsJM3q1cyGHyXXc14KbVDLmFTxeGwyz4F1o3';
/** SNAIL and USDC, with its SNAIL frozen while lists still show it as a pool like any other. */
const FROZEN_POOL = '5SN4kgJ6L9vM26d29VDZL2M3ce7v7aYbVNu5jBWR6auL';

const accounts = {
  authority: `0x${'a1'.repeat(32)}`,
  source: `0x${'b2'.repeat(32)}`,
  target: `0x${'c3'.repeat(32)}`,
} as const;

/** Where the pool's account names another one. */
const named = (of: RecordedPool, at: number) => toHex(of.account.data.slice(at, at + 32));
const AT = {
  ...{ config: 8, vault0: 72, vault1: 104, mint0: 168, mint1: 200, observation: 296 },
  ...{
    status: 329,
    protocolFees: 341,
    fundFees: 357,
    openTime: 373,
    creatorFeeOn: 389,
    creatorFeeEnabled: 390,
    creatorFees: 397,
  },
} as const;

describe('a pool of the CPMM program', () => {
  it('pays what mainnet pays, to the last unit, for every kind of pool and size', () => {
    let compared = 0;
    for (const recorded of pools.values()) {
      const open = cpmm.open(recorded.address, recorded);
      for (const { mintIn, amountIn, out, units } of recorded.trades) {
        const quote = open?.quote(mintIn, amountIn) ?? null;
        expect(quote?.out ?? null, `${toBase58(recorded.address)} sells ${amountIn}`).toBe(out);
        if (!quote) continue;
        expect(quote.units).toBeGreaterThanOrEqual(units);
        expect(quote.units).toBeLessThan(units * 1.2);
        compared++;
      }
    }
    expect(compared).toBe(72);
  });

  it('names the accounts a price takes, and none that depends on an amount', () => {
    for (const recorded of pools.values()) {
      const needs = cpmm.needs(recorded.address, recorded.account)!;
      expect(needs).toEqual(
        [AT.config, AT.vault0, AT.vault1, AT.mint0, AT.mint1].map((at) => named(recorded, at)),
      );
      expect(new Set([recorded.address, CLOCK, ...needs])).toEqual(new Set(recorded.addresses));
    }
  });

  it('is only what the program owns and marked as one', () => {
    const recorded = pool(FLOAT_POOL);
    const { address, account } = recorded;
    const others: HeldAccount[] = [
      { ...account, owner: TOKEN_PROGRAM },
      { ...account, data: account.data.slice(0, -1) },
      written(0, [0])(account),
      recorded.get(named(recorded, AT.config))!,
    ];
    for (const other of others) {
      expect(cpmm.needs(address, other)).toBeNull();
      expect(
        cpmm.open(
          address,
          recorded.with(address, () => other),
        ),
      ).toBeNull();
    }
    expect(cpmm.open(address, recorded.with(address, gone))).toBeNull();
  });

  it('is not used while it is switched off or before it opens', () => {
    const recorded = pool(FLOAT_POOL);
    const { address, with: changed } = recorded;
    const status = (value: number) =>
      cpmm.open(address, changed(address, written(AT.status, [value])));
    expect(status(3)).not.toBeNull();
    for (const value of [4, 5, 7]) expect(status(value)).toBeNull();

    const { time } = readClock(recorded)!;
    const opening = (at: bigint) =>
      cpmm.open(address, changed(address, written(AT.openTime, u64(at))));
    expect(opening(time)).not.toBeNull();
    expect(opening(time + 1n)).toBeNull();
    expect(cpmm.open(address, changed(CLOCK, gone))).toBeNull();
    expect(cpmm.open(pool(UNOPENED_POOL).address, pool(UNOPENED_POOL))).toBeNull();
  });

  it('is not used with a token or a vault that cannot move', () => {
    const recorded = pool(FEE_POOL);
    const refused = (at: number, change: Change) =>
      expect(cpmm.open(recorded.address, recorded.with(named(recorded, at), change))).toBeNull();
    for (const vault of [AT.vault0, AT.vault1]) {
      refused(vault, written(108, [2]));
      refused(vault, written(0, [1, 2, 3]));
      refused(vault, written(64, u64(0n)));
      refused(vault, gone);
    }
    for (const mint of [AT.mint0, AT.mint1]) {
      refused(mint, () => mintOf([26, new Uint8Array(33).fill(1)]));
      refused(mint, () => mintOf([14, new Uint8Array(64).fill(1)]));
      refused(mint, () => mintOf([6, Uint8Array.of(2)]));
      refused(mint, () => ({ ...mintOf(), owner: TOKEN_PROGRAM }));
      refused(mint, gone);
    }
    const frozen = pool(FROZEN_POOL);
    expect(frozen.trades.map((t) => t.out)).toEqual(frozen.trades.map(() => null));
    expect(cpmm.open(frozen.address, frozen)).toBeNull();
  });

  it('is not used when its fees cannot be told or leave nothing in it', () => {
    const recorded = pool(FLOAT_POOL);
    const { address, with: changed } = recorded;
    const config = named(recorded, AT.config);
    const refused = (snapshot: Snapshot) => expect(cpmm.open(address, snapshot)).toBeNull();
    refused(changed(config, gone));
    refused(changed(config, written(0, [0])));
    refused(changed(config, (account) => ({ ...account, owner: TOKEN_PROGRAM })));
    refused(changed(address, written(AT.creatorFeeOn, [3])));
    refused(changed(address, written(AT.creatorFeeEnabled, [2])));
    refused(changed(address, written(AT.protocolFees, u64(U64_MAX))));
    const held = vaultBalance(recorded.get(named(recorded, AT.vault1)), {
      address: FLOAT,
      program: TOKEN_PROGRAM,
    })!;
    const owing = (amount: bigint) =>
      changed(address, written(AT.protocolFees, [...new Uint8Array(8), ...u64(amount)]))
        .with(address, written(AT.fundFees, new Uint8Array(16)))
        .with(address, written(AT.creatorFees, new Uint8Array(16)));
    refused(owing(held));
    expect(cpmm.open(address, owing(held - 1n))).not.toBeNull();
  });

  it('pays nothing when its fees are all of the amount or more', () => {
    const recorded = pool(FLOAT_POOL);
    const config = named(recorded, AT.config);
    for (const rate of [1_000_000n, 3_000_000n, U64_MAX]) {
      const open = cpmm.open(recorded.address, recorded.with(config, written(12, u64(rate))))!;
      for (const amount of [1n, 1_000_000_000n, U64_MAX]) {
        expect(open.quote(WRAPPED_SOL, amount)).toBeNull();
      }
    }
  });

  it('takes the fee of whoever made it from the side the pool says', () => {
    const recorded = pool(FLOAT_POOL);
    const taking = (on: number, enabled = 1) =>
      cpmm.open(
        recorded.address,
        recorded.with(recorded.address, written(AT.creatorFeeOn, [on, enabled])),
      )!;
    const amount = 5_000_000_000n;
    const [input, token0, token1] = [taking(0), taking(1), taking(2)];
    expect(input.quote(WRAPPED_SOL, amount)).toEqual(token0.quote(WRAPPED_SOL, amount));
    expect(input.quote(FLOAT, amount)).toEqual(token1.quote(FLOAT, amount));
    for (const on of [0, 1, 2]) {
      const free = taking(on, 0).quote(WRAPPED_SOL, amount)!.out;
      expect(free).toEqual(taking(0, 0).quote(WRAPPED_SOL, amount)!.out);
      expect(free).toBeGreaterThan(taking(on).quote(WRAPPED_SOL, amount)!.out);
    }
  });

  it('takes no amount that is nothing, no number of a token or worth less than one unit', () => {
    const recorded = pool(FLOAT_POOL);
    const open = cpmm.open(recorded.address, recorded)!;
    // Forty units of FLOAT are worth less than a lamport, though more than the fee on them.
    expect(open.quote(FLOAT, 40n)).toBeNull();
    for (const amount of [0n, -1n, 1n, -U64_MAX, U64_MAX + 1n]) {
      expect(open.quote(WRAPPED_SOL, amount)).toBeNull();
      expect(() => open.swap(WRAPPED_SOL, amount, accounts)).toThrow(RangeError);
    }
    expect(open.quote(USDC, 1_000_000n)).toBeNull();
    expect(() => open.swap(USDC, 1_000_000n, accounts)).toThrow(RangeError);
  });

  it('never pays all it has, however much is sold', () => {
    const recorded = pool(FLOAT_POOL);
    const open = cpmm.open(recorded.address, recorded)!;
    const held = vaultBalance(recorded.get(named(recorded, AT.vault1)), {
      address: FLOAT,
      program: TOKEN_PROGRAM,
    })!;
    let last = 0n;
    for (let amount = 1_000_000n; amount <= U64_MAX; amount *= 7n) {
      const { out } = open.quote(WRAPPED_SOL, amount)!;
      expect(out).toBeGreaterThan(last);
      last = out;
    }
    expect(open.quote(WRAPPED_SOL, U64_MAX)!.out).toBeLessThan(held);
  });

  it('is sold to with one call of thirteen accounts and no minimum', () => {
    const recorded = pool(FLOAT_POOL);
    const open = cpmm.open(recorded.address, recorded)!;
    expect(open).toMatchObject({
      venue: 'cpmm',
      address: recorded.address,
      mints: [WRAPPED_SOL, FLOAT],
    });
    const [r, w] = [false, true].map((writable) => (text: string) => ({
      ...{ address: text.startsWith('0x') ? text : fromBase58(text), writable, signer: false },
    })) as [(text: string) => unknown, (text: string) => unknown];
    const token = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
    const [vaultSol, vaultFloat] = [AT.vault0, AT.vault1].map((at) => named(recorded, at)) as [
      string,
      string,
    ];
    const observation = named(recorded, AT.observation);
    const expected = (vaults: string[], mints: string[]) => [
      { address: accounts.authority, writable: false, signer: true },
      r('GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL'),
      r('FMmwToGqT9iwDgsqvzLg65vcKSzKme4szbWqX1kyCBCJ'),
      ...[FLOAT_POOL, accounts.source, accounts.target, ...vaults].map(w),
      ...[token, token, ...mints].map(r),
      w(observation),
    ];
    const buy = open.swap(WRAPPED_SOL, 0x0102030405n, accounts);
    expect(buy.program).toBe(fromBase58('CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C'));
    expect(buy.accounts).toEqual(expected([vaultSol, vaultFloat], [WRAPPED_SOL, FLOAT]));
    expect(toHex(buy.data)).toBe('0x8fbe5adac41e33de05040302010000000000000000000000');
    const sell = open.swap(FLOAT, U64_MAX, accounts);
    expect(sell.accounts).toEqual(expected([vaultFloat, vaultSol], [FLOAT, WRAPPED_SOL]));
    expect(toHex(sell.data)).toBe('0x8fbe5adac41e33deffffffffffffffff0000000000000000');
  });

  it('asks nobody but the authority to sign, never to write to it, and names no account twice', () => {
    for (const recorded of pools.values()) {
      const open = cpmm.open(recorded.address, recorded);
      for (const { mintIn, amountIn, out } of recorded.trades) {
        if (!open || out === null) continue;
        const route = open.swap(mintIn, amountIn, accounts);
        expect(route.accounts).toHaveLength(13);
        expect(route.accounts.filter((a) => a.signer)).toEqual([
          { address: accounts.authority, writable: false, signer: true },
        ]);
        const once = route.accounts.filter(
          ({ address }) => address !== TOKEN_PROGRAM && address !== TOKEN_2022_PROGRAM,
        );
        expect(once).toHaveLength(11);
        expect(new Set(once.map((a) => a.address)).size).toBe(11);
        const [programIn, programOut, sold, bought] = route.accounts.slice(8, 12);
        expect(sold!.address).toBe(mintIn);
        expect(recorded.get(sold!.address)!.owner).toBe(programIn!.address);
        expect(recorded.get(bought!.address)!.owner).toBe(programOut!.address);
      }
    }
  });

  it('is no part of a call of the routing program', () => {
    const recorded = pool(FLOAT_POOL);
    expect(cpmm.open(recorded.address, recorded)!.hop(WRAPPED_SOL, accounts.target)).toBeNull();
  });

  it('is found by its tokens, in either order, and the number of its fees', () => {
    const at = fromBase58(FLOAT_POOL);
    expect(cpmmPoolAddress(16, WRAPPED_SOL, FLOAT)).toBe(at);
    expect(cpmmPoolAddress(16, FLOAT, WRAPPED_SOL)).toBe(at);
    expect(cpmmPoolAddress(0, FLOAT, WRAPPED_SOL)).not.toBe(at);
    expect(CPMM_CONFIG_INDEXES).toEqual([...Array(64).keys()]);

    const found = [...pools.values()].filter((recorded) => {
      const [config, mint0, mint1] = [AT.config, AT.mint0, AT.mint1].map((o) => named(recorded, o));
      return cpmmPoolAddress(config!, mint0!, mint1!) === recorded.address;
    });
    // Whoever makes a pool may give it another address, and two of these have one.
    expect(found).toHaveLength(pools.size - 2);
  });

  it('has its vaults signed for by the address the program derives', () => {
    expect(programAddress(cpmm.program, ['vault_and_lp_mint_auth_seed']).address).toBe(
      fromBase58('GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL'),
    );
  });
});
