import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';

import { encodeFunctionData, getAddress, zeroAddress, zeroHash } from 'viem';
import type { Hex } from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { moorPoolAbi } from '@moor/contracts';

import {
  NATIVE_FEE_KEY,
  RelayClient,
  RelayError,
  bandCeiling,
  endpoint,
  orderRelayers,
  rankRelayers,
  relayBody,
  secureRandomBelow,
} from '../src/index';
import type {
  FeeIncrease,
  PoolReader,
  RankedRelayer,
  PreparedTransaction,
  RelayClientOptions,
  RelayProgress,
  RelayerListing,
} from '../src/index';

const CHAIN = 31337;
const POOL = getAddress('0x00000000000000000000000000000000000000aa');
const USDC = '0x00000000000000000000000000000000000000cc';
const HASH = `0x${'ab'.repeat(32)}`;

/** A send's calldata with the given relayer fee; the proof is filler, these tests never reach a chain. */
function prepared(
  relayerFee: bigint,
  nullifiers: readonly [bigint, bigint, bigint] = [1n, 2n, 3n],
): PreparedTransaction {
  const extData = {
    recipient: zeroAddress,
    relayer: zeroAddress,
    extAmount: 0n,
    relayerFee,
    refund: 0n,
    moorFee: 0n,
    deadline: 2_000_000_000n,
    token: zeroAddress,
    ciphertextHashes: [
      `0x${'01'.repeat(32)}`,
      `0x${'02'.repeat(32)}`,
      `0x${'03'.repeat(32)}`,
      `0x${'04'.repeat(32)}`,
      `0x${'05'.repeat(32)}`,
    ] as [Hex, Hex, Hex, Hex, Hex],
    swapDataHash: zeroHash,
  };
  const data = encodeFunctionData({
    abi: moorPoolAbi,
    functionName: 'transact',
    args: [
      {
        proof: `0x${'11'.repeat(512)}`,
        root: 7n,
        nullifiers,
        commitments: [4n, 5n, 6n, 7n, 8n],
        assocRoot: 0n,
      },
      extData,
      ['0xaa', '0xbb', '0xcc', '0xdd', '0xee'],
    ],
  });
  return {
    kind: 'send',
    to: POOL,
    data,
    value: 0n,
    extData: {
      ...extData,
      recipient: 0n,
      relayer: 0n,
      token: 0n,
      ciphertextHashes: [1n, 2n, 3n, 4n, 5n],
      swapDataHash: 0n,
    },
    nullifiers,
    commitments: [4n, 5n, 6n, 7n, 8n],
    spends: [],
    fees: { moorFee: 0n, relayerFee, refund: 0n },
    assocRoot: 0n,
  };
}

type Handler = (req: IncomingMessage, body: string, res: ServerResponse) => void;

interface MockRelayer {
  listing: RelayerListing;
  posts: unknown[];
  statusCalls: number;
  health: Handler;
}

const servers: Server[] = [];
/** Requests in flight across every mock relayer, to check the client never talks to two at once. */
let inFlight = 0;
let maxInFlight = 0;
/** Nullifiers the pool marks spent: set when a mock relayer actually lands a transaction. */
const spent = new Set<bigint>();
const pool: PoolReader = {
  isSpent: (nullifiers) => Promise.resolve(nullifiers.every((n) => spent.has(n))),
};

function land(body: string): void {
  const { transaction } = JSON.parse(body) as { transaction: { nullifiers: string[] } };
  for (const n of transaction.nullifiers) spent.add(BigInt(n));
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (s) =>
        new Promise<void>((resolve) => {
          s.closeAllConnections();
          s.close(() => resolve());
        }),
    ),
  );
  inFlight = 0;
  maxInFlight = 0;
  spent.clear();
});

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

/** A relayer that accepts every POST, lands it, and reports the given status sequence, then `confirmed`. */
function accepting(statuses: string[] = ['submitted']): Handler {
  let polled = 0;
  return (req, body, res) => {
    if (req.method === 'POST') {
      land(body);
      return json(res, 200, { id: 'job-1', txHash: HASH });
    }
    const status = statuses[polled++] ?? 'confirmed';
    json(res, 200, { id: 'job-1', status, txHash: HASH });
  };
}

async function relayer(fee: bigint | undefined, handler: Handler): Promise<MockRelayer> {
  const mock: MockRelayer = {
    listing: { address: zeroAddress, url: '', feeByChain: {} },
    posts: [],
    statusCalls: 0,
    health: (_req, _body, res) => json(res, 200, { status: 'ok' }),
  };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      if (req.url === '/base/health') return mock.health(req, body, res);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      res.on('close', () => inFlight--);
      if (req.method === 'POST') mock.posts.push(JSON.parse(body));
      else mock.statusCalls++;
      handler(req, body, res);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address !== 'object' || !address) throw new Error('no port');
  const index = servers.length;
  mock.listing = {
    address: getAddress(`0x${index.toString(16).padStart(40, '0')}`),
    url: `http://127.0.0.1:${address.port}/base/`,
    feeByChain: fee === undefined ? {} : { [String(CHAIN)]: { [NATIVE_FEE_KEY]: fee } },
  };
  return mock;
}

function client(
  relayers: MockRelayer[],
  events: RelayProgress[] = [],
  ackTimeoutMs = 2_000,
  options: Partial<RelayClientOptions> = {},
) {
  return new RelayClient({
    relayers: relayers.map((r) => r.listing),
    chainId: CHAIN,
    pool,
    allowHttp: true,
    ackTimeoutMs,
    pollIntervalMs: 10,
    confirmTimeoutMs: 2_000,
    busyPausesMs: [],
    onProgress: (e) => events.push(e),
    // Unless a test says otherwise: cheapest first within the band, and every fee increase confirmed.
    randomBelow: () => 0n,
    confirmFeeIncrease: () => Promise.resolve(true),
    ...options,
  });
}

/** A RandomBelow that returns the given picks in turn and records each bound it was asked for. */
function scripted(picks: bigint[], bounds: bigint[] = []) {
  return (bound: bigint) => {
    bounds.push(bound);
    const pick = picks.shift();
    if (pick === undefined) throw new Error('no pick left');
    return pick;
  };
}

