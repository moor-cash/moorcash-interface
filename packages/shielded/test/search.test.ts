import { beforeAll, describe, expect, it } from 'vitest';

import { deriveShieldedKeys, encodeAddress, newPaymentAddress } from '../src/index';
import type { PoolEvent, PreparedTransaction, ShieldedKeys } from '../src/index';
import { GROUP_HEADER_BYTES, GroupBuilder, ROW_COUNT_AT } from '../src/pool-list';
import { RECEIVED, SENT } from '../src/pool-page';
import { slowKernel } from '../src/scan-kernel';
import type { ScanKernel } from '../src/scan-kernel';
import { DAI, FakeChain, USDC, accountOn, chain, compiledKernel, usdcAsset } from './fake-chain';

const [alice, bob, carol] = [1, 2, 3].map((seed) =>
  deriveShieldedKeys(new Uint8Array(64).fill(seed), chain),
) as [ShieldedKeys, ShieldedKeys, ShieldedKeys];
const to = (keys: ShieldedKeys) => encodeAddress(newPaymentAddress(keys));

/** A little of everything alice does, after a deposit made before there were marks. */
async function history() {
  const { builder, source } = await accountOn(new FakeChain(), alice);
  const include = (tx: PreparedTransaction) => {
    source.include(tx);
    builder.release(tx);
  };
  include(await builder.deposit({ token: USDC, amount: 1_000_000n }));
  include(await builder.send({ to: to(bob), token: USDC, amount: 5n }));
  source.block += 1n;
  const both = [bob, carol].map((keys) => ({ to: to(keys), amount: 3n }));
  include(await builder.sendMany({ token: USDC, payments: both }));
  include(
    await builder.swap({
      ...{ tokenIn: USDC, tokenOut: DAI, amount: 1_000n, minOut: 500n },
      route: { fees: [500] },
      recipients: [{ to: to(carol), amount: 200n }],
    }),
  );
  source.fund(bob, [[1n, usdcAsset]]);
  return source.log;
}

const groupOf = (events: readonly PoolEvent[]) => {
  const list = new GroupBuilder();
  list.add(events);
  return list.open;
};

describe.each([
  ['compiled', () => compiledKernel()],
  ['in JavaScript', () => Promise.resolve(slowKernel)],
])('the search through the list, %s', (_, load) => {
  let kernel: ScanKernel;
  let group: Uint8Array;
  beforeAll(async () => {
    kernel = await load();
    group = groupOf(await history());
  }, 60_000);

  it('finds what an account made and what it was paid, and tells the two apart', async () => {
    const found = async (keys: ShieldedKeys) => [...(await kernel.search(keys, group))];
    const of = await found(alice);
    // Before the marks, then a deposit, two sends and a swap; what is in it for alice herself says so as well.
    expect(of[0]).toBe(RECEIVED);
    expect(of.slice(1, 5).map((ways) => ways & SENT)).toEqual([SENT, SENT, SENT, SENT]);
    expect((await found(bob)).map((ways) => ways & RECEIVED).slice(1)).toEqual([0, 1, 1, 0, 1]);
    expect((await found(carol)).slice(1, 5)).toEqual([0, 0, RECEIVED, RECEIVED]);
  });

  it('refuses rows that end too early or go on too long', () => {
    const search = async (bytes: Uint8Array) => kernel.search(alice, bytes);
    return Promise.all([
      expect(search(group.slice(0, -1))).rejects.toThrow(RangeError),
      expect(search(Uint8Array.of(...group, 0))).rejects.toThrow(RangeError),
    ]);
  });
});

it('finds the same in JavaScript as compiled, in rows of noise too', async () => {
  const compiled = await compiledKernel();
  const events = await history();
  const lengths = [12, 47, 152, 170, 8];
  const rows = Array.from({ length: 300 }, (_, i) => {
    const kind = i % 5;
    const row = crypto.getRandomValues(new Uint8Array(1 + lengths[kind]!));
    row[0] = kind;
    // Every other one starts with keys that are points, so that something is made of them.
    const epk = events.flatMap((e) => ('ciphertext' in e ? [e.ciphertext.subarray(0, 32)] : []));
    if (i % 2 === 0 && kind > 0 && kind < 4) row.set(epk[i % epk.length]!, kind === 3 ? 1 : 13);
    return row;
  });
  const noise = Buffer.concat([new Uint8Array(GROUP_HEADER_BYTES), ...rows]);
  noise.writeUInt16LE(rows.length, ROW_COUNT_AT);
  for (const group of [new Uint8Array(noise), groupOf(events)]) {
    for (const keys of [alice, bob, carol]) {
      expect(await slowKernel.search(keys, group)).toEqual(await compiled.search(keys, group));
    }
  }
});
