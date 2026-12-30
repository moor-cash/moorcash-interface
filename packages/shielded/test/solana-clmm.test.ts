import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { concatBytes, toHex } from '../src/bytes';
import {
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  fromBase58,
  keyBytes,
  programAddress,
  toBase58,
  tokenAccountOf,
} from '../src/solana/address';
import type { SolanaAddress } from '../src/solana/address';
import { u16, u64 } from '../src/solana/layout';
import type { SwapRoute } from '../src/solana/payload';
import { clmm } from '../src/solana/venues/clmm';
import { fillOrders, sellTowards, sqrtPriceAt } from '../src/solana/venues/clmmMath';
import { CLOCK } from '../src/solana/venues/venue';
import type { HeldAccount, Snapshot, VenuePool } from '../src/solana/venues/venue';

interface FixedSwap {
  /** Which of the pool's two tokens is sold. */
  sell: 0 | 1;
  amount: string;
  /** What the mainnet's own simulation paid, and the compute units it took. */
  arrived: string;
  units: number;
  /** The network's time in that simulation. */
  now: number;
  /** The call that was simulated: accounts as `w` (writable), `s` (signer) or `r` before the address. */
  route?: { accounts: string[]; data: string };
}

interface FixedPool {
  pool: string;
  authority: string;
  accounts: Record<string, { owner: string; data: string } | null>;
  swaps: FixedSwap[];
}

/** Pools of the mainnet, each read in one call, with what the mainnet paid for swaps in them at that moment. */
const pools = JSON.parse(
  readFileSync(new URL('./fixtures/raydium/clmm.json', import.meta.url), 'utf8'),
) as Record<string, FixedPool>;