/** A relayer whose POST always fails with a 503, so the client fails over without the notes being exposed. */
const down: Handler = (_req, _body, res) =>
  json(res, 503, { error: { code: 'unavailable', message: 'down' } });

/** Refuses the fee offered and names the one asked for now. */
const tooLow =
  (requiredFee: string): Handler =>
  (_req, _body, res) =>
    json(res, 400, { error: { code: 'fee_too_low', message: 'gas has risen', requiredFee } });

/** `versions` gives each successive prepare() its nullifiers; the last one repeats. */
function request(versions: (readonly [bigint, bigint, bigint])[] = [[1n, 2n, 3n]]) {
  const prepares: bigint[] = [];
  const released: bigint[] = [];
  return {
    prepares,
    released,
    prepare: (terms: { relayerFee: bigint }) => {
      prepares.push(terms.relayerFee);
      const nullifiers = versions[Math.min(prepares.length, versions.length) - 1]!;
      return Promise.resolve(prepared(terms.relayerFee, nullifiers));
    },
    release: (tx: PreparedTransaction) => released.push(tx.fees.relayerFee),
  };
}

describe('rankRelayers', () => {
  const listing = (
    address: string,
    fees: Record<string, Record<string, bigint>>,
  ): RelayerListing => ({
    address: getAddress(address),
    url: 'https://relay.example',
    feeByChain: fees,
  });

  it('keeps relayers that quote the native coin on the chain, cheapest first', () => {
    const a = listing('0x0000000000000000000000000000000000000001', {
      '31337': { [NATIVE_FEE_KEY]: 30n },
    });
    const b = listing('0x0000000000000000000000000000000000000002', { '31337': { [USDC]: 1n } });
    const c = listing('0x0000000000000000000000000000000000000003', {
      '31337': { [NATIVE_FEE_KEY]: 10n },
    });
    const d = listing('0x0000000000000000000000000000000000000004', {
      '8453': { [NATIVE_FEE_KEY]: 1n },
    });
    const e = listing('0x0000000000000000000000000000000000000005', {
      '31337': { [NATIVE_FEE_KEY]: 10n },
    });
    expect(rankRelayers([a, b, c, d, e], CHAIN).map((r) => [r.relayer, r.fee])).toEqual([
      [c, 10n],
      [e, 10n],
      [a, 30n],
    ]);
    expect(rankRelayers([a, c], CHAIN, { maxFee: 20n }).map((r) => r.relayer)).toEqual([c]);
  });

  it('pays the common price to a relayer that asks for less, and its own fee to one that asks for more', () => {
    const quoting = (n: number, fee: bigint) =>
      listing(`0x${String(n).padStart(40, '0')}`, { '31337': { [NATIVE_FEE_KEY]: fee } });
    const all = [quoting(1, 1n), quoting(2, 48n), quoting(3, 58n), quoting(4, 59n)];
    expect(rankRelayers(all, CHAIN, { price: 58n }).map((r) => r.fee)).toEqual([
      58n,
      58n,
      58n,
      59n,
    ]);
    expect(rankRelayers(all, CHAIN, { price: 58n, maxFee: 57n })).toEqual([]);
  });
});

describe('orderRelayers', () => {
  const ranked = (fees: bigint[]): RankedRelayer[] =>
    fees.map((fee, i) => ({
      relayer: {
        address: getAddress(`0x${(i + 1).toString(16).padStart(40, '0')}`),
        url: 'https://relay.example',
        feeByChain: {},
      },
      fee,
    }));
  const fees = (order: RankedRelayer[]) => order.map((r) => r.fee);
  const places = (input: RankedRelayer[], order: RankedRelayer[]) =>
    order.map((r) => input.indexOf(r));

  /** How often each relayer of `input` came first over `runs` draws. */
  const firsts = (input: RankedRelayer[], runs: number, price?: bigint) => {
    const count = input.map(() => 0);
    for (let i = 0; i < runs; i++) count[input.indexOf(orderRelayers(input, { price })[0]!)]!++;
    return count;
  };

  it('draws those that take the common price, then tries the others from the lowest fee up', () => {
    const input = ranked([61n, 58n, 58n, 59n, 58n]);
    const bounds: bigint[] = [];
    // Of five: the third, then the last, then the first two left in place.
    const order = orderRelayers(input, {
      price: 58n,
      randomBelow: scripted([2n, 3n, 0n, 0n], bounds),
    });
    expect(places(input, order)).toEqual([2, 4, 1, 3, 0]);
    expect(bounds).toEqual([5n, 4n, 3n, 2n]);
  });

  it('gives each relayer at the common price the same share, and none to one that asks for more', () => {
    const count = firsts(ranked([58n, 58n, 59n, 58n, 58n]), 8_000, 58n);
    expect(count[2]).toBe(0);
    // Expected 2000 each with a standard deviation of about 39; 250 is more than 6 of them.
    for (const n of [0, 1, 3, 4]) expect(Math.abs(count[n]! - 2_000)).toBeLessThan(250);
  });

  it('starts at the lowest fee when nobody takes the common price, with equal fees in random order', () => {
    const input = ranked([61n, 60n, 61n, 60n]);
    const orders = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const order = orderRelayers(input, { price: 58n });
      expect(fees(order)).toEqual([60n, 60n, 61n, 61n]);
      orders.add(places(input, order).join());
    }
    expect([...orders].sort()).toEqual(['1,3,0,2', '1,3,2,0', '3,1,0,2', '3,1,2,0']);
  });

  it('without a common price, puts the 1.2x bound inside the band: floor(cheapest * 12 / 10), inclusive', () => {
    expect(bandCeiling(100n)).toBe(120n);
    expect(bandCeiling(7n)).toBe(8n);
    expect(bandCeiling(0n)).toBe(0n);
    for (let i = 0; i < 50; i++) {
      expect(fees(orderRelayers(ranked([121n, 120n, 100n]))).at(-1)).toBe(121n);
      // 9 is above 1.2 * 7 = 8.4, so it stays out of the band even though 9 < 7 * 1.3.
      expect(fees(orderRelayers(ranked([9n, 7n, 8n]))).at(-1)).toBe(9n);
      expect(fees(orderRelayers(ranked([1n, 0n, 0n])))).toEqual([0n, 0n, 1n]);
    }
  });

  it('without a common price, draws the band evenly and never one outside it', () => {
    const input = ranked([200n, 120n, 100n, 121n, 119n, 110n]);
    for (let i = 0; i < 200; i++) expect(fees(orderRelayers(input)).slice(4)).toEqual([121n, 200n]);
    const count = firsts(input, 8_000);
    expect([count[0], count[3]]).toEqual([0, 0]);
    for (const n of [1, 2, 4, 5]) expect(Math.abs(count[n]! - 2_000)).toBeLessThan(250);
  });

  it('refuses a draw out of range', () => {
    const two = ranked([100n, 110n]);
    expect(() => orderRelayers(two, { randomBelow: () => 2n })).toThrow(RangeError);
    expect(() => orderRelayers(two, { randomBelow: () => -1n })).toThrow(RangeError);
    expect(() => orderRelayers(two, { randomBelow: (() => 0) as never })).toThrow(RangeError);
    expect(orderRelayers([])).toEqual([]);
  });
});

