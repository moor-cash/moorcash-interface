import { readFileSync } from 'node:fs';

import { beforeAll, describe, expect, it } from 'vitest';

import { zeroAddress } from 'viem';

import { deriveShieldedKeys } from '../src/index';
import type { PoolEvent } from '../src/index';
import { findIn } from '../src/note-finder';
import type { FoundPage } from '../src/note-finder';
import { OUTPUT_BYTES, packEvents, unpackEvents } from '../src/pool-page';
import { RECEIVED, SENT } from '../src/pool-page';
import { loadScanKernel, slowKernel } from '../src/scan-kernel';
import type { ScanKernel } from '../src/scan-kernel';
import { DAI, FakeChain, USDC, chain, feeAsset, usdcAsset } from './fake-chain';

const [alice, bob, carol] = [1, 2, 3].map((seed) =>
  deriveShieldedKeys(new Uint8Array(64).fill(seed), chain),
) as [
  ReturnType<typeof deriveShieldedKeys>,
  ReturnType<typeof deriveShieldedKeys>,
  ReturnType<typeof deriveShieldedKeys>,
];

const wasm = readFileSync(new URL('../src/scan-kernel.wasm', import.meta.url));
let kernel: ScanKernel;
beforeAll(async () => {
  kernel = await loadScanKernel(wasm);
});

/** Bob's money, some of Alice's, and everything else a pool can log. */
function pool() {
  const made = new FakeChain();
  for (const [to, count] of [
    [bob, 3],
    [alice, 1],
    [bob, 12],
    [alice, 2],
    [bob, 1],
  ] as const) {
    for (let i = 0; i < count; i++)
      made.fund(to, [
        [5n, usdcAsset],
        [1n, feeAsset],
      ]);
  }
  const { blockNumber, logIndex } = made.log.at(-1)!;
  const bare = { blockNumber: blockNumber + 3n, logIndex: 2 };
  const events: PoolEvent[] = [
    ...made.log,
    {
      type: 'reserve',
      blockNumber,
      logIndex: logIndex + 1,
      move: 'paid',
      token: USDC,
      account: DAI,
      amount: 7n,
    },
    { type: 'reserve', ...bare, move: 'fee', token: zeroAddress, amount: 2n ** 127n },
    {
      type: 'settled',
      ...bare,
      logIndex: 300,
      account: USDC,
      transactionHash: `0x${'ab'.repeat(32)}`,
    },
  ];
  return { made, events };
}

describe('packed events', () => {
  it('come out as they went in', () => {
    const { events } = pool();
    const swap: PoolEvent[] = [
      {
        type: 'swap',
        blockNumber: 900n,
        logIndex: 0,
        blockTimestamp: 5n,
        tokenIn: USDC,
        tokenOut: DAI,
        amountIn: 1n,
        amountOut: 2n ** 100n,
        minOut: 0n,
        swapFee: 127n,
      },
      {
        type: 'surplus',
        blockNumber: 900n,
        logIndex: 128,
        blockTimestamp: 1n,
        leafIndex: 4_000_000_000,
        commitment: 9n,
        value: 128n,
        assetId: 2n ** 250n,
        ciphertext: new Uint8Array(348).fill(7),
      },
    ];
    const all = [...events, ...swap];
    expect(unpackEvents(packEvents(all)).events).toEqual(all);
    expect(unpackEvents(packEvents([])).events).toEqual([]);
  });

  it('keep the longer addresses and hashes of Solana, and its native coin', () => {
    const at = { blockNumber: 7n, transactionHash: `0x${'cd'.repeat(64)}` as const };
    const [mint, wallet] = [`0x${'5a'.repeat(32)}`, `0x${'c3'.repeat(32)}`] as const;
    const amounts = { amountIn: 1n, amountOut: 2n, minOut: 1n, swapFee: 0n };
    const events: PoolEvent[] = [
      { type: 'swap', ...at, logIndex: 0, tokenIn: zeroAddress, tokenOut: mint, ...amounts },
      { type: 'reserve', ...at, logIndex: 1, move: 'fee', token: zeroAddress, amount: 3n },
      {
        type: 'reserve',
        ...at,
        logIndex: 2,
        move: 'paid',
        token: mint,
        account: wallet,
        amount: 4n,
      },
    ];
    for (const some of [events, events.slice(1, 2)])
      expect(unpackEvents(packEvents(some)).events).toEqual(some);
  });

  it('take little more than the numbers in them', () => {
    const { made } = pool();
    const transactions = made.log.filter((e) => e.type === 'nullifier').length / 3;
    expect(packEvents(made.log).length / transactions).toBeLessThan(5 * OUTPUT_BYTES + 3 * 32 + 80);
  });

  it('are refused when the bytes are something else', () => {
    const bytes = packEvents(pool().events);
    expect(() => unpackEvents(new TextEncoder().encode('<!doctype html>'))).toThrow();
    expect(() => unpackEvents(bytes.subarray(0, -1))).toThrow();
    expect(() => unpackEvents(new Uint8Array())).toThrow();
  });

  it('hold zeros for a ciphertext no key can open', () => {
    const { made } = pool();
    const odd = made.log.map((e) =>
      e.type === 'commitment' && e.leafIndex === 3 ? { ...e, ciphertext: new Uint8Array(9) } : e,
    );
    const back = unpackEvents(packEvents(odd)).events;
    expect(
      back.filter((e, i) => JSON.stringify(e, text) !== JSON.stringify(made.log[i], text)),
    ).toHaveLength(1);
    expect(back.find((e) => e.type === 'commitment' && e.leafIndex === 3)).toMatchObject({
      ciphertext: new Uint8Array(348),
    });
  });
});
const text = (_: string, v: unknown) => (typeof v === 'bigint' ? `${v}` : v);

