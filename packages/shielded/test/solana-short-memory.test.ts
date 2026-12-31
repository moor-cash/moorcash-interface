import { zeroAddress } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MemoryStore,
  ScanIntegrityError,
  Scanner,
  TransactionBuilder,
  deriveShieldedKeys,
} from '../src/index';
import { fromHex } from '../src/bytes';
import {
  SolanaNodeError,
  solanaRpc,
  solanaSource,
  type SolanaSourceOptions,
} from '../src/solana/index';
import { stubProver } from './fake-chain';
import { DEPOSITOR, FakeSolana, LOCAL, pool, solanaDomain, solanaPool } from './fake-solana';

/**
 * Most free nodes keep about a day of transactions and answer as if there had been none before. The few that keep all
 * of them take a handful of questions a second.
 */
const SOL = 1_000_000_000n;
const keys = deriveShieldedKeys(new Uint8Array(64).fill(1), LOCAL);
const DEPOSITS = 12;

type Call = { method: string; params: [string] };
const asCall = (init: RequestInit | undefined) => JSON.parse(init!.body as string) as Call;
const answer = (body: object, status = 200) =>
  Response.json({ jsonrpc: '2.0', id: 1, ...body }, { status });

/** `node` as one that keeps only its last `kept` transactions tells it. */
const forgetful =
  (node: FakeSolana, kept: number): typeof fetch =>
  async (url, init) => {
    const { method, params } = asCall(init);
    const recent = new Set(node.sent.slice(-kept).map((t) => t.signature));
    if (method === 'getTransaction' && !recent.has(params[0])) return answer({ result: null });
    const response = await node.fetch(url, init);
    if (method !== 'getSignaturesForAddress') return response;
    const { result } = (await response.json()) as { result: { signature: string }[] };
    return answer({ result: result.filter((s) => recent.has(s.signature)) });
  };

/** Lists every transaction, and has nothing to show for the older ones. */
const hollow =
  (node: FakeSolana, kept: number): typeof fetch =>
  (url, init) => {
    const { method, params } = asCall(init);
    const isGone = !node.sent.slice(-kept).some((t) => t.signature === params[0]);
    return method === 'getTransaction' && isGone
      ? Promise.resolve(answer({ result: null }))
      : node.fetch(url, init);
  };

/** One with everything, which answers `perSecond` questions for a transaction in a second. */
function archiveOf(node: FakeSolana, perSecond = Infinity) {
  const asked: string[] = [];
  let answered = 0;
  let second = -1;
  let used = 0;
  const fetch: typeof globalThis.fetch = (url, init) => {
    const { method } = asCall(init);
    asked.push(method);
    if (method === 'getTransaction') {
      const now = Math.floor(Date.now() / 1_000);
      if (now !== second) [second, used] = [now, 0];
      if (used++ >= perSecond)
        return Promise.resolve(answer({ error: { code: -32005, message: 'rate limit' } }, 429));
      answered++;
    }
    return node.fetch(url, init);
  };
  return { asked, answered: () => answered, rpc: solanaRpc('http://archive', { fetch }) };
}

let made: Promise<Uint8Array[]> | undefined;
async function makeDeposits() {
  const { scanner } = await openedOn(new FakeSolana());
  await scanner.sync();
  const builder = new TransactionBuilder({ keys, scanner, pool: solanaPool, prover: stubProver });
  const payloads: Uint8Array[] = [];
  for (let i = 0; i < DEPOSITS; i++)
    payloads.push(fromHex((await builder.deposit({ token: zeroAddress, amount: SOL })).data));
  return payloads;
}

async function busyPool() {
  const node = new FakeSolana();
  for (const payload of await (made ??= makeDeposits())) node.include(payload, DEPOSITOR);
  node.advance();
  return node;
}

async function openedOn(
  node: FakeSolana,
  {
    kept = Infinity,
    as = forgetful,
    archive,
    ready,
  }: {
    kept?: number;
    as?: typeof forgetful;
    archive?: ReturnType<typeof archiveOf>;
    ready?: SolanaSourceOptions['kept'];
  } = {},
) {
  const fetch = kept === Infinity ? node.fetch : as(node, kept);
  const source = solanaSource(solanaRpc('http://node', { fetch }), pool, {
    ...{ chain: LOCAL, domain: solanaDomain },
    ...(archive && { archive: archive.rpc }),
    ...(ready && { kept: ready }),
  });
  const scanner = await Scanner.open({
    ...{ keys, source, store: new MemoryStore(), domain: solanaDomain },
    confirmations: 0n,
  });
  return { source, scanner };
}

/** Asks again every few seconds, as the app does, and says how many seconds it took. */
async function secondsUntilOpen(scanner: Scanner, most: number) {
  const start = Date.now();
  while (Date.now() - start < most * 1_000) {
    const tried = scanner.sync().then(
      () => true,
      (error: unknown) => {
        if (!(error instanceof SolanaNodeError || error instanceof ScanIntegrityError)) throw error;
        return false;
      },
    );
    await vi.advanceTimersByTimeAsync(0);
    let done: boolean | undefined;
    void tried.then((is) => (done = is));
    while (done === undefined) await vi.advanceTimersByTimeAsync(100);
    if (done) return (Date.now() - start) / 1_000;
    await vi.advanceTimersByTimeAsync(2_000);
  }
  return null;
}