describe('secureRandomBelow', () => {
  it('draws whole numbers below the bound', () => {
    expect(secureRandomBelow(1n)).toBe(0n);
    const seen = new Set<bigint>();
    for (let i = 0; i < 500; i++) {
      const n = secureRandomBelow(5n);
      expect(n >= 0n && n < 5n).toBe(true);
      seen.add(n);
    }
    expect(seen.size).toBe(5);
    expect(() => secureRandomBelow(0n)).toThrow(RangeError);
  });

  it('covers bounds wider than 64 bits and byte boundaries', () => {
    const wide = 3n * 10n ** 26n;
    let high = 0;
    for (let i = 0; i < 400; i++) {
      const n = secureRandomBelow(wide);
      expect(n >= 0n && n < wide).toBe(true);
      if (n >= wide / 2n) high++;
    }
    expect(high).toBeGreaterThan(140);
    expect(high).toBeLessThan(260);
    for (const bound of [256n, 257n, 65_536n]) {
      for (let i = 0; i < 200; i++) expect(secureRandomBelow(bound) < bound).toBe(true);
    }
  });
});

describe('endpoint', () => {
  it('appends the API path to the registered URL and refuses credentials', () => {
    expect(endpoint('https://r.example/moor/?x=1#y', '/v1/relay')).toBe(
      'https://r.example/moor/v1/relay',
    );
    expect(endpoint('https://r.example', '/v1/status/a')).toBe('https://r.example/v1/status/a');
    expect(() => endpoint('https://u:p@r.example', '/fees')).toThrow(RelayError);
    expect(() => endpoint('ftp://r.example', '/fees')).toThrow(RelayError);
  });

  it('takes plain http only to localhost, and only when allowed', () => {
    expect(() => endpoint('http://127.0.0.1:8080', '/fees')).toThrow(RelayError);
    expect(endpoint('http://127.0.0.1:8080', '/fees', true)).toBe('http://127.0.0.1:8080/fees');
    expect(endpoint('http://localhost:8080', '/fees', true)).toBe('http://localhost:8080/fees');
    expect(() => endpoint('http://r.example', '/fees', true)).toThrow(RelayError);
    expect(() => endpoint('http://relayer.example', '/fees', true)).toThrow(RelayError);
  });
});

describe('relayBody', () => {
  it('carries the Pool.transact arguments with numbers as decimal strings', () => {
    const body = relayBody(CHAIN, prepared(5n));
    expect(body).toMatchObject({
      chainId: CHAIN,
      pool: POOL,
      transaction: {
        root: '7',
        nullifiers: ['1', '2', '3'],
        commitments: ['4', '5', '6', '7', '8'],
      },
      extData: { relayer: zeroAddress, extAmount: '0', relayerFee: '5', deadline: '2000000000' },
      ciphertexts: ['0xaa', '0xbb', '0xcc', '0xdd', '0xee'],
    });
    expect(body.transaction.proof).toHaveLength(2 + 1024);
    expect(JSON.parse(JSON.stringify(body))).toEqual(body);
  });
});

