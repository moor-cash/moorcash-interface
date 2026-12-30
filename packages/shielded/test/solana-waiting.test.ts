import { zeroAddress } from 'viem';
import { describe, expect, it } from 'vitest';

import {
  MemoryStore,
  Scanner,
  TransactionBuilder,
  deriveShieldedKeys,
  encodeAddress,
  newPaymentAddress,
  tokenAssetId,
} from '../src/index';
import type { PreparedTransaction } from '../src/index';
import { fromHex } from '../src/bytes';
import { solanaRpc, solanaSource, waitingMoney } from '../src/solana/index';
import { stubProver } from './fake-chain';
import {
  DEPOSITOR,
  FakeSolana,
  LOCAL,
  RELAYER,
  USDC_MINT,
  pool,
  solanaDomain,
  solanaPool,
} from './fake-solana';

const SOL = 1_000_000_000n;
const NATIVE = solanaPool.feeAsset;
const USDC = tokenAssetId(LOCAL, USDC_MINT);
const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), LOCAL);
const bob = deriveShieldedKeys(new Uint8Array(64).fill(2), LOCAL);

async function open(node: FakeSolana, keys = alice) {
  const source = solanaSource(solanaRpc('http://node', { fetch: node.fetch }), pool, {
    chain: LOCAL,
    domain: solanaDomain,
  });
  const mainDiversifier = new Uint8Array(11).fill(3);
  const scanner = await Scanner.open({
    keys,
    source,
    store: new MemoryStore(),
    domain: solanaDomain,
    confirmations: 0n,
    mainDiversifier,
  });
  const builder = new TransactionBuilder({ keys, scanner, pool: solanaPool, prover: stubProver });
  await scanner.sync();
  const waiting = () =>
    waitingMoney(
      source.transactions().filter(({ slot }) => slot >= scanner.next),
      { keys, domain: solanaDomain, notes: scanner.notes(), mainDiversifier },
    );
  /** What the balance is, counting what waits for its root. */
  const worth = (asset: bigint) => scanner.balance(asset) + (waiting().change.get(asset) ?? 0n);
  return { scanner, builder, waiting, worth };
}

/** The same figures once a root covers everything, by which the ones shown before are judged. */
async function settled(node: FakeSolana, { scanner }: { scanner: Scanner }, asset: bigint) {
  node.advance();
  await scanner.sync();
  return scanner.balance(asset);
}

const include = (node: FakeSolana, tx: PreparedTransaction, amountOut?: bigint) =>
  node.include(fromHex(tx.data), RELAYER, amountOut);

async function withTenSol() {
  const node = new FakeSolana();
  const account = await open(node);
  const deposit = await account.builder.deposit({ token: zeroAddress, amount: 10n * SOL });
  node.include(fromHex(deposit.data), DEPOSITOR);
  await account.scanner.sync();
  return { node, account };
}

describe('money that waits for its root', () => {
  it('counts a deposit as soon as the network has it', async () => {
    const { node, account } = await withTenSol();
    expect(account.scanner.balance(NATIVE)).toBe(0n);
    expect(account.worth(NATIVE)).toBe(9_985_000_000n);
    expect(account.waiting().incoming, 'it is no payment by someone else').toEqual([]);
    expect(await settled(node, account, NATIVE)).toBe(9_985_000_000n);
    expect(account.waiting().change.size, 'counted once, not twice').toBe(0);
  });

  it('takes what was sent off at once, and shows it to who is paid', async () => {
    const { node, account } = await withTenSol();
    await settled(node, account, NATIVE);
    const theirs = await open(node, bob);
    const send = await account.builder.send({
      token: zeroAddress,
      amount: 2n * SOL,
      to: encodeAddress(newPaymentAddress(bob)),
      relay: { relayerFee: 30_000n, fromAmount: { direct: 30_000n } },
    });
    include(node, send);
    await Promise.all([account.scanner.sync(), theirs.scanner.sync()]);

    const left = account.worth(NATIVE);
    expect(left).toBeLessThan(9_985_000_000n - 2n * SOL);
    expect(account.waiting().spent.size).toBe(1);
    expect(theirs.worth(NATIVE)).toBe(2n * SOL);
    const [payment] = theirs.waiting().incoming;
    expect(payment).toMatchObject({ value: 2n * SOL, assetId: NATIVE });

    expect(await settled(node, account, NATIVE)).toBe(left);
    await theirs.scanner.sync();
    expect(theirs.scanner.balance(NATIVE)).toBe(2n * SOL);
    expect(theirs.scanner.notes()[0]?.position).toBe(payment!.position);
  });

  it('counts both sides of a swap, what came out above the least included', async () => {
    const { node, account } = await withTenSol();
    await settled(node, account, NATIVE);
    const swap = await account.builder.swap({
      tokenIn: zeroAddress,
      tokenOut: USDC_MINT,
      amount: 5n * SOL,
      minOut: 600_000_000n,
      route: { call: { program: RELAYER, accounts: [], data: Uint8Array.of(9) } },
      relay: { relayerFee: 70_000n, fromAmount: { direct: 70_000n } },
    });
    include(node, swap, 612_000_000n);
    await account.scanner.sync();
    expect(account.worth(USDC)).toBe(612_000_000n);
    expect(account.worth(NATIVE)).toBe(4_985_000_000n);
    expect(await settled(node, account, USDC)).toBe(612_000_000n);
    expect(account.scanner.balance(NATIVE)).toBe(4_985_000_000n);
  });

  it('leaves everyone else’s alone', async () => {
    const { node } = await withTenSol();
    const theirs = await open(node, bob);
    const { change, spent, incoming } = theirs.waiting();
    expect([change.size, spent.size, incoming.length]).toEqual([0, 0, 0]);
  });
});