const PROGRAM = fromBase58('CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK');
const MEMO = fromBase58('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const AUTHORITY = fromBase58(pools['classic']!.authority);
const U64_MAX = (1n << 64n) - 1n;

type Accounts = Map<SolanaAddress, HeldAccount | null>;

/** The accounts of a pool as they were, and a snapshot that has nothing else in it. */
function held(name: string): { address: SolanaAddress; accounts: Accounts; swaps: FixedSwap[] } {
  const { pool, accounts, swaps } = pools[name]!;
  const read = Object.entries(accounts).map(
    ([address, account]) =>
      [
        fromBase58(address),
        account && {
          owner: fromBase58(account.owner),
          data: new Uint8Array(inflateRawSync(Buffer.from(account.data, 'base64'))),
        },
      ] as const,
  );
  return { address: fromBase58(pool), accounts: new Map(read), swaps };
}

const snapshotOf = (accounts: Accounts): Snapshot => ({ get: (a) => accounts.get(a) ?? null });

/** The same accounts with bytes of one of them replaced. */
function changed(
  accounts: Accounts,
  address: SolanaAddress,
  at: number,
  bytes: Uint8Array | readonly number[],
): Accounts {
  const account = accounts.get(address)!;
  const data = account.data.slice();
  data.set(bytes, at);
  return new Map(accounts).set(address, { ...account, data });
}

const at = (accounts: Accounts, time: number | bigint) =>
  changed(accounts, CLOCK, 32, u64(BigInt(time)));

function opened(name: string): VenuePool {
  const { address, accounts } = held(name);
  return clmm.open(address, snapshotOf(accounts))!;
}

const mintProgram = (accounts: Accounts, mint: SolanaAddress) => accounts.get(mint)!.owner;

function takerOf(name: string, sell: 0 | 1) {
  const { accounts } = held(name);
  const { mints } = opened(name);
  const [mintIn, mintOut] = [mints[sell], mints[1 - sell]!];
  return {
    mintIn,
    mintOut,
    accounts: {
      authority: AUTHORITY,
      source: tokenAccountOf(AUTHORITY, mintIn, mintProgram(accounts, mintIn)),
      target: tokenAccountOf(AUTHORITY, mintOut, mintProgram(accounts, mintOut)),
    },
  };
}

const written = (route: SwapRoute) => ({
  accounts: route.accounts.map(
    (a) => `${a.signer ? 's' : ''}${a.writable ? 'w' : a.signer ? '' : 'r'} ${toBase58(a.address)}`,
  ),
  data: toHex(route.data).slice(2),
});

/** Where the pool keeps the tick array that starts at `start`. */
function tickArray(pool: SolanaAddress, start: number): SolanaAddress {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setInt32(0, start);
  return programAddress(PROGRAM, ['tick_array', keyBytes(pool), bytes]).address;
}

const trading = Object.keys(pools).filter((name) => pools[name]!.swaps.length > 0);

describe('the accounts a price of a pool takes', () => {
  it('are the pool’s own and its nearest tick arrays: the same whatever is traded, and few', () => {
    for (const name of Object.keys(pools)) {
      const { address, accounts } = held(name);
      const needs = clmm.needs(address, accounts.get(address)!)!;
      expect(new Set(needs).size, name).toBe(needs.length);
      expect(needs.length, name).toBeLessThanOrEqual(26);
      expect([address, ...needs].map(toBase58), name).toEqual(
        expect.arrayContaining(Object.keys(pools[name]!.accounts)),
      );
      expect(needs, name).toContain(CLOCK);
    }
  });

  it.each([
    ['dense', 1, 9],
    ['classic', 10, 5],
    ['fixedFee', 60, 3],
  ])(
    'go further where an array covers less of the price: %s, spacing %i',
    (name, spacing, most) => {
      const { address, accounts } = held(name);
      const account = accounts.get(address)!;
      expect(new DataView(account.data.buffer).getUint16(235, true)).toBe(spacing);
      // Every array the pool's own bitmap can know is there.
      const full = changed(accounts, address, 904, new Uint8Array(128).fill(255)).get(address)!;
      const own = Math.floor(new DataView(account.data.buffer).getInt32(269, true) / 60 / spacing);
      const near = Array.from({ length: 2 * most + 1 }, (_, i) => own - most + i);
      const named = new Set(clmm.needs(address, full));
      expect(near.map((n) => named.has(tickArray(address, n * 60 * spacing)))).toEqual(
        near.map(() => true),
      );
      const beyond = [own - most - 1, own + most + 1];
      expect(beyond.map((n) => named.has(tickArray(address, n * 60 * spacing)))).toEqual([
        false,
        false,
      ]);
    },
  );

  it('reach past the pool’s own bitmap, where only the arrays next to the price can be named', () => {
    const { address, accounts } = held('beyondBitmap');
    const pool = new DataView(accounts.get(address)!.data.buffer);
    const own = Math.floor(pool.getInt32(269, true) / 60);
    expect(own).toBeGreaterThan(511);
    const needs = clmm.needs(address, accounts.get(address)!)!;
    const near = Array.from({ length: 9 }, (_, i) => i + 1);
    const arrays = [own, ...near.map((n) => own - n), ...near.map((n) => own + n)];
    expect(needs.slice(-19)).toEqual(arrays.map((n) => tickArray(address, n * 60)));
  });

  it('are none for anything but a pool of the program', () => {
    const { address, accounts } = held('classic');
    const { owner, data } = accounts.get(address)!;
    expect(clmm.needs(address, { owner: TOKEN_PROGRAM, data })).toBeNull();
    expect(clmm.needs(address, { owner, data: data.slice(1) })).toBeNull();
    expect(clmm.needs(address, { owner, data: concatBytes(Uint8Array.of(0), data.slice(1)) })).toBe(
      null,
    );
  });
});

describe('a quote, against the mainnet’s own simulation', () => {
  it('has pools of every kind to compare with', () => {
    expect(trading).toHaveLength(15);
    const swaps = trading.flatMap((name) => pools[name]!.swaps);
    expect(swaps).toHaveLength(154);
  });

  it.each(trading)('is the same to the last unit: %s', (name) => {
    const { address, accounts, swaps } = held(name);
    for (const { sell, amount, arrived, units, now } of swaps) {
      const pool = clmm.open(address, snapshotOf(at(accounts, now)))!;
      const quote = pool.quote(pool.mints[sell], BigInt(amount));
      expect(quote?.out, `${amount} of token ${sell}`).toBe(BigInt(arrived));
      expect(quote!.units).toBeGreaterThanOrEqual(units);
      expect(quote!.units).toBeLessThanOrEqual(900_000);
    }
  });

  it('takes the dynamic fee of the second in the snapshot', () => {
    const { address, accounts, swaps } = held('groups');
    const { amount } = swaps.find((s) => s.sell === 0 && BigInt(s.amount) > 1_000_000n)!;
    const view = new DataView(accounts.get(address)!.data.buffer);
    const [filter, decay] = [view.getUint16(1096, true), view.getUint16(1098, true)];
    const updated = view.getBigUint64(1122, true);
    // As if the last swap had moved the price by ten groups.
    const moved = u64(100_000n).slice(0, 4);
    const busy = changed(changed(accounts, address, 1114, moved), address, 1118, moved);
    const outAfter = (seconds: number) => {
      const pool = clmm.open(address, snapshotOf(at(busy, updated + BigInt(seconds))))!;
      return pool.quote(pool.mints[0], BigInt(amount))!.out;
    };
    expect(outAfter(filter - 1)).toBeLessThan(outAfter(filter));
    expect(outAfter(filter)).toBe(outAfter(decay - 1));
    expect(outAfter(decay - 1)).toBeLessThan(outAfter(decay));
    expect(outAfter(decay)).toBe(outAfter(1_000_000));
    expect(outAfter(-1)).toBe(outAfter(filter - 1));
  });

  it('takes the transfer fee of the epoch in the snapshot', () => {
    const { address, accounts } = held('transferFee');
    const pool = opened('transferFee');
    const mint = pool.mints.find((m) => accounts.get(m)!.owner === TOKEN_2022_PROGRAM)!;
    const { data } = accounts.get(mint)!;
    const fee = data.findIndex(
      (_, i) => i >= 166 && data[i] === 1 && data[i + 1] === 0 && data[i + 2] === 108,
    );
    const free = changed(accounts, mint, fee + 4 + 90 + 16, u16(0));
    const before = changed(free, CLOCK, 16, u64(0n));
    const sold = 1_000_000_000_000n;
    const outOf = (from: Accounts) =>
      clmm.open(address, snapshotOf(from))!.quote(mint, sold)?.out ?? 0n;
    expect(outOf(accounts)).toBeLessThan(outOf(free));
    expect(outOf(changed(before, mint, fee + 4 + 90, u64(9n)))).toBeLessThan(outOf(free));
  });
});

describe('an amount a pool cannot take', () => {
  it('has no quote: nothing, less than nothing, more than there is of a token, or another token', () => {
    for (const name of trading) {
      const pool = opened(name);
      for (const mint of pool.mints) {
        for (const amount of [0n, -1n, U64_MAX, U64_MAX + 1n, 1n << 200n]) {
          expect(pool.quote(mint, amount), `${name} ${amount}`).toBeNull();
        }
      }
      expect(pool.quote(MEMO, 1_000_000n)).toBeNull();
      expect(pool.hop(MEMO, AUTHORITY)).toBeNull();
    }
  });

  it('has no quote when it buys nothing', () => {
    const pool = opened('transferFee');
    const { swaps } = held('transferFee');
    const least = swaps.filter((s) => s.sell === 1)[0]!;
    expect(least.arrived).toBe('1');
    expect(pool.quote(pool.mints[1], BigInt(least.amount) / 2n)).toBeNull();
    expect(pool.quote(pool.mints[1], 1n)).toBeNull();
  });

  it('has no quote when nothing is offered in its direction', () => {
    const { address, accounts } = held('classic');
    const tick = new DataView(accounts.get(address)!.data.buffer).getInt32(269, true);
    const own = Math.floor(tick / 600) + 512;
    const bitmap = accounts.get(address)!.data.slice(904, 1032);
    // Only what lies above the price stays.
    bitmap.fill(0, 0, own >> 3);
    bitmap[own >> 3]! &= 0xfe << (own & 7);
    const pool = clmm.open(address, snapshotOf(changed(accounts, address, 904, bitmap)))!;
    expect(pool.quote(pool.mints[0], 1_000_000n)).toBeNull();
    expect(pool.hop(pool.mints[0], AUTHORITY)).toBeNull();
    expect(pool.quote(pool.mints[1], 1_000_000n)).not.toBeNull();
    expect(pool.hop(pool.mints[1], AUTHORITY)).not.toBeNull();
  });

  it('has a quote up to one amount and none above it', () => {
    for (const name of trading) {
      const pool = opened(name);
      for (const mint of pool.mints) {
        let [covered, refused] = [0n, U64_MAX];
        while (refused - covered > 1n) {
          const middle = (covered + refused) / 2n;
          const quote = pool.quote(mint, middle);
          if (quote || (covered === 0n && middle < 100_000n)) covered = middle;
          else refused = middle;
        }
        const outs = [covered / 100n, covered / 2n, covered].map((a) => pool.quote(mint, a)?.out);
        const paid = outs.filter((out) => out !== undefined);
        expect(paid, name).toEqual([...paid].sort((a, b) => (a < b ? -1 : 1)));
        for (const more of [refused + 1n, refused * 2n]) expect(pool.quote(mint, more)).toBeNull();
      }
    }
  });

  it('has no quote when a tick array it reaches was not read, and one while it stops short of it', () => {
    const { address, accounts, swaps } = held('classic');
    const large = swaps.filter((s) => s.sell === 0).at(-1)!;
    const small = swaps.filter((s) => s.sell === 0)[1]!;
    const tick = new DataView(accounts.get(address)!.data.buffer).getInt32(269, true);
    const next = tickArray(address, (Math.floor(tick / 600) - 1) * 600);
    expect(accounts.get(next)).toBeTruthy();
    const pool = clmm.open(address, snapshotOf(new Map(accounts).set(next, null)))!;
    expect(pool.quote(pool.mints[0], BigInt(large.amount))).toBeNull();
    expect(pool.quote(pool.mints[0], BigInt(small.amount))?.out).toBe(BigInt(small.arrived));
  });

  it('is quoted as far as the last array there can be, some of which lies below the lowest price', () => {
    const { address, accounts } = held('fixedFee');
    const { data } = accounts.get(address)!;
    const config = toHex(data.slice(9, 41));
    const lowest = (spacing: number) => Math.floor(-443_636 / (60 * spacing));
    // Its last tick is still below the lowest one there is.
    const spacing = Array.from({ length: 500 }, (_, i) => i + 15).find(
      (s) => lowest(s) * 60 * s + 59 * s < -443_636,
    )!;
    const only = new Uint8Array(128);
    const bit = lowest(spacing) + 512;
    only[bit >> 3] = 1 << (bit & 7);
    const said = [
      [address, 235, u16(spacing)],
      [config, 51, u16(spacing)],
      [address, 904, only],
    ] as const;
    const from = said.reduce((all, [of, start, bytes]) => changed(all, of, start, bytes), accounts);
    const pool = clmm.open(address, snapshotOf(from))!;
    expect(pool.quote(pool.mints[0], U64_MAX)!.out).toBeGreaterThan(0n);
  });

  it('gets no route either', () => {
    const { mintIn, accounts } = takerOf('classic', 0);
    expect(() => opened('classic').swap(mintIn, 0n, accounts)).toThrow(RangeError);
    expect(() => opened('classic').swap(mintIn, U64_MAX, accounts)).toThrow(RangeError);
    expect(() => opened('classic').swap(MEMO, 1_000_000n, accounts)).toThrow(RangeError);
  });
});

describe('the call that swaps', () => {
  it('is the one the mainnet took in the simulations', () => {
    let compared = 0;
    for (const name of trading) {
      const { address, accounts, swaps } = held(name);
      for (const { sell, amount, now, route } of swaps) {
        if (!route) continue;
        const pool = clmm.open(address, snapshotOf(at(accounts, now)))!;
        const taker = takerOf(name, sell);
        const call = pool.swap(taker.mintIn, BigInt(amount), taker.accounts);
        expect(call.program).toBe(PROGRAM);
        expect(written(call), `${name} ${amount}`).toEqual(route);
        compared++;
      }
    }
    expect(compared).toBe(29);
  });

  it('has the authority as its only signer, never writable, and no account twice', () => {
    for (const name of trading) {
      for (const { sell, amount } of pools[name]!.swaps) {
        const taker = takerOf(name, sell);
        const pool = opened(name);
        if (!pool.quote(taker.mintIn, BigInt(amount))) continue;
        const { accounts } = pool.swap(taker.mintIn, BigInt(amount), taker.accounts);
        expect(accounts[0]).toEqual({ address: AUTHORITY, writable: false, signer: true });
        expect(accounts.slice(1).some((a) => a.signer || a.address === AUTHORITY)).toBe(false);
        expect(new Set(accounts.map((a) => a.address)).size).toBe(accounts.length);
      }
    }
  });

  it('is the shorter instruction for two tokens of the older program', () => {
    const taker = takerOf('classic', 1);
    const { address } = held('classic');
    const { accounts, data } = opened('classic').swap(taker.mintIn, 0x0102n, taker.accounts);
    expect(toHex(data)).toBe(
      `0xf8c69e91e17587c8${'0201000000000000'}${'00'.repeat(8)}${'00'.repeat(16)}01`,
    );
    expect(accounts[2]).toEqual({ address, writable: true, signer: false });
    expect(accounts[8]?.address).toBe(TOKEN_PROGRAM);
    expect(accounts.map((a) => a.address)).not.toContain(TOKEN_2022_PROGRAM);
  });

  it('names both token programs, the memo program and the mints for a token of the newer one', () => {
    const taker = takerOf('token2022', 0);
    const { accounts, data } = opened('token2022').swap(taker.mintIn, 1_000_000n, taker.accounts);
    expect(toHex(data)).toBe(
      `0x2b04ed0b1ac91e62${'40420f0000000000'}${'00'.repeat(8)}${'00'.repeat(16)}01`,
    );
    expect(accounts.slice(8, 13)).toEqual(
      [TOKEN_PROGRAM, TOKEN_2022_PROGRAM, MEMO, taker.mintIn, taker.mintOut].map((address) => ({
        address,
        writable: false,
        signer: false,
      })),
    );
  });

  it('passes the bitmap extension only when an array beyond the pool’s own bitmap is in it', () => {
    const extension = (name: string) =>
      programAddress(PROGRAM, ['pool_tick_array_bitmap_extension', keyBytes(held(name).address)])
        .address;
    const passes = (name: string, sell: 0 | 1) => {
      const taker = takerOf(name, sell);
      const route = opened(name).swap(taker.mintIn, 1_000_000_000n, taker.accounts);
      return route.accounts.some((a) => a.address === extension(name) && a.writable);
    };
    expect(passes('classic', 0)).toBe(false);
    expect(passes('beyondBitmap', 0)).toBe(true);
    expect(passes('beyondBitmap', 1)).toBe(true);
    expect(passes('farArray', 1)).toBe(true);
  });
});

describe('a part of a call of the routing program', () => {
  it('names the pool’s accounts and every tick array a quote may come to, in the order of the swap', () => {
    const { address, accounts } = held('classic');
    const pool = opened('classic');
    const { data } = accounts.get(address)!;
    const field = (from: number) => toHex(data.slice(from, from + 32));
    const own = Math.floor(new DataView(data.buffer).getInt32(269, true) / 600);
    const [r, w] = [false, true].map((writable) => (a: SolanaAddress) => ({
      address: a,
      writable,
      signer: false,
    })) as [(a: SolanaAddress) => object, (a: SolanaAddress) => object];
    const target = fromBase58('7YttLkHDoNj9wyDur5pM1ejNaAvT9X4eqaYcHQqtj2G5');
    const arrays = [1, 0, -1, -2, -3, -4].map((n) => w(tickArray(address, (own + n) * 600)));
    expect(pool.hop(pool.mints[0], target)).toEqual([
      r(PROGRAM),
      w(target),
      r(pool.mints[0]),
      r(pool.mints[1]),
      r(field(9)),
      w(address),
      w(field(137)),
      w(field(169)),
      w(field(201)),
      r(MEMO),
      ...arrays,
    ]);
    const back = pool.hop(pool.mints[1], target)!;
    expect(back[2]!.address).toBe(pool.mints[1]);
    expect(back[6]!.address).toBe(field(169));
    expect(back.slice(10).map((a) => a.address)).toEqual(
      [-1, 0, 1, 2, 3, 4].map((n) => tickArray(address, (own + n) * 600)),
    );
  });

  it('holds every array of any route it stands for, and nobody signs in it', () => {
    for (const name of trading) {
      const pool = opened(name);
      for (const { sell, amount } of pools[name]!.swaps) {
        const taker = takerOf(name, sell);
        if (!pool.quote(taker.mintIn, BigInt(amount))) continue;
        const hop = pool.hop(taker.mintIn, taker.accounts.target)!;
        const route = pool.swap(taker.mintIn, BigInt(amount), taker.accounts);
        const inHop = hop.map((a) => a.address);
        const spare = route.accounts.at(-1)!.address;
        const missing = route.accounts
          .slice(9)
          .filter((a) => a.writable && a.address !== spare && !inHop.includes(a.address));
        expect(missing, name).toEqual([]);
        expect(hop.some((a) => a.signer)).toBe(false);
        expect(new Set(inHop).size).toBe(inHop.length);
      }
    }
  });
});

describe('a pool that must not be used', () => {
  const { address, accounts } = held('token2022');
  const { data } = accounts.get(address)!;
  const field = (from: number) => toHex(data.slice(from, from + 32));
  const [mint0, mint1, vault0, vault1] = [field(73), field(105), field(137), field(169)] as const;
  const opens = (from: Accounts) => clmm.open(address, snapshotOf(from)) !== null;

  it('is open as it was read', () => {
    expect(opens(accounts)).toBe(true);
    expect(clmm.open(address, snapshotOf(accounts))).toMatchObject({
      venue: 'clmm',
      address,
      mints: [mint0, mint1],
    });
  });

  it('has its swaps turned off', () => {
    const off = held('turnedOff');
    expect(clmm.open(off.address, snapshotOf(off.accounts))).toBeNull();
    expect(opens(changed(accounts, address, 389, [0b10000]))).toBe(false);
    expect(opens(changed(accounts, address, 389, [0b101111]))).toBe(true);
  });

  it('is not open yet', () => {
    const time = 1_900_000_000n;
    const later = changed(at(accounts, time), address, 1080, u64(time));
    expect(opens(later)).toBe(false);
    expect(opens(at(later, time + 1n))).toBe(true);
  });

  it('takes its fee in a way that is not known', () => {
    expect(opens(changed(accounts, address, 390, [3]))).toBe(false);
  });

  it('says things about its price no pool of the program can say', () => {
    const view = new DataView(data.buffer);
    const [tick, spacing] = [view.getInt32(269, true), view.getUint16(235, true)];
    const u128 = (value: bigint) => concatBytes(u64(value & U64_MAX), u64(value >> 64n));
    const i32 = (value: number) => new Uint8Array(Int32Array.of(value).buffer);
    const saying = (from: number, bytes: Uint8Array) => changed(accounts, address, from, bytes);
    const priced = (value: bigint) => saying(253, u128(value));
    // The price of a tick, up to that of the next one, which a falling price stops at.
    expect(opens(priced(sqrtPriceAt(tick)))).toBe(true);
    expect(opens(priced(sqrtPriceAt(tick + 1)))).toBe(true);
    const impossible = [
      priced(0n),
      priced(sqrtPriceAt(tick) - 1n),
      priced(sqrtPriceAt(tick + 1) + 1n),
      priced((1n << 128n) - 1n),
      saying(269, i32(tick + 5)),
      saying(269, i32(443_636)),
      saying(269, i32(2_147_483_647)),
      saying(269, i32(-2_147_483_648)),
      saying(235, u16(0)),
      saying(235, u16(spacing + 1)),
    ];
    expect(impossible.map(opens)).toEqual(impossible.map(() => false));
    expect(clmm.needs(address, saying(235, u16(0)).get(address)!)).toBeNull();
  });

  it('takes all of an amount, or more, as its fee', () => {
    const config = field(9);
    const taking = (fee: number) =>
      changed(accounts, config, 47, new Uint8Array(Uint32Array.of(fee).buffer));
    expect(opens(taking(999_999))).toBe(true);
    expect([1_000_000, 4_294_967_295].map((fee) => opens(taking(fee)))).toEqual([false, false]);
  });

  it('has a vault that is frozen or missing', () => {
    for (const vault of [vault0, vault1]) {
      expect(opens(changed(accounts, vault, 108, [2]))).toBe(false);
      expect(opens(new Map(accounts).set(vault, null))).toBe(false);
    }
  });

  it('has a token that is paused, starts accounts frozen, calls a program or is no token', () => {
    const newer = accounts.get(mint0)!.owner === TOKEN_2022_PROGRAM ? mint0 : mint1;
    const mint = accounts.get(newer)!;
    const extended = (type: number, value: Uint8Array) => {
      const body = concatBytes(
        mint.data.slice(0, 82),
        new Uint8Array(83),
        Uint8Array.of(1),
        u16(type),
        u16(value.length),
        value,
      );
      return new Map(accounts).set(newer, { ...mint, data: body });
    };
    const flagged = (last: number) => concatBytes(new Uint8Array(32), Uint8Array.of(last));
    const hook = (program: number) =>
      concatBytes(new Uint8Array(32), new Uint8Array(32).fill(program));
    expect(opens(extended(26, flagged(0)))).toBe(true);
    expect(opens(extended(26, flagged(1)))).toBe(false);
    expect(opens(extended(6, Uint8Array.of(1)))).toBe(true);
    expect(opens(extended(6, Uint8Array.of(2)))).toBe(false);
    expect(opens(extended(14, hook(0)))).toBe(true);
    expect(opens(extended(14, hook(7)))).toBe(false);
    expect(opens(new Map(accounts).set(newer, null))).toBe(false);
  });

  it('is none of the program’s, or lacks its settings, its clock or its bitmap extension', () => {
    const config = field(9);
    expect(opens(new Map(accounts).set(address, null))).toBe(false);
    expect(opens(new Map(accounts).set(address, { owner: TOKEN_PROGRAM, data }))).toBe(false);
    expect(opens(new Map(accounts).set(config, null))).toBe(false);
    expect(opens(changed(accounts, config, 0, [0]))).toBe(false);
    expect(opens(new Map(accounts).set(CLOCK, null))).toBe(false);
    const beyond = held('beyondBitmap');
    const extension = programAddress(PROGRAM, [
      'pool_tick_array_bitmap_extension',
      keyBytes(beyond.address),
    ]).address;
    const without = snapshotOf(new Map(beyond.accounts).set(extension, null));
    expect(clmm.open(beyond.address, without)).toBeNull();
  });

  it('has no quote from a tick array of another pool or place', () => {
    const { swaps } = held('token2022');
    const { amount } = swaps.find((s) => s.sell === 0)!;
    const tick = new DataView(data.buffer).getInt32(269, true);
    const own = tickArray(address, Math.floor(tick / 600) * 600);
    const wrong = [changed(accounts, own, 8, [0, 0]), changed(accounts, own, 40, [1])];
    for (const from of [...wrong, new Map(accounts).set(own, null)]) {
      const pool = clmm.open(address, snapshotOf(from));
      expect(pool?.quote(pool.mints[0], BigInt(amount)) ?? null).toBeNull();
    }
  });
});

describe('the price at a tick', () => {
  it('is that of the program at zero, at both ends and in between', () => {
    expect(sqrtPriceAt(0)).toBe(1n << 64n);
    expect(sqrtPriceAt(-443_636)).toBe(4_295_048_016n);
    expect(sqrtPriceAt(443_636)).toBe(79_226_673_521_066_979_257_578_248_091n);
    for (let tick = -443_636; tick < 443_636; tick += 997) {
      expect(sqrtPriceAt(tick)).toBeLessThan(sqrtPriceAt(tick + 1));
    }
  });

  it('is never beyond the last ticks', () => {
    expect(() => sqrtPriceAt(443_637)).toThrow(RangeError);
    expect(() => sqrtPriceAt(-443_637)).toThrow(RangeError);
  });
});

describe('what is lost in rounding', () => {
  const falling = { selling0: true, feeOnInput: true };
  const rising = { selling0: false, feeOnInput: true };

  it('stays with the pool when a small amount does not move a deep one', () => {
    const [price, deep] = [1n << 64n, 1n << 70n];
    for (const side of [falling, rising]) {
      const target = sqrtPriceAt(side.selling0 ? -10 : 10);
      expect(sellTowards(target, price, deep, 1n, 0n, side)).toEqual({
        reached: false,
        paid: 1n,
        received: 0n,
      });
    }
  });

  it('stays with the orders at a tick, whose price is rounded against the buyer', () => {
    const price = (1n << 40n) + 1n;
    const many = 1n << 63n;
    // The square of the price is just above 65,536: token 1 buys at 65,537 and token 0 sells at 65,536 of 2^64.
    expect(fillOrders(many, price, 1n, 0n, rising).received).toBe((1n << 64n) / 65_537n);
    expect(fillOrders(many, price, (1n << 48n) - 1n, 0n, falling).received).toBe(0n);
    expect(fillOrders(many, price, 1n << 48n, 0n, falling).received).toBe(1n);
  });

  it('takes nothing from orders without an amount, and from an amount without orders', () => {
    const price = 1n << 64n;
    expect(fillOrders(0n, price, 9n, 0n, rising)).toEqual({ paid: 0n, received: 0n, left: 0n });
    expect(fillOrders(7n, price, 0n, 0n, rising)).toEqual({ paid: 0n, received: 0n, left: 7n });
    expect(fillOrders(7n, price, 9n, 0n, rising)).toEqual({ paid: 7n, received: 7n, left: 0n });
  });
});