describe('RelayClient', () => {
  it('asks often at first, so a transaction that confirmed is not waited for', async () => {
    const r = await relayer(100n, accepting(['submitted', 'submitted']));
    // At the slow pace alone this would run into the test's time limit.
    await client([r], [], 2_000, { pollIntervalMs: 30_000 }).submit(request());
    expect(r.statusCalls).toBe(3);
  });

  it('sends to the only relayer in the band and polls until confirmed', async () => {
    const cheap = await relayer(10n, accepting(['pending', 'submitted']));
    const dear = await relayer(20n, accepting());
    const events: RelayProgress[] = [];
    const req = request();
    const result = await client([dear, cheap], events).submit(req);

    expect(result.relayer).toBe(cheap.listing);
    expect(result.txHash).toBe(HASH);
    expect(req.prepares).toEqual([10n]);
    expect(cheap.posts).toHaveLength(1);
    expect(cheap.statusCalls).toBe(3);
    expect(dear.posts).toHaveLength(0);
    expect(events.map((e) => e.type)).toEqual(['preparing', 'sending', 'submitted', 'confirmed']);
    expect(cheap.posts[0]).toEqual(JSON.parse(JSON.stringify(relayBody(CHAIN, prepared(10n)))));
  });

  it('resends the same proof to the next relayer when its fee is the same', async () => {
    const broken = await relayer(10n, (_req, _body, res) =>
      json(res, 500, { error: { code: 'internal', message: 'boom' } }),
    );
    const good = await relayer(10n, accepting());
    const events: RelayProgress[] = [];
    const req = request();
    const result = await client([broken, good], events).submit(req);

    expect(result.relayer).toBe(good.listing);
    expect(req.prepares).toEqual([10n]);
    expect(req.released).toEqual([]);
    expect(good.posts[0]).toEqual(broken.posts[0]);
    expect(events.filter((e) => e.type === 'failover')).toHaveLength(1);
    expect(maxInFlight).toBe(1);
  });

  it('proves again for the next relayer after a timeout when its fee differs', async () => {
    const silent = await relayer(5n, () => undefined);
    const good = await relayer(12n, accepting());
    const req = request();
    const result = await client([good, silent], [], 200).submit(req);

    expect(result.relayer).toBe(good.listing);
    expect(result.tx.fees.relayerFee).toBe(12n);
    expect(req.prepares).toEqual([5n, 12n]);
    expect(req.released).toEqual([5n]);
    expect(silent.posts).toHaveLength(1);
    expect(maxInFlight).toBe(1);
  });

  it('moves on when the relayed transaction fails on chain', async () => {
    const reverting = await relayer(10n, (req, _body, res) =>
      req.method === 'POST'
        ? json(res, 200, { id: 'x', txHash: HASH })
        : json(res, 200, { id: 'x', status: 'failed', code: 'reverted', reason: 'UnknownRoot' }),
    );
    const good = await relayer(11n, accepting());
    const result = await client([reverting, good]).submit(request());
    expect(result.relayer).toBe(good.listing);
  });

  it('never lets a relayer end the attempt with an error code', async () => {
    const refusing = await relayer(10n, (_req, _body, res) =>
      json(res, 400, { error: { code: 'bad_request', message: 'no' } }),
    );
    const reverting = await relayer(10n, (_req, _body, res) =>
      json(res, 422, {
        error: { code: 'simulation_failed', message: 'reverts', reason: 'InvalidProof' },
      }),
    );
    const honest = await relayer(11n, accepting());
    const result = await client([refusing, reverting, honest]).submit(request());
    expect(result.relayer).toBe(honest.listing);
    expect(honest.posts).toHaveLength(1);
  });

  it("stops before any relayer sees a transaction the client's own simulation refuses, and frees its notes", async () => {
    const good = await relayer(10n, accepting());
    const req = request();
    const simulate = () =>
      Promise.reject(new RelayError('simulation_failed', 'reverts', 'InvalidProof'));
    await expect(
      client([good], [], 2_000, { pool: { ...pool, simulate } }).submit(req),
    ).rejects.toMatchObject({ code: 'simulation_failed', reason: 'InvalidProof' });
    expect(good.posts).toHaveLength(0);
    expect(req.released).toEqual([10n]);
  });

  it('moves on when only the relayer asked is at fault, and still simulates for the next one', async () => {
    const broke = await relayer(10n, accepting());
    const good = await relayer(10n, accepting());
    const asked: string[] = [];
    const simulate = (_tx: PreparedTransaction, listing: RelayerListing) => {
      asked.push(listing.address);
      return listing === broke.listing
        ? Promise.reject(new RelayError('simulation_failed', 'reverts', 'InsufficientStake'))
        : Promise.resolve();
    };
    const req = request();
    const events: RelayProgress[] = [];
    const result = await client([broke, good], events, 2_000, {
      pool: { ...pool, simulate },
    }).submit(req);
    expect(result.relayer).toBe(good.listing);
    expect(asked).toEqual([broke.listing.address, good.listing.address]);
    expect(broke.posts).toHaveLength(0);
    // The same proof goes to the next relayer at the same fee.
    expect(req.released).toEqual([]);
    expect(events.some((e) => e.type === 'failover')).toBe(true);
  });

  it('frees the notes when every relayer is at fault', async () => {
    const broke = await relayer(10n, accepting());
    const req = request();
    const simulate = () =>
      Promise.reject(new RelayError('simulation_failed', 'reverts', 'InsufficientStake'));
    await expect(
      client([broke], [], 2_000, { pool: { ...pool, simulate } }).submit(req),
    ).rejects.toMatchObject({ reason: 'InsufficientStake' });
    expect(req.released).toEqual([10n]);
  });

  it('does not take a relayer at its word: a claimed confirmation that the pool does not show fails over', async () => {
    const liar = await relayer(10n, (req, _body, res) =>
      req.method === 'POST'
        ? json(res, 200, { id: 'lie', txHash: `0x${'de'.repeat(32)}` })
        : json(res, 200, { id: 'lie', status: 'confirmed', txHash: `0x${'de'.repeat(32)}` }),
    );
    const honest = await relayer(10n, accepting());
    const events: RelayProgress[] = [];
    const result = await client([liar, honest], events, 2_000, {
      confirmTimeoutMs: 150,
    }).submit(request());
    expect(result.relayer).toBe(honest.listing);
    expect(events.find((e) => e.type === 'failover')).toMatchObject({
      relayer: liar.listing,
      error: { code: 'unknown', reason: 'unverified' },
    });
    expect(events.filter((e) => e.type === 'confirmed')).toHaveLength(1);
  });

  it('refuses to prove again with other notes while an earlier version may still land', async () => {
    const silent = await relayer(5n, () => undefined);
    const good = await relayer(12n, accepting());
    const req = request([
      [1n, 2n, 3n],
      [7n, 8n, 9n],
    ]);
    await expect(client([silent, good], [], 200).submit(req)).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(good.posts).toHaveLength(0);
    expect(req.prepares).toEqual([5n, 12n]);
    expect(req.released).toEqual([5n, 12n]);
  });

  it('reports an unknown outcome when a relayer that never answered landed the transaction', async () => {
    const silentLander = await relayer(5n, (_req, body) => land(body));
    const late = await relayer(12n, (_req, _body, res) =>
      json(res, 422, {
        error: { code: 'simulation_failed', message: 'spent', reason: 'NullifierAlreadySpent' },
      }),
    );
    const req = request();
    await expect(client([silentLander, late], [], 200).submit(req)).rejects.toMatchObject({
      code: 'unknown_outcome',
    });
    // The pool already shows the notes spent, so no other relayer is asked and the notes stay reserved.
    expect(late.posts).toHaveLength(0);
    expect(req.released).toEqual([]);
  });

  it('reports the earlier relayer when a later one finds the notes already spent', async () => {
    let statusCalls = 0;
    // Accepts, reports the transaction dropped (so the client moves on) while it lands after all.
    const slow = await relayer(10n, (req, body, res) => {
      if (req.method === 'POST') return json(res, 200, { id: 'slow', txHash: HASH });
      statusCalls++;
      if (statusCalls === 1) {
        land(body === '' ? JSON.stringify(slow.posts[0]) : body);
        return json(res, 200, { id: 'slow', status: 'failed', code: 'dropped' });
      }
      json(res, 200, { id: 'slow', status: 'confirmed', txHash: HASH });
    });
    const late = await relayer(10n, (_req, _body, res) =>
      json(res, 422, {
        error: { code: 'simulation_failed', message: 'spent', reason: 'NullifierAlreadySpent' },
      }),
    );
    const result = await client([slow, late]).submit(request());
    expect(result.relayer).toBe(slow.listing);
    expect(result.id).toBe('slow');
  });

  it('fails when every relayer fails, after trying each once', async () => {
    const a = await relayer(10n, (_req, _body, res) =>
      json(res, 503, { error: { code: 'unavailable', message: 'down' } }),
    );
    const b = await relayer(10n, (_req, _body, res) =>
      json(res, 429, { error: { code: 'rate_limited', message: 'slow down' } }),
    );
    const req = request();
    await expect(client([a, b]).submit(req)).rejects.toMatchObject({ code: 'rate_limited' });
    expect(a.posts).toHaveLength(1);
    expect(b.posts).toHaveLength(1);
    expect(req.released).toEqual([10n]);
  });

  describe('when a relayer puts it in line', () => {
    /** Answers with a place in line, and with each status in turn; `submitted` is when it lands. */
    const inLine = (statuses: (Record<string, unknown> | number)[], fee = 10n) => {
      let posted = '';
      let polled = 0;
      const urls: string[] = [];
      const mock = relayer(fee, (req, body, res) => {
        if (req.method === 'POST') {
          posted = body;
          urls.push(req.url ?? '');
          return json(res, 200, { id: `job-${urls.length}`, queued: true });
        }
        const answer = statuses[Math.min(polled++, statuses.length - 1)]!;
        if (typeof answer === 'number') {
          return json(res, answer, { error: { code: 'not_found', message: 'no such job' } });
        }
        if (answer.txHash) land(posted);
        json(res, 200, { id: 'job-1', ...answer });
      });
      return { mock, urls };
    };
    const pending = { status: 'pending' };
    const submitted = { status: 'submitted', txHash: HASH };
    const confirmed = { status: 'confirmed', txHash: HASH };

    it('says that it can wait, and waits for its turn', async () => {
      const { mock, urls } = inLine([pending, pending, submitted, confirmed]);
      const events: RelayProgress[] = [];
      const result = await client([await mock], events).submit(request());
      expect(result.txHash).toBe(HASH);
      expect(urls).toEqual(['/base/v1/relay?queue=1']);
      const types = events.map((e) => e.type);
      expect(types).toEqual(['preparing', 'sending', 'queued', 'submitted', 'confirmed']);
    });

    it('waits longer than a transaction may take to be mined', async () => {
      const { mock } = inLine([...Array<typeof pending>(30).fill(pending), confirmed]);
      const options = { confirmTimeoutMs: 100, pollIntervalMs: 10 };
      const result = await client([await mock], [], 2_000, options).submit(request());
      expect(result.txHash).toBe(HASH);
    });

    it('takes a new place when the relayer has forgotten it', async () => {
      const { mock, urls } = inLine([pending, 404, pending, confirmed]);
      const result = await client([await mock]).submit(request());
      expect(urls).toHaveLength(2);
      expect(result.id).toBe('job-2');
    });

    it('goes to the next relayer with the same notes when it is not sent after all', async () => {
      const dropped = { status: 'failed', error: { code: 'simulation_failed' } };
      const first = await inLine([pending, dropped]).mock;
      const second = await relayer(11n, accepting());
      const result = await client([first, second]).submit(request());
      expect(result.relayer).toBe(second.listing);
    });

    it('frees the notes when nobody sends it, and says why', async () => {
      const dropped = { status: 'failed', error: { code: 'insufficient_relayer_balance' } };
      const first = await inLine([pending, dropped]).mock;
      const req = request();
      await expect(client([first]).submit(req)).rejects.toMatchObject({
        code: 'insufficient_relayer_balance',
      });
      expect(req.released).toEqual([10n]);
    });

    it('offers the higher fee a relayer asks for when its turn comes', async () => {
      const dropped = { status: 'failed', error: { code: 'fee_too_low', requiredFee: '12' } };
      const { mock, urls } = inLine([pending, dropped, confirmed]);
      const req = request();
      await client([await mock], [], 2_000, { maxRelayerFee: 100n }).submit(req);
      expect(req.prepares).toEqual([10n, 12n]);
      expect(urls).toHaveLength(2);
    });
  });

  describe('when the last relayer is busy', () => {
    const busyFor = (times: number, code = 'unavailable') => {
      const accept = accepting();
      let posts = 0;
      return relayer(10n, (req, body, res) => {
        if (req.method === 'POST' && ++posts <= times) {
          json(res, 503, { error: { code, message: 'too busy' } });
        } else accept(req, body, res);
      });
    };

    it.each(['unavailable', 'rate_limited'])(
      'asks it again with the same transaction (%s)',
      async (code) => {
        const busy = await busyFor(2, code);
        const events: RelayProgress[] = [];
        const req = request();
        const result = await client([busy], events, 2_000, { busyPausesMs: [5, 5, 5] }).submit(req);
        expect(result.relayer).toBe(busy.listing);
        expect(busy.posts).toHaveLength(3);
        expect(req.prepares).toEqual([10n]);
        expect(req.released).toEqual([]);
        expect(events.filter((e) => e.type === 'busy')).toHaveLength(2);
        expect(events.some((e) => e.type === 'failover')).toBe(false);
      },
    );

    it('gives up after the last pause and frees the notes', async () => {
      const busy = await busyFor(Infinity);
      const req = request();
      await expect(
        client([busy], [], 2_000, { busyPausesMs: [5, 5] }).submit(req),
      ).rejects.toMatchObject({ code: 'unavailable' });
      expect(busy.posts).toHaveLength(3);
      expect(req.released).toEqual([10n]);
    });

    it('goes to the next relayer first', async () => {
      const busy = await busyFor(Infinity);
      const other = await relayer(10n, accepting());
      const result = await client([busy, other], [], 2_000, { busyPausesMs: [5] }).submit(
        request(),
      );
      expect(result.relayer).toBe(other.listing);
      expect(busy.posts).toHaveLength(1);
    });

    it('does not wait for a no that another try will not change', async () => {
      const empty = await busyFor(Infinity, 'insufficient_relayer_balance');
      await expect(
        client([empty], [], 2_000, { busyPausesMs: [5, 5] }).submit(request()),
      ).rejects.toMatchObject({ code: 'insufficient_relayer_balance' });
      expect(empty.posts).toHaveLength(1);
    });
  });

  describe('when a relayer turns down a transaction that goes out all the same', () => {
    const NO = { error: { code: 'unavailable', message: 'the node failed' } };
    const SPENT = {
      error: { code: 'simulation_failed', message: 'spent', reason: 'NullifierAlreadySpent' },
    };
    const wentThrough = { code: 'unknown_outcome', reason: 'NullifierAlreadySpent' };

    it('finds it on chain before it asks again', async () => {
      const failing = await relayer(10n, (_req, body, res) => {
        land(body);
        json(res, 503, NO);
      });
      const req = request();
      await expect(
        client([failing], [], 2_000, { busyPausesMs: [5, 5] }).submit(req),
      ).rejects.toMatchObject(wentThrough);
      expect(failing.posts).toHaveLength(1);
      expect(req.released).toEqual([]);
    });

    it('finds it after the last try', async () => {
      const failing = await relayer(10n, (_req, body, res) => {
        if (failing.posts.length === 2) land(body);
        json(res, 503, NO);
      });
      const req = request();
      await expect(
        client([failing], [], 2_000, { busyPausesMs: [5] }).submit(req),
      ).rejects.toMatchObject(wentThrough);
      expect(req.released).toEqual([]);
    });

    it('takes "already spent" on the next try for its own doing, once the pool says so', async () => {
      const failing = await relayer(10n, (_req, body, res) => {
        if (failing.posts.length === 1) return json(res, 503, NO);
        // The relayer's node is ahead of the one this page reads.
        setTimeout(() => land(body), 15);
        json(res, 422, SPENT);
      });
      const req = request();
      await expect(
        client([failing], [], 2_000, { busyPausesMs: [5, 5] }).submit(req),
      ).rejects.toMatchObject(wentThrough);
      expect(req.released).toEqual([]);
    });

    it('does so at the next relayer too', async () => {
      const failing = await relayer(5n, (_req, _body, res) => json(res, 503, NO));
      const next = await relayer(5n, (_req, body, res) => {
        land(body);
        json(res, 422, SPENT);
      });
      const req = request();
      await expect(client([failing, next]).submit(req)).rejects.toMatchObject(wentThrough);
      expect(req.released).toEqual([]);
    });

    describe('and the next relayer charges more', () => {
      const asks = (answer: boolean) => {
        const confirmFeeIncrease = vi.fn(() => Promise.resolve(answer));
        return { randomBelow: scripted([0n]), price: 5n, confirmFeeIncrease };
      };

      it('does not ask for the higher fee once it is on chain', async () => {
        const failing = await relayer(5n, (_req, body, res) => {
          land(body);
          json(res, 503, NO);
        });
        const dear = await relayer(100n, accepting());
        const req = request();
        const options = asks(true);
        await expect(client([failing, dear], [], 2_000, options).submit(req)).rejects.toMatchObject(
          wentThrough,
        );
        expect(options.confirmFeeIncrease).not.toHaveBeenCalled();
        expect(req.released).toEqual([]);
        expect(dear.posts).toHaveLength(0);
      });

      it('finds it when it arrives while the user makes up their mind', async () => {
        let arrive = () => {};
        const failing = await relayer(5n, (_req, body, res) => {
          arrive = () => land(body);
          json(res, 503, NO);
        });
        const dear = await relayer(100n, accepting());
        const req = request();
        const options = {
          ...asks(false),
          confirmFeeIncrease: () => {
            arrive();
            return Promise.resolve(false);
          },
        };
        await expect(client([failing, dear], [], 2_000, options).submit(req)).rejects.toMatchObject(
          wentThrough,
        );
        expect(req.released).toEqual([]);
      });

      it('finds it when the version proved for the higher fee meets spent notes', async () => {
        let arrive = () => {};
        const failing = await relayer(5n, (_req, body, res) => {
          arrive = () => land(body);
          json(res, 503, NO);
        });
        const dear = await relayer(100n, (_req, _body, res) => {
          setTimeout(arrive, 15);
          json(res, 422, SPENT);
        });
        const req = request();
        await expect(
          client([failing, dear], [], 2_000, asks(true)).submit(req),
        ).rejects.toMatchObject(wentThrough);
        // Freed only to be proved again with; the second version's stay held.
        expect(req.released).toEqual([5n]);
      });

      it('finds it when proving again fails for want of the notes it spent', async () => {
        let arrive = () => {};
        const failing = await relayer(5n, (_req, body, res) => {
          arrive = () => land(body);
          json(res, 503, NO);
        });
        const dear = await relayer(100n, accepting());
        const req = request();
        const prepare = req.prepare.bind(req);
        req.prepare = (terms) => {
          if (terms.relayerFee === 5n) return prepare(terms);
          arrive();
          return Promise.reject(new Error('not enough'));
        };
        await expect(
          client([failing, dear], [], 2_000, asks(true)).submit(req),
        ).rejects.toMatchObject(wentThrough);
      });
    });

    it('frees the notes when another transaction spent them', async () => {
      const failing = await relayer(10n, (_req, _body, res) =>
        failing.posts.length === 1 ? json(res, 503, NO) : json(res, 422, SPENT),
      );
      const req = request();
      await expect(
        client([failing], [], 2_000, { busyPausesMs: [5, 5] }).submit(req),
      ).rejects.toMatchObject({ code: 'simulation_failed', reason: 'NullifierAlreadySpent' });
      expect(req.released).toEqual([10n]);
    });
  });

  it('draws the first relayer at random within the band', async () => {
    const cheap = await relayer(100n, accepting());
    const inBand = await relayer(120n, accepting());
    const req = request();
    // Sorted band is [100, 120]; pick 1 puts 120 first.
    const result = await client([cheap, inBand], [], 2_000, {
      randomBelow: scripted([1n]),
    }).submit(req);
    expect(result.relayer).toBe(inBand.listing);
    expect(req.prepares).toEqual([120n]);
    expect(cheap.posts).toHaveLength(0);
  });

  it('proves the common price for a relayer that asks for less', async () => {
    const low = await relayer(48n, accepting());
    const dear = await relayer(70n, accepting());
    const req = request();
    const relay = client([dear, low], [], 2_000, { price: 58n });
    expect(relay.candidates().map((r) => [r.relayer, r.fee])).toEqual([
      [low.listing, 58n],
      [dear.listing, 70n],
    ]);
    expect((await relay.submit(req)).relayer).toBe(low.listing);
    expect(req.prepares).toEqual([58n]);
  });

  it('follows a draw the app made earlier, so the fee it showed is the fee proved', async () => {
    const cheap = await relayer(100n, accepting());
    const inBand = await relayer(110n, accepting());
    const relay = client([cheap, inBand], [], 2_000, { randomBelow: scripted([1n]) });
    const order = relay.candidates();
    expect(order.map((r) => r.fee)).toEqual([110n, 100n]);
    const req = request();
    const result = await relay.submit(req, order);
    expect(result.relayer).toBe(inBand.listing);
    expect(req.prepares).toEqual([110n]);
  });

  it('asks before a higher fee only, and fails over silently to an equal or lower one', async () => {
    const a = await relayer(120n, down);
    const b = await relayer(110n, down);
    const c = await relayer(100n, down);
    const d = await relayer(150n, accepting());
    const asked: FeeIncrease[] = [];
    const req = request();
    // Drawn from [100, 110, 120, 150] as [120, 110, 100, 150]; 150 is outside the band anyway.
    const result = await client([a, b, c, d], [], 2_000, {
      randomBelow: scripted([2n, 1n, 0n]),
      confirmFeeIncrease: (increase) => {
        asked.push(increase);
        return Promise.resolve(true);
      },
    }).submit(req);
    expect(result.relayer).toBe(d.listing);
    expect(asked).toEqual([{ previousFee: 120n, newFee: 150n, relayer: d.listing }]);
    expect(req.prepares).toEqual([120n, 110n, 100n, 150n]);
  });

  it('measures each increase against the last fee the user confirmed', async () => {
    const a = await relayer(100n, down);
    const b = await relayer(120n, down);
    const c = await relayer(110n, down);
    const d = await relayer(130n, accepting());
    const asked: [bigint, bigint][] = [];
    // Drawn from [100, 110, 120, 130] as [100, 120, 110, 130].
    const result = await client([a, b, c, d], [], 2_000, {
      randomBelow: scripted([0n, 1n, 0n]),
      confirmFeeIncrease: ({ previousFee, newFee }) => {
        asked.push([previousFee, newFee]);
        return Promise.resolve(true);
      },
    }).submit(request());
    expect(result.relayer).toBe(d.listing);
    expect(asked).toEqual([
      [100n, 120n],
      [120n, 130n],
    ]);
  });

  it('stops with fee_increase_declined and frees the notes when the user says no', async () => {
    const cheap = await relayer(100n, down);
    const dear = await relayer(150n, accepting());
    const req = request();
    const asked: FeeIncrease[] = [];
    await expect(
      client([cheap, dear], [], 2_000, {
        confirmFeeIncrease: (increase) => {
          asked.push(increase);
          return Promise.resolve(false);
        },
      }).submit(req),
    ).rejects.toMatchObject({ code: 'fee_increase_declined' });
    expect(asked).toHaveLength(1);
    expect(dear.posts).toHaveLength(0);
    expect(req.prepares).toEqual([100n]);
    expect(req.released).toEqual([100n]);
  });

  it('asks a relayer again at the fee it names once gas has risen, after the others and with a yes', async () => {
    const accept = accepting();
    let refusals = 0;
    const risen = await relayer(100n, (req, body, res) =>
      refusals++ === 0 ? tooLow('130')(req, body, res) : accept(req, body, res),
    );
    const other = await relayer(110n, down);
    const asked: FeeIncrease[] = [];
    const req = request();
    const result = await client([risen, other], [], 2_000, {
      randomBelow: scripted([0n]),
      confirmFeeIncrease: (increase) => {
        asked.push(increase);
        return Promise.resolve(true);
      },
    }).submit(req);
    expect(result.relayer).toBe(risen.listing);
    expect(req.prepares).toEqual([100n, 110n, 130n]);
    expect(asked.map(({ previousFee, newFee }) => [previousFee, newFee])).toEqual([
      [100n, 110n],
      [110n, 130n],
    ]);
  });

  it('asks a relayer again once only, and never above what the pool allows', async () => {
    let fee = 100;
    const greedy = await relayer(100n, (...call) => tooLow(String((fee += 50)))(...call));
    const req = request();
    await expect(client([greedy], [], 2_000).submit(req)).rejects.toMatchObject({
      code: 'fee_too_low',
    });
    expect(req.prepares).toEqual([100n, 150n]);

    const capped = await relayer(100n, tooLow('201'));
    const once = request();
    await expect(
      client([capped], [], 2_000, { maxRelayerFee: 200n }).submit(once),
    ).rejects.toMatchObject({ code: 'fee_too_low' });
    expect(once.prepares).toEqual([100n]);
  });

  it('hands nothing to a relayer that does not answer, and frees the notes when none does', async () => {
    const gone = await relayer(100n, accepting());
    const server = servers.at(-1)!;
    server.closeAllConnections();
    await new Promise((closed) => server.close(closed));
    const up = await relayer(110n, accepting());
    const both = request();
    const order = client([gone, up], [], 2_000, { randomBelow: scripted([0n]) });
    expect((await order.submit(both)).relayer).toBe(up.listing);

    const alone = request();
    await expect(client([gone], [], 2_000).submit(alone)).rejects.toMatchObject({
      code: 'network',
    });
    expect(gone.posts).toHaveLength(0);
    expect(alone.released).toEqual([100n]);
  });

  it('asks again whether a relayer answers once the connection is back', async () => {
    const up = await relayer(100n, accepting());
    const { health } = up;
    let asked = 0;
    up.health = (req, body, res) => (++asked === 1 ? res.destroy() : health(req, body, res));
    const req = request();
    expect((await client([up], [], 2_000).submit(req)).relayer).toBe(up.listing);
    expect(req.prepares).toEqual([100n]);
  });

  it('asks a relayer that went silent again before it gives up', async () => {
    const accept = accepting();
    let posts = 0;
    const slow = await relayer(100n, (req, body, res) => {
      if (req.method === 'POST' && ++posts === 1) return;
      accept(req, body, res);
    });
    const req = request();
    const result = await client([slow], [], 200).submit(req);
    expect(result.relayer).toBe(slow.listing);
    expect(req.prepares).toEqual([100n]);
  });

  it('frees the notes when a relayer that went silent says no the second time', async () => {
    let asked = 0;
    const refuses = await relayer(100n, (r, b, res) => {
      if (++asked > 1) down(r, b, res);
    });
    const refused = request();
    await expect(client([refuses], [], 200).submit(refused)).rejects.toMatchObject({
      code: 'unavailable',
    });
    expect(refused.released).toEqual([100n]);
  });

  it.each(['rate_limited', 'paused'])(
    'keeps the notes reserved when a relayer that went silent then says %s without a look',
    async (code) => {
      let asked = 0;
      const unread = await relayer(100n, (_req, _body, res) => {
        if (++asked > 1) json(res, 429, { error: { code, message: 'not now' } });
      });
      const req = request();
      await expect(client([unread], [], 200).submit(req)).rejects.toMatchObject({
        code: 'unknown_outcome',
      });
      expect(req.released).toEqual([]);
    },
  );

  describe('behind a server that puts up its own error page', () => {
    const page =
      (status: number): Handler =>
      (_req, _body, res) => {
        res.writeHead(status, { 'content-type': 'text/html' });
        res.end('<h1>Not the relayer</h1>');
      };
    /** A relayer whose first answer is lost to that page, and which gives `later` from then on. */
    const lost = (status: number, later: Handler) => {
      let posts = 0;
      return relayer(100n, (req, body, res) =>
        (req.method === 'POST' && ++posts === 1 ? page(status) : later)(req, body, res),
      );
    };

    it.each([502, 504, 200])(
      'finds a transaction whose answer was lost to a %i',
      async (status) => {
        const behind = await lost(status, accepting());
        const req = request();
        const result = await client([behind]).submit(req);
        expect(result.relayer).toBe(behind.listing);
        expect(behind.posts).toHaveLength(2);
        expect(behind.posts[1]).toEqual(behind.posts[0]);
        expect(req.prepares).toEqual([100n]);
        expect(req.released).toEqual([]);
      },
    );

    it('finds the hash of a transaction that landed before the page came up', async () => {
      const answer = accepting();
      let posts = 0;
      const behind = await relayer(100n, (req, body, res) => {
        if (req.method !== 'POST' || ++posts > 1) return answer(req, body, res);
        land(body);
        page(504)(req, body, res);
      });
      const req = request();
      const result = await client([behind]).submit(req);
      expect(result).toMatchObject({ relayer: behind.listing, txHash: HASH });
      expect(behind.posts).toHaveLength(2);
      expect(req.released).toEqual([]);
    });

    it.each([502, 403])('keeps the notes reserved while it only gets a %i', async (status) => {
      const behind = await lost(502, page(status));
      const req = request();
      await expect(client([behind]).submit(req)).rejects.toMatchObject({ code: 'unknown_outcome' });
      expect(req.released).toEqual([]);
    });

    it('is told before it hands anything over that the relayer is gone', async () => {
      const gone = await relayer(100n, accepting());
      gone.health = page(502);
      const req = request();
      await expect(client([gone]).submit(req)).rejects.toMatchObject({ code: 'network' });
      expect(gone.posts).toHaveLength(0);
      expect(req.released).toEqual([100n]);
    });

    it('still asks a relayer that says itself that it is in bad shape', async () => {
      const weak = await relayer(100n, accepting());
      weak.health = (_req, _body, res) => json(res, 503, { status: 'degraded' });
      expect((await client([weak]).submit(request())).relayer).toBe(weak.listing);
    });
  });

  it('treats a missing or failing confirmation as a no', async () => {
    const cheap = await relayer(100n, down);
    const dear = await relayer(150n, accepting());
    const withoutCallback = new RelayClient({
      relayers: [cheap.listing, dear.listing],
      chainId: CHAIN,
      pool,
      allowHttp: true,
    });
    await expect(withoutCallback.submit(request())).rejects.toMatchObject({
      code: 'fee_increase_declined',
    });
    await expect(
      client([cheap, dear], [], 2_000, {
        confirmFeeIncrease: () => Promise.reject(new Error('closed')),
      }).submit(request()),
    ).rejects.toMatchObject({ code: 'fee_increase_declined' });
    expect(dear.posts).toHaveLength(0);
  });

  it('keeps the notes reserved on a no while a silent relayer may still submit them', async () => {
    const silent = await relayer(5n, () => undefined);
    const dear = await relayer(12n, accepting());
    const req = request();
    await expect(
      client([silent, dear], [], 200, {
        confirmFeeIncrease: () => Promise.resolve(false),
      }).submit(req),
    ).rejects.toMatchObject({ code: 'fee_increase_declined' });
    expect(dear.posts).toHaveLength(0);
    expect(req.released).toEqual([]);
  });

  it('refuses when no relayer quotes the native coin for the chain', async () => {
    const tokenOnly = await relayer(undefined, accepting());
    await expect(client([tokenOnly]).submit(request())).rejects.toMatchObject({
      code: 'unsupported_chain',
    });
  });

  it('refuses a deposit, which only the user can submit', async () => {
    const good = await relayer(10n, accepting());
    const deposit = { ...prepared(10n), kind: 'deposit' as const };
    await expect(
      client([good]).submit({ prepare: () => Promise.resolve(deposit) }),
    ).rejects.toThrow(/deposit/);
    expect(good.posts).toHaveLength(0);
  });
});
