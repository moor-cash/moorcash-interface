import { beforeAll, describe, expect, it } from 'vitest';

import {
  MemoryStore,
  Scanner,
  TransactionBuilder,
  deriveShieldedKeys,
  encodeAddress,
  newPaymentAddress,
  packEvents,
  packHistory,
} from '../src/index';
import type { NoteFinder, ScanKernel, ShieldedKeys } from '../src/index';
import { isEncryptedTo } from '../src/encryption';
import { slowKernel } from '../src/scan-kernel';
import { nodesOver } from '../src/note-tree';
import { isOutput, unpackEvents } from '../src/pool-page';
import { fieldBytes } from '../src/field-bytes';
import {
  DAI,
  FakeChain,
  USDC,
  chain,
  compiledKernel,
  daiAsset,
  domain,
  feeAsset,
  poolContext,
  quickFinder,
  stubProver,
  usdcAsset,
} from './fake-chain';

const [alice, bob, carol] = [1, 2, 3].map((seed) =>
  deriveShieldedKeys(new Uint8Array(64).fill(seed), chain),
) as [ShieldedKeys, ShieldedKeys, ShieldedKeys];

let kernel: ScanKernel;
let pool: FakeChain;

/** Every kind of transaction, by two people who pay each other, among those of a third. */
async function busyPool() {
  const made = new FakeChain();
  const builders = await Promise.all(
    [alice, bob].map(async (keys) => {
      made.fund(keys, [
        [900n, usdcAsset],
        [700n, usdcAsset],
        [600n, usdcAsset],
        [10n ** 18n, feeAsset],
      ]);
      const scanner = await Scanner.open({
        keys,
        domain,
        source: made,
        store: new MemoryStore(),
        confirmations: 0n,
      });
      const builder = new TransactionBuilder({
        keys,
        pool: poolContext,
        scanner,
        prover: stubProver,
      });
      return { scanner, builder };
    }),
  );
  const act = async (
    who: 0 | 1,
    build: (b: TransactionBuilder) => Promise<Parameters<FakeChain['include']>[0]>,
  ) => {
    const { scanner, builder } = builders[who]!;
    await scanner.sync();
    made.include(await build(builder));
    for (let i = 0; i < 2; i++) made.fund(carol, [[3n, usdcAsset]]);
  };
  const [a, b] = [alice, bob].map((keys) => encodeAddress(newPaymentAddress(keys))) as [
    string,
    string,
  ];
  await act(0, (x) => x.merge({ token: USDC, amount: 2_000n }));
  await act(1, (x) => x.deposit({ token: USDC, amount: 40n }));
  await act(0, (x) => x.send({ to: b, token: USDC, amount: 300n, memo: Uint8Array.of(7) }));
  await act(1, (x) => x.send({ to: a, token: USDC, amount: 25n }));
  made.swapRate = [3n, 2n];
  await act(0, (x) =>
    x.swap({ tokenIn: USDC, amount: 200n, tokenOut: DAI, minOut: 250n, route: { fees: [500] } }),
  );
  await act(1, (x) => x.withdraw({ token: USDC, amount: 1_000n, recipient: DAI }));
  await act(0, (x) => x.deposit({ token: USDC, amount: 9n }));
  await act(0, (x) => x.withdraw({ token: USDC, amount: 500n, recipient: USDC }));
  return made;
}

/** Reads every event, as if each transaction could be the account's own. */
const everything =
  (keys: ShieldedKeys): NoteFinder =>
  async (page) => {
    const { events } = unpackEvents(page);
    const notes = events.filter(isOutput);
    const leaves = fieldBytes(notes.map(({ commitment }) => commitment));
    return {
      log: events,
      received: events.flatMap((e, i) =>
        isOutput(e) && isEncryptedTo(e.ciphertext, keys.ivk) ? [i] : [],
      ),
      leaves,
      nodes: await nodesOver(notes[0]?.leafIndex ?? 0, leaves, 32, (level, row) =>
        slowKernel.parents(level, row),
      ),
    };
  };

async function scanned(
  keys: ShieldedKeys,
  findNotes: NoteFinder,
  options: Partial<Parameters<typeof Scanner.open>[0]> = {},
) {
  const store = new MemoryStore();
  const scanner = await Scanner.open({
    keys,
    domain,
    source: pool,
    store,
    confirmations: 0n,
    findNotes,
    ...options,
  });
  await scanner.sync();
  const { tree, nextBlock, ...saved } = (await store.load())!;
  expect(scanner.tree.root).toBe(pool.tree.root);
  return { ...saved, nextBlock, leaves: Buffer.concat(tree.map((part) => part.leaves)) };
}

beforeAll(async () => {
  kernel = await compiledKernel();
  pool = await busyPool();
}, 60_000);

describe('a scan that leaves out other people', () => {
  it.each([
    ['of someone who did everything', () => alice],
    ['of someone they paid', () => bob],
    ['of someone who was only paid', () => carol],
    ['of nobody there', () => deriveShieldedKeys(new Uint8Array(64).fill(9), chain)],
  ])('knows all that a full one does, %s', async (_who, of) => {
    const keys = of();
    const full = await scanned(keys, everything(keys));
    for (const pageSize of [1n, 7n, 1_000n]) {
      const quick = quickFinder(keys);
      expect(await scanned(keys, quick, { pageSize })).toEqual(full);
    }
    if (keys === alice) {
      expect(full.swaps).toHaveLength(1);
      expect(full.sent).toHaveLength(1);
      expect(full.transfers.map(({ kind }) => kind)).toEqual(['deposit', 'withdrawal']);
      expect(full.notes.some(({ note }) => note.assetId === daiAsset)).toBe(true);
    }
  });

  it('knows the same from packed parts, in any number of them', async () => {
    const full = await scanned(alice, everything(alice));
    const quick = quickFinder(alice);
    const to = pool.block;
    for (const size of [5, 23, 10_000]) {
      const parts = await packHistory(pool.log, to, kernel, size);
      const packed = parts.map(({ bytes, ...part }) => ({
        ...part,
        load: () => Promise.resolve(bytes),
      }));
      const ahead = {
        packed,
        firstPaid: undefined,
        leaves: undefined,
        held: 0,
        forget() {},
        forgetRead() {},
      };
      expect(await scanned(alice, quick, { ahead })).toEqual(full);
    }
    const [longer, shorter] = await Promise.all(
      [pool.log, pool.log.slice(0, -30)].map((log) => packHistory(log, to, kernel, 23)),
    );
    // What was packed before stays as it was.
    expect(shorter!.length).toBeGreaterThan(3);
    const whole = shorter!.slice(0, -1).map(({ bytes }) => bytes);
    expect(longer!.slice(0, whole.length).map(({ bytes }) => bytes)).toEqual(whole);
    expect(packEvents(pool.log).length).toBeLessThan(
      longer!.reduce((n, p) => n + p.bytes.length, 0),
    );
  });
});
