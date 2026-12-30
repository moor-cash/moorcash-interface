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
 * Junk in the pool's list against a node that counts calls. Public nodes let one browser ask a few dozen times in ten
 * seconds and refuse the rest until that time is over. A list longer than that can only be read in parts.
 */
const SOL = 1_000_000_000n;
const keys = deriveShieldedKeys(new Uint8Array(64).fill(1), LOCAL);
const solAsset = tokenAssetId(LOCAL, zeroAddress);

const CALLS_PER_WINDOW = 40;
const REFUSED = { jsonrpc: '2.0', id: 1, error: { code: 429, message: 'Too many requests' } };

/** The node, which answers `CALLS_PER_WINDOW` calls for a transaction and refuses the others until `nextWindow`. */
class LimitedNode extends FakeSolana {
  private left = CALLS_PER_WINDOW;
  answered = 0;

  nextWindow(): void {
    this.left = CALLS_PER_WINDOW;
  }

  limitedFetch: typeof fetch = async (url, init) => {
    const { method } = JSON.parse(init!.body as string) as { method: string };
    if (method === 'getTransaction') {
      if (this.left === 0) return Response.json(REFUSED, { status: 429 });
      this.left--;
      this.answered++;
    }
    return this.fetch(url, init);
  };
}

async function openedOn(node: LimitedNode) {
  const source = solanaSource(solanaRpc('http://node', { fetch: node.limitedFetch }), pool, {
    chain: LOCAL,
    domain: solanaDomain,
  });
  const scanner = await Scanner.open({
    keys,
    source,
    store: new MemoryStore(),
    domain: solanaDomain,
    confirmations: 0n,
  });
  return { scanner, source };
}

async function listWith(junk: number) {
  const node = new LimitedNode();
  const { scanner } = await openedOn(node);
  await scanner.sync();
  const builder = new TransactionBuilder({ keys, scanner, pool: solanaPool, prover: stubProver });
  const { data } = await builder.deposit({ token: zeroAddress, amount: SOL });
  node.include(fromHex(data), DEPOSITOR);
  node.advance();
  for (let i = 0; i < junk; i++) node.land([]);
  node.nextWindow();
  return node;
}

/** Asks again in every window, as the app does, and says in which one the balance was there. */
async function windowsUntilOpen(node: LimitedNode, most: number): Promise<number | null> {
  const { scanner } = await openedOn(node);
  for (let window = 1; window <= most; window++) {
    const done = await scanner.sync().then(
      () => true,
      () => false,
    );
    if (done && scanner.balance(solAsset) > 0n) return window;
    node.nextWindow();
  }
  return null;
}

describe('a node that limits calls', () => {
  it('still opens a balance whose list fits', async () => {
    expect(await windowsUntilOpen(await listWith(20), 3)).toBe(1);
  });

  // 60 junk transactions cost 0.0003 SOL. Were everything put back when one call is refused, each try would start at the
  // first transaction again and none would get further than the last. What was read is kept: 61 fit in two windows.
  it('opens a balance in parts when the list is longer than it allows at once', async () => {
    const node = await listWith(60);
    const opened = await windowsUntilOpen(node, 30);
    expect(
      opened,
      `not open after 30 windows and ${node.answered} transactions read`,
    ).not.toBeNull();
  });
});