describe('the compiled kernel', () => {
  it('finds what the slow one finds, in any number of outputs', async () => {
    const { outputs } = unpackEvents(packEvents(pool().events));
    const damaged = outputs.slice();
    // One byte in every part of some outputs: commitment, point, note, its tag, the sender's part, its tag.
    [0, 33, 80, 260, 300, 379].forEach(
      (byte, i) => (damaged[(15 + i) * OUTPUT_BYTES + byte]! ^= 1),
    );
    for (const keys of [alice, bob, carol]) {
      for (const all of [outputs, damaged]) {
        const slow = await slowKernel.find(keys, all);
        expect(await kernel.find(keys, all)).toEqual(slow);
      }
    }
    const some = await kernel.find(alice, outputs);
    expect(some.filter((ways) => ways & RECEIVED)).toHaveLength(15);
    for (const count of [0, 1, 3, 5]) {
      const part = outputs.subarray(15 * OUTPUT_BYTES, (15 + count) * OUTPUT_BYTES);
      expect(await kernel.find(alice, part)).toEqual(some.slice(15, 15 + count));
    }
  });

  it('sees who sent an output', async () => {
    const { outputs } = unpackEvents(packEvents(pool().events));
    const sender = { ivk: carol.ivk, ovk: new Uint8Array(32) };
    expect((await kernel.find(sender, outputs)).every((ways) => ways === SENT)).toBe(true);
  });

  it('is refused when it does not run here', async () => {
    await expect(loadScanKernel(new Uint8Array(8))).rejects.toThrow();
  });
});

describe('findIn', () => {
  const others = (page: FoundPage) => page.log.flatMap((e) => (e.type === 'others' ? [e] : []));

  it('keeps the account and says little of the rest', async () => {
    const { events } = pool();
    const page = await findIn(packEvents(events), alice, kernel);
    expect(page.received).toHaveLength(15);
    expect(others(page).map(({ outputs, leafIndex }) => [leafIndex, outputs])).toEqual([
      [0, 15],
      [20, 60],
      [90, 5],
    ]);
    expect(
      others(page).map(({ nullifiers, times }) => [nullifiers.length / 96, times.length]),
    ).toEqual([
      [3, 3],
      [12, 12],
      [1, 1],
    ]);
    expect(page.log.at(-1)).toMatchObject({ type: 'settled', account: USDC });
    expect(page.leaves.length).toBe(95 * 32);
    expect(await findIn(packEvents(events), alice, slowKernel)).toEqual(page);
  });

  it('leaves out blocks that were read before', async () => {
    const { made, events } = pool();
    const from = made.log[5 * 8]!.blockNumber;
    const page = await findIn(packEvents(events), alice, kernel, from);
    const rest = events.filter((e) => e.blockNumber >= from);
    expect(page).toEqual(await findIn(packEvents(rest), alice, kernel));
  });

  it('hands over a transaction that is not whole as it is', async () => {
    const { made } = pool();
    const missing = made.log.filter((_, i) => i !== 5);
    const page = await findIn(packEvents(missing), alice, kernel);
    expect(page.log).toEqual(missing);
    const short = made.log.slice(0, 12);
    expect((await findIn(packEvents(short), alice, kernel)).log.slice(1)).toEqual(short.slice(8));
  });
});