describe('a node that keeps only the last transactions', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const whole = async () => {
    const { scanner } = await openedOn(await busyPool());
    await scanner.sync();
    return scanner.balance(solanaPool.feeAsset);
  };

  it('is helped out by one that keeps them all, a few seconds later', async () => {
    const node = await busyPool();
    const archive = archiveOf(node);
    const { source, scanner } = await openedOn(node, { kept: 4, archive });
    await expect(source.latestBlock()).rejects.toThrow(SolanaNodeError);
    expect(archive.asked).toEqual([]);
    expect(await secondsUntilOpen(scanner, 20)).toBeLessThan(12);
    expect(scanner.balance(solanaPool.feeAsset)).toBe(await whole());
  });

  it('is helped out just the same when it still lists what it has thrown away', async () => {
    const node = await busyPool();
    const { scanner } = await openedOn(node, { kept: 4, as: hollow, archive: archiveOf(node) });
    expect(await secondsUntilOpen(scanner, 20)).toBeLessThan(12);
    expect(scanner.balance(solanaPool.feeAsset)).toBe(await whole());
  });

  it('is asked alone as long as it has what is missing', async () => {
    const node = await busyPool();
    const archive = archiveOf(node);
    const { scanner } = await openedOn(node, { kept: DEPOSITS, archive });
    expect(await secondsUntilOpen(scanner, 20)).not.toBeNull();
    for (const payload of (await made!).slice(0, 2)) node.include(payload, DEPOSITOR);
    node.advance();
    expect(await secondsUntilOpen(scanner, 20)).not.toBeNull();
    expect(archive.asked).toEqual([]);
  });

  it('is asked again for what came last, when the other one is behind', async () => {
    const node = await busyPool();
    const all = archiveOf(node);
    const late: typeof fetch = async (url, init) => {
      const response = await node.fetch(url, init);
      if (asCall(init).method !== 'getSignaturesForAddress') return response;
      const { result } = (await response.json()) as { result: { signature: string }[] };
      const newest = new Set(node.sent.slice(-3).map((t) => t.signature));
      return answer({ result: result.filter((s) => !newest.has(s.signature)) });
    };
    const archive = { ...all, rpc: solanaRpc('http://archive', { fetch: late }) };
    const { scanner } = await openedOn(node, { kept: 4, archive });
    expect(await secondsUntilOpen(scanner, 20)).toBeLessThan(12);
    expect(scanner.balance(solanaPool.feeAsset)).toBe(await whole());
  });

  it('gets there although the other one answers three questions a second', async () => {
    const node = await busyPool();
    const archive = archiveOf(node, 3);
    const { scanner } = await openedOn(node, { kept: 1, archive });
    expect(await secondsUntilOpen(scanner, 60)).toBeLessThan(40);
    // Every answer counts: none of them is thrown away and asked for again.
    expect(archive.answered()).toBe(DEPOSITS);
    expect(scanner.balance(solanaPool.feeAsset)).toBe(await whole());
  });

  describe('beside someone who has the history ready', () => {
    /** Asked for a few records only when they are needed, as Moor's relayer is. */
    const readyFrom = (node: FakeSolana) => {
      const asked: boolean[] = [];
      const ready: SolanaSourceOptions['kept'] = (from, _to, isNeeded) => {
        asked.push(isNeeded);
        const all = node.sent.map(({ signature, slot, records }) => ({
          ...{ signature, slot, time: 1_700_000_000, data: records[0]! },
        }));
        return Promise.resolve(isNeeded ? all.slice(from / 5) : []);
      };
      return { asked, ready };
    };

    it('needs no second try when it is short from the start', async () => {
      const node = await busyPool();
      const archive = archiveOf(node);
      const { asked, ready } = readyFrom(node);
      const { scanner } = await openedOn(node, { kept: 4, archive, ready });
      await scanner.sync();
      expect(scanner.balance(solanaPool.feeAsset)).toBe(await whole());
      expect(asked).toEqual([false, true]);
      expect(archive.asked).toEqual([]);
    });

    it('is given a moment for what came in just now', async () => {
      const node = await busyPool();
      const { asked, ready } = readyFrom(node);
      const { source, scanner } = await openedOn(node, { ready });
      await scanner.sync();
      node.include((await made!)[0]!, DEPOSITOR);
      node.advance();
      const [last] = node.sent.splice(-1);
      asked.length = 0;
      await expect(source.latestBlock()).rejects.toThrow(SolanaNodeError);
      expect(asked).toEqual([false]);
      node.sent.push(last!);
      vi.advanceTimersByTime(3_000);
      await source.latestBlock();
      expect(asked).toEqual([false, true]);
    });
  });

  it('never makes a balance out of what the other one made up', async () => {
    const node = await busyPool();
    const liar = await busyPool();
    liar.sent[5]!.records[0]![200]! ^= 1;
    const { scanner } = await openedOn(node, { kept: 4, archive: archiveOf(liar) });
    expect(await secondsUntilOpen(scanner, 60)).toBeNull();
    expect(scanner.balance(solanaPool.feeAsset)).toBe(0n);
  });
});
