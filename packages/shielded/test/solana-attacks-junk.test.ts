import { base58 } from '@scure/base';
import { zeroAddress } from 'viem';
import { describe, expect, it } from 'vitest';

import {
  MemoryStore,
  Scanner,
  TransactionBuilder,
  deriveShieldedKeys,
  tokenAssetId,
} from '../src/index';
import { fromHex } from '../src/bytes';
import { solanaRpc, solanaSource } from '../src/solana/index';
import { stubProver } from './fake-chain';
import { DEPOSITOR, FakeSolana, LOCAL, pool, solanaDomain, solanaPool } from './fake-solana';

/**
 * A stranger fills the pool's list of transactions with junk. Anybody can: a transaction shows up in the list of an
 * address by naming it, for the network's fee of 5,000 lamports, and nothing in the pool has a say in that. A wallet
 * finds its notes through that list, so what the junk costs a wallet is what the attack is worth.
 */
const SOL = 1_000_000_000n;
const keys = deriveShieldedKeys(new Uint8Array(64).fill(1), LOCAL);
const solAsset = tokenAssetId(LOCAL, zeroAddress);

/** The most data a program can hand another in one call (MAX_INSTRUCTION_DATA_LEN of the runtime). */
const MOST_CALL_DATA = 10_240;

interface WireResult {
  meta: { innerInstructions: { index: number; instructions: unknown[] }[] };
}

class SpammedNode extends FakeSolana {
  private readonly calls_ = new Map<string, unknown[]>();

  /** A transaction that succeeded, names the pool's event address, and calls some other program with `data`. */
  junk(data?: string, calls = 0): void {
    this.land([]);
    const instructions = Array.from({ length: calls }, () => ({ programIdIndex: 1, data }));
    this.calls_.set(this.sent.at(-1)!.signature, instructions);
  }

  spammedFetch: typeof fetch = async (url, init) => {
    const { method, params } = JSON.parse(init!.body as string) as {
      method: string;
      params: [string];
    };
    const response = await this.fetch(url, init);
    const junk = method === 'getTransaction' && this.calls_.get(params[0]);
    if (!junk) return response;
    const answer = (await response.json()) as { result: WireResult };
    answer.result.meta.innerInstructions = [{ index: 0, instructions: junk }];
    return Response.json(answer);
  };
}

/** A wallet as the app opens it: a source of its own, and the store the browser kept from last time. */
async function open(node: SpammedNode, store = new MemoryStore()) {
  const source = solanaSource(solanaRpc('http://node', { fetch: node.spammedFetch }), pool, {
    chain: LOCAL,
    domain: solanaDomain,
  });
  const scanner = await Scanner.open({
    keys,
    source,
    store,
    domain: solanaDomain,
    confirmations: 0n,
  });
  await scanner.sync();
  const builder = new TransactionBuilder({ keys, scanner, pool: solanaPool, prover: stubProver });
  return { scanner, builder };
}

/** A pool with one deposit of `amount` in it. */
async function poolWithDeposit(amount: bigint) {
  const node = new SpammedNode();
  const { builder } = await open(node);
  const { data } = await builder.deposit({ token: zeroAddress, amount });
  node.include(fromHex(data), DEPOSITOR);
  node.advance();
  return node;
}

const fetched = (node: SpammedNode) => node.calls.filter((c) => c === 'getTransaction').length;

describe('junk in the list of the pool', () => {
  it('does not change a balance', async () => {
    const node = await poolWithDeposit(SOL);
    const before = (await open(node)).scanner.balance(solAsset);
    expect(before).toBeGreaterThan(0n);
    for (let i = 0; i < 40; i++) node.junk(base58.encode(new Uint8Array(300).fill(255)), 3);
    const { builder } = await open(node);
    const { data } = await builder.deposit({ token: zeroAddress, amount: SOL });
    node.include(fromHex(data), DEPOSITOR);
    node.advance();
    expect((await open(node)).scanner.balance(solAsset)).toBe(2n * before);
  });

  // Base58 takes time with the square of the length, so only the calls of the pool itself are decoded.
  it('with long calls to other programs does not stop a wallet from opening', async () => {
    const node = await poolWithDeposit(SOL);
    node.junk(base58.encode(new Uint8Array(MOST_CALL_DATA).fill(7)), 10);
    const started = performance.now();
    const { scanner } = await open(node);
    const took = performance.now() - started;
    expect(scanner.balance(solAsset)).toBeGreaterThan(0n);
    expect(took, 'one junk transaction with ten calls, in milliseconds').toBeLessThan(2_000);
  }, 120_000);

  // What was read is kept on the device, so an opening asks only for what came since.
  it('is fetched once and not again at every opening', async () => {
    const node = await poolWithDeposit(SOL);
    for (let i = 0; i < 200; i++) node.junk();
    const store = new MemoryStore();
    await open(node, store);
    const first = fetched(node);
    await open(node, store);
    const second = fetched(node) - first;
    expect(second, 'transactions fetched when nothing is new').toBeLessThan(20);
  });
});
