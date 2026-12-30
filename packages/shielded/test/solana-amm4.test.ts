import { describe, expect, it } from 'vitest';

import { toHex } from '../src/bytes';
import {
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WRAPPED_SOL,
  fromBase58,
  keyBytes,
  programAddress,
  toBase58,
} from '../src/solana/address';
import type { SolanaAddress } from '../src/solana/address';
import { u64 } from '../src/solana/layout';
import { amm4 } from '../src/solana/venues/amm4';
import { readClock, vaultBalance } from '../src/solana/venues/mint';
import { CLOCK } from '../src/solana/venues/venue';
import type { HeldAccount } from '../src/solana/venues/venue';
import recordings from './fixtures/raydium/amm4.json';
import { gone, recordedPool, written } from './fixtures/raydium/recorded';
import type { Change, RecordedPool } from './fixtures/raydium/recorded';

const U64_MAX = (1n << 64n) - 1n;
const pools = new Map(recordings.map((r) => [r.pool, recordedPool(r)]));
const pool = (address: string): RecordedPool => pools.get(address)!;
/** RAY for USDC. */
const RAY_POOL = '6UmmUiYoBjSrhakAobJw8BvkmJtDVxaeBtbt7rxWo1mg';
const RAY = fromBase58('4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R');
const USDC = fromBase58('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
/** smole for WSOL, with a part of its fees that the program has not collected yet. */
const OWING_POOL = '5EgCcjkuE42YyTZY4QG8qTioUwNh6agTvJuNRyEqcqV1';
/** Told to open at a time given in thousandths of a second, so in fifty thousand years. */
const UNOPENED_POOL = '5jUtMoh99DxEZ3uC1aB8s3Ggx1HiqDwAMZtUg4Yi3Cm6';
/** Open since long, never traded, and with one unit of its token in it. */
const EMPTY_POOL = '57CGTQokhk2iLhymqjUMyWwKgfDC66KcYha2rnq5TZUZ';
/** CR7 for WSOL, with its CR7 frozen while lists still show it as a pool like any other. */
const FROZEN_POOL = 'FqSceXgpiB7qz2CUHSu6Eo7SmV4VLDSzxi6EQwpqtNaS';

const accounts = {
  authority: `0x${'a1'.repeat(32)}`,
  source: `0x${'b2'.repeat(32)}`,
  target: `0x${'c3'.repeat(32)}`,
} as const;
const AUTHORITY = fromBase58('5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1');

/** Where the pool's account keeps things. */
const AT = {
  ...{ status: 0, nonce: 8, orderFee: 144, fee: 176, owed: 192, openTime: 224 },
  ...{ vaultA: 336, vaultB: 368, mintA: 400, mintB: 432 },
} as const;
const named = (of: RecordedPool, at: number) => toHex(of.account.data.slice(at, at + 32));
const r = (address: SolanaAddress) => ({ address, writable: false, signer: false });
const w = (address: SolanaAddress) => ({ address, writable: true, signer: false });

describe('a pool of the AMM v4 program', () => {
  it('pays what mainnet pays, to the last unit, for every kind of pool and size', () => {
    let compared = 0;
    for (const recorded of pools.values()) {
      const open = amm4.open(recorded.address, recorded);
      for (const { mintIn, amountIn, out, units } of recorded.trades) {
        const quote = open?.quote(mintIn, amountIn) ?? null;
        expect(quote?.out ?? null, `${toBase58(recorded.address)} sells ${amountIn}`).toBe(out);
        if (!quote) continue;
        expect(quote.units).toBeGreaterThanOrEqual(units);
        expect(quote.units).toBeLessThan(units * 1.2);
        compared++;
      }
    }
    expect(compared).toBe(37);
  });

  it('names its two vaults as all a price takes', () => {
    for (const recorded of pools.values()) {
      const needs = amm4.needs(recorded.address, recorded.account)!;
      expect(needs).toEqual([named(recorded, AT.vaultA), named(recorded, AT.vaultB)]);
      expect(new Set([recorded.address, CLOCK, ...needs])).toEqual(new Set(recorded.addresses));
    }
  });

  it('is only what the program owns and as long as one', () => {
    const recorded = pool(RAY_POOL);
    const { address, account } = recorded;
    const others: HeldAccount[] = [
      { ...account, owner: TOKEN_PROGRAM },
      { ...account, data: account.data.slice(0, -1) },
      { ...account, data: new Uint8Array(752) },
    ];
    for (const other of others) {
      expect(
        amm4.open(
          address,
          recorded.with(address, () => other),
        ),
      ).toBeNull();
    }
    for (const other of others.slice(0, 2)) expect(amm4.needs(address, other)).toBeNull();
    expect(amm4.open(address, recorded.with(address, gone))).toBeNull();
  });

  it('is used in the states that let it trade, and one that waits only from its time on', () => {
    const recorded = pool(RAY_POOL);
    const { address } = recorded;
    const { time } = readClock(recorded)!;
    const opens = (status: bigint, openTime: bigint) => {
      const opened = written(AT.openTime, u64(openTime))(recorded.account);
      const account = written(AT.status, u64(status))(opened);
      return (
        amm4.open(
          address,
          recorded.with(address, () => account),
        ) !== null
      );
    };
    for (const status of [1n, 6n]) expect(opens(status, time + 1n)).toBe(true);
    for (const status of [0n, 2n, 3n, 4n, 5n, 8n, U64_MAX]) expect(opens(status, 0n)).toBe(false);
    expect(opens(7n, time)).toBe(true);
    expect(opens(7n, time + 1n)).toBe(false);

    const waiting = pool(EMPTY_POOL);
    expect(amm4.open(waiting.address, waiting.with(CLOCK, gone))).toBeNull();
    expect(amm4.open(address, recorded.with(CLOCK, gone))).not.toBeNull();
    expect(amm4.open(pool(UNOPENED_POOL).address, pool(UNOPENED_POOL))).toBeNull();
  });

  it('is not used when a vault cannot move, or the pool is not made as all others are', () => {
    const recorded = pool(RAY_POOL);
    const refused = (address: SolanaAddress, change: Change) =>
      expect(amm4.open(recorded.address, recorded.with(address, change))).toBeNull();
    for (const vault of [AT.vaultA, AT.vaultB].map((at) => named(recorded, at))) {
      refused(vault, written(108, [2]));
      refused(vault, written(0, [1, 2, 3]));
      refused(vault, written(64, u64(0n)));
      refused(vault, (account) => ({ ...account, owner: TOKEN_2022_PROGRAM }));
      refused(vault, gone);
    }
    expect(amm4.open(pool(FROZEN_POOL).address, pool(FROZEN_POOL))).toBeNull();
    refused(recorded.address, written(AT.nonce, u64(253n)));
    const ray = keyBytes(RAY);
    const twice = recorded
      .with(recorded.address, written(AT.mintB, ray))
      .with(named(recorded, AT.vaultB), written(0, ray));
    expect(amm4.open(recorded.address, twice)).toBeNull();
    refused(recorded.address, written(AT.fee, u64(10_000n)));
    refused(recorded.address, written(AT.fee + 8, u64(0n)));
    refused(recorded.address, written(AT.owed, u64(U64_MAX)));
  });

  it('counts out what is owed to the program and goes by the fee of swaps, not of orders', () => {
    const recorded = pool(OWING_POOL);
    const { address } = recorded;
    const paid = (change: Change) =>
      amm4.open(address, recorded.with(address, change))!.quote(WRAPPED_SOL, 1_000_000_000n)!.out;
    const now = amm4.open(address, recorded)!.quote(WRAPPED_SOL, 1_000_000_000n)!.out;
    expect(paid(written(AT.owed, u64(0n)))).toBeGreaterThan(now);
    expect(paid(written(AT.owed + 8, u64(0n)))).toBeLessThan(now);
    expect(paid(written(AT.fee, u64(50n)))).toBeLessThan(now);
    expect(paid(written(AT.orderFee, u64(5_000n)))).toBe(now);
  });

  it('takes no amount that is nothing, no number of a token or worth less than one unit', () => {
    const recorded = pool(RAY_POOL);
    const open = amm4.open(recorded.address, recorded)!;
    for (const amount of [0n, -1n, 1n, -U64_MAX, U64_MAX + 1n]) {
      expect(open.quote(RAY, amount)).toBeNull();
      expect(() => open.swap(RAY, amount, accounts)).toThrow(RangeError);
    }
    expect(open.quote(WRAPPED_SOL, 1_000_000n)).toBeNull();
    expect(() => open.swap(WRAPPED_SOL, 1_000_000n, accounts)).toThrow(RangeError);
    expect(open.hop(WRAPPED_SOL, accounts.target)).toBeNull();
  });

  it('never pays all it has, however much is sold', () => {
    const recorded = pool(RAY_POOL);
    const open = amm4.open(recorded.address, recorded)!;
    const held = vaultBalance(recorded.get(named(recorded, AT.vaultB)), {
      address: USDC,
      program: TOKEN_PROGRAM,
    })!;
    let last = 0n;
    for (let amount = 1_000n; amount <= U64_MAX; amount *= 7n) {
      const { out } = open.quote(RAY, amount)!;
      expect(out).toBeGreaterThan(last);
      last = out;
    }
    expect(open.quote(RAY, U64_MAX)!.out).toBeLessThan(held);
  });

  it('is sold to with one call of eight accounts and no minimum, the same both ways', () => {
    const recorded = pool(RAY_POOL);
    const open = amm4.open(recorded.address, recorded)!;
    expect(open).toMatchObject({
      venue: 'amm4',
      address: fromBase58(RAY_POOL),
      mints: [RAY, USDC],
    });
    const expected = [
      r(TOKEN_PROGRAM),
      w(fromBase58(RAY_POOL)),
      r(AUTHORITY),
      w(fromBase58('FdmKUE4UMiJYFK5ogCngHzShuVKrFXBamPWcewDr31th')),
      w(fromBase58('Eqrhxd7bDUCH3MepKmdVkgwazXRzY6iHhEoBpY7yAohk')),
      w(accounts.source),
      w(accounts.target),
      { address: accounts.authority, writable: false, signer: true },
    ];
    const sell = open.swap(RAY, 0x0102030405n, accounts);
    expect(sell.program).toBe(fromBase58('675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8'));
    expect(sell.accounts).toEqual(expected);
    expect(toHex(sell.data)).toBe('0x1005040302010000000000000000000000');
    const buy = open.swap(USDC, U64_MAX, accounts);
    expect(buy.accounts).toEqual(expected);
    expect(toHex(buy.data)).toBe('0x10ffffffffffffffff0000000000000000');
  });

  it('asks nobody but the authority to sign, never to write to it, and names no account twice', () => {
    for (const recorded of pools.values()) {
      const open = amm4.open(recorded.address, recorded);
      for (const { mintIn, amountIn, out } of recorded.trades) {
        if (!open || out === null) continue;
        const route = open.swap(mintIn, amountIn, accounts);
        expect(route.accounts.filter((a) => a.signer)).toEqual([
          { address: accounts.authority, writable: false, signer: true },
        ]);
        expect(new Set(route.accounts.map((a) => a.address)).size).toBe(8);
      }
    }
  });

  it('is part of a call of the routing program with seventeen accounts, none of which signs', () => {
    const recorded = pool(RAY_POOL);
    const open = amm4.open(recorded.address, recorded)!;
    const itself = w(recorded.address);
    const block = (mintIn: SolanaAddress, mintOut: SolanaAddress) => [
      ...[r(amm4.program), w(accounts.target), r(mintIn), r(mintOut)],
      ...[itself, r(AUTHORITY), itself, itself, itself],
      ...[w(named(recorded, AT.vaultA)), w(named(recorded, AT.vaultB))],
      ...Array.from({ length: 6 }, () => itself),
    ];
    expect(open.hop(RAY, accounts.target)).toEqual(block(RAY, USDC));
    expect(open.hop(USDC, accounts.target)).toEqual(block(USDC, RAY));
    expect(open.hop(RAY, accounts.target)).toHaveLength(17);
  });

  it('has its vaults signed for by the address the program derives', () => {
    expect(programAddress(amm4.program, ['amm authority'])).toEqual({
      address: AUTHORITY,
      bump: 254,
    });
  });
});
