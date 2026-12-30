import { base58 } from '@scure/base';
import { zeroAddress } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import {
  InsufficientFundsError,
  MemoryStore,
  StaleStoreError,
  Scanner,
  TransactionBuilder,
  decodeAddress,
  deriveShieldedKeys,
  encodeAddress,
  evmChain,
  newPaymentAddress,
  solanaChain,
} from '../src/index';
import type { ShieldedStore } from '../src/index';
import { fromHex } from '../src/bytes';
import {
  SolanaNodeError,
  PoolAccounts,
  TOKEN_PROGRAM,
  TransactionExpiredError,
  decodePayload,
  legacyMessage,
  sendAndConfirm,
  signedTransaction,
  solanaRpc,
  solanaSource,
  toBase58,
  waitingMoney,
} from '../src/solana/index';
import { stubProver } from './fake-chain';
import {
  DEPOSITOR,
  FakeSolana,
  LOCAL,
  POOL,
  RECIPIENT,
  RELAYER,
  USDC_MINT,
  pool,
  solanaDomain,
  solanaPool,
} from './fake-solana';

/** A Solana node, or a relayer beside it, that lies, falls behind or breaks off; and people who are only unlucky. */

const SOL = 1_000_000_000n;
const NATIVE = solanaPool.feeAsset;
const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), LOCAL);
const bob = deriveShieldedKeys(new Uint8Array(64).fill(2), LOCAL);
/** What is left of a deposit after the pool's 0.15%. */
const kept = (amount: bigint) => amount - (amount * 15n) / 10_000n;

type Params = [string, Record<string, unknown>];
type Change = (method: string, params: Params, honest: unknown) => unknown;

/** Thrown inside a fake node to answer with an error of its own. */
class NodeRefusal extends Error {}
const busy = () => {
  throw new NodeRefusal('Connection rate limits exceeded');
};

/** `node` with its answers changed on the way: `change` gets the true one. */
const lying =
  (node: FakeSolana, change: Change): typeof fetch =>
  async (url, init) => {
    const { method, params } = JSON.parse(init!.body as string) as {
      method: string;
      params: Params;
    };
    try {
      const { result } = (await (await node.fetch(url, init)).json()) as { result: unknown };
      return Response.json({ jsonrpc: '2.0', id: 1, result: change(method, params, result) });
    } catch (error) {
      if (!(error instanceof NodeRefusal)) throw error;
      const { message } = error;
      return Response.json({ jsonrpc: '2.0', id: 1, error: { code: 429, message } });
    }
  };

/** Several nodes behind one client, by name, asked in this order. */
function between(nodes: Record<string, typeof fetch>) {
  const ask: typeof fetch = (url, init) => nodes[url as string]!(url, init);
  // A spare node is left again at once, so each question starts with the first.
  return solanaRpc(Object.keys(nodes), { fetch: ask, spareMs: 0 });
}

async function open(
  rpc: ReturnType<typeof solanaRpc>,
  { keys = alice, store = new MemoryStore() }: { keys?: typeof alice; store?: ShieldedStore } = {},
) {
  const source = solanaSource(rpc, pool, { chain: LOCAL, domain: solanaDomain });
  const scanner = await Scanner.open({
    keys,
    source,
    store,
    domain: solanaDomain,
    confirmations: 0n,
  });
  const builder = new TransactionBuilder({ keys, scanner, pool: solanaPool, prover: stubProver });
  return { source, scanner, builder, store };
}
const at = (ask: typeof fetch) => solanaRpc('http://node', { fetch: ask });

const made = new Map<string, Promise<Uint8Array>>();
/** A deposit's payload; making one takes a moment, so each is made once. */
function deposit(amount: bigint, keys = alice): Promise<Uint8Array> {
  const key = `${keys.ivk}:${amount}`;
  const known = made.get(key);
  if (known) return known;
  const making = open(at(new FakeSolana().fetch), { keys }).then(async ({ builder, scanner }) => {
    await scanner.sync();
    return fromHex((await builder.deposit({ token: zeroAddress, amount })).data);
  });
  made.set(key, making);
  return making;
}

/** A chain on which these deposits landed one after another, each under a root before the next. */
function chainOf(...payloads: Uint8Array[]) {
  const node = new FakeSolana();
  for (const payload of payloads) {
    node.include(payload, DEPOSITOR);
    node.advance();
  }
  return node;
}

describe('two nodes that do not agree on how far the chain is', () => {
  /**
   * The first node tells the slot and is then too busy for the tree, which one some slots behind it tells. After
   * `catchUp` both know the same and have time.
   */
  function split(ahead: FakeSolana, behind: FakeSolana) {
    let apart = true;
    const first = lying(ahead, (method, _, honest) =>
      method === 'getSlot' || !apart ? honest : busy(),
    );
    const second: typeof fetch = (...asked) => (apart ? behind : ahead).fetch(...asked);
    return { rpc: between({ one: first, two: second }), catchUp: () => (apart = false) };
  }

  it('still shows a payment that the one behind had not seen yet', async () => {
    const chain = chainOf(await deposit(1n * SOL));
    const { rpc, catchUp } = split(chain, new FakeSolana());
    const { scanner } = await open(rpc);
    await scanner.sync();
    expect(scanner.balance(NATIVE), 'not there yet').toBe(0n);

    catchUp();
    await scanner.sync();
    expect(scanner.balance(NATIVE), 'both nodes have it by now').toBe(kept(1n * SOL));
  });

  it('still shows it after a reload', async () => {
    const [first, second] = [await deposit(1n * SOL), await deposit(2n * SOL)];
    const chain = chainOf(first, second);
    const { scanner, store } = await open(split(chain, chainOf(first)).rpc);
    await scanner.sync();
    expect(scanner.balance(NATIVE)).toBe(kept(1n * SOL));

    chain.slot += 100;
    const again = await open(at(chain.fetch), { store });
    await again.scanner.sync();
    expect(again.scanner.balance(NATIVE)).toBe(kept(1n * SOL) + kept(2n * SOL));
  });

  it('goes on once somebody else pays in, without a reload', async () => {
    const [first, second, theirs] = await Promise.all([
      deposit(1n * SOL),
      deposit(2n * SOL),
      deposit(5n * SOL, bob),
    ]);
    const chain = chainOf(first, second);
    const { rpc, catchUp } = split(chain, chainOf(first));
    const { scanner } = await open(rpc);
    await scanner.sync();
    catchUp();
    chain.include(theirs, DEPOSITOR);
    chain.advance();
    for (let look = 0; look < 5; look++) await scanner.sync().catch(() => undefined);
    expect(scanner.balance(NATIVE)).toBe(kept(1n * SOL) + kept(2n * SOL));
  });

  it('does not call a transaction too late that landed in its last block', async () => {
    const transaction = signedTransaction(
      legacyMessage({
        payer: RELAYER,
        blockhash: new Uint8Array(32).fill(1),
        instructions: [],
        limits: { units: 1_000 },
      }),
      [new Uint8Array(64).fill(7)],
    );
    const signature = base58.encode(new Uint8Array(64).fill(7));
    let looks = 0;
    const answers: Record<string, (method: string) => unknown> = {
      // Two blocks past the last one the transaction was good for, and busy after that.
      one: (method) => (method === 'getBlockHeight' ? 12 : busy()),
      // Three blocks behind: it does not have the transaction at the first look.
      two: (method) => {
        if (method === 'sendTransaction') return signature;
        if (method === 'getBlockHeight') return 9;
        const landed = { slot: 5, err: null, confirmationStatus: 'confirmed' };
        return { value: [looks++ === 0 ? null : landed] };
      },
    };
    const ask = ((url: string, init: { body: string }) => {
      const { method } = JSON.parse(init.body) as { method: string };
      try {
        return Promise.resolve(Response.json({ result: answers[url]!(method) }));
      } catch (error) {
        const { message } = error as Error;
        return Promise.resolve(Response.json({ error: { code: 429, message } }));
      }
    }) as unknown as typeof fetch;
    const rpc = solanaRpc(['one', 'two'], { fetch: ask, spareMs: 0 });
    await expect(sendAndConfirm(rpc, transaction, 10n, { everyMs: 1 })).resolves.toMatchObject({
      signature,
    });
  });
});

describe('a node that lies about the history', () => {
  it.each<[string, Change]>([
    ['the network', (method, _, honest) => (method === 'getSlot' ? 1_000_000_000_000 : honest)],
    [
      'a payment',
      (method, _, honest) =>
        method === 'getTransaction' ? { ...(honest as object), slot: 1_000_000_000_000 } : honest,
    ],
  ])('cannot hide what comes later by one far-off slot for %s', async (_, lie) => {
    const chain = chainOf(await deposit(1n * SOL));
    let ask = lying(chain, lie);
    const { scanner } = await open(at((...asked) => ask(...asked)));
    await scanner.sync().catch(() => undefined);
    ask = chain.fetch;
    chain.include(await deposit(2n * SOL), DEPOSITOR);
    chain.advance();
    await scanner.sync();
    expect(scanner.balance(NATIVE)).toBe(kept(1n * SOL) + kept(2n * SOL));
  });

  it('does not leave a payment it made up in the saved balance for good', async () => {
    const [first, theirs, madeUp, later] = await Promise.all([
      deposit(1n * SOL),
      deposit(5n * SOL, bob),
      deposit(3n * SOL),
      deposit(2n * SOL),
    ]);
    // The node writes a payment of its own over somebody else's, and works out the running hash to match.
    const { scanner, store } = await open(at(chainOf(first, madeUp).fetch));
    await scanner.sync();
    expect(scanner.balance(NATIVE), 'one node alone can show this').toBe(
      kept(1n * SOL) + kept(3n * SOL),
    );

    const honest = chainOf(first, theirs, later);
    const again = await open(at(honest.fetch), { store });
    // For a while it looks as if the node only had less than another one.
    await expect(again.scanner.sync()).rejects.toThrow(SolanaNodeError);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 21_000);
    const found = await again.scanner.sync().then(
      () => again.scanner.balance(NATIVE),
      (error: unknown) => error,
    );
    clock.mockRestore();
    // Either will do: refused, for the app to start the scan over, or right.
    if (!(found instanceof StaleStoreError)) {
      const { data } = await again.builder.withdraw({
        token: zeroAddress,
        amount: SOL / 2n,
        recipient: toBase58(RECIPIENT),
      });
      expect(() => honest.include(fromHex(data), DEPOSITOR), 'it can be paid out').not.toThrow();
      expect(found).toBe(kept(1n * SOL) + kept(2n * SOL));
    }
  });

  it('is not believed when it goes back to an older state', async () => {
    const [first, second] = [await deposit(1n * SOL), await deposit(2n * SOL)];
    const [older, newer] = [chainOf(first), chainOf(first, second)];
    let ask = newer.fetch;
    const { scanner } = await open(at((...asked) => ask(...asked)));
    await scanner.sync();
    ask = older.fetch;
    await expect(scanner.sync()).rejects.toThrow('behind');
    expect(scanner.balance(NATIVE)).toBe(kept(1n * SOL) + kept(2n * SOL));
    ask = newer.fetch;
    await scanner.sync();
    expect(scanner.balance(NATIVE)).toBe(kept(1n * SOL) + kept(2n * SOL));
  });

  it('only delays what it hides when it is behind from the start', async () => {
    const [first, second] = [await deposit(1n * SOL), await deposit(2n * SOL)];
    const chain = chainOf(first);
    const { scanner } = await open(at(chain.fetch));
    await scanner.sync();
    chain.include(second, DEPOSITOR);
    chain.advance();
    await scanner.sync();
    expect(scanner.balance(NATIVE)).toBe(kept(1n * SOL) + kept(2n * SOL));
  });

  it('cannot pass another pool of the same program off as this one', async () => {
    const elsewhere = new PoolAccounts({ ...pool.ref, pool: RECIPIENT });
    const other = new FakeSolana(elsewhere);
    const { source } = await open(at(other.fetch));
    await expect(source.latestBlock()).rejects.toThrow('the tree is of another pool');
  });

  it('cannot pass an account of another program off as the tree', async () => {
    const chain = chainOf(await deposit(1n * SOL));
    const { source } = await open(
      at(
        lying(chain, (method, _, honest) => {
          if (method !== 'getAccountInfo') return honest;
          const { value } = honest as { value: object };
          return { value: { ...value, owner: toBase58(TOKEN_PROGRAM) } };
        }),
      ),
    );
    await expect(source.latestBlock()).rejects.toThrow('the pool has no tree on this chain');
  });

  it('is found out when it answers for one transaction with another', async () => {
    const chain = chainOf(await deposit(1n * SOL), await deposit(2n * SOL));
    let first: unknown;
    const { source } = await open(
      at(
        lying(chain, (method, _, honest) =>
          method === 'getTransaction' ? (first ??= honest) : honest,
        ),
      ),
    );
    await expect(source.latestBlock()).rejects.toThrow('the pool has 10 notes');
  });

  it.each<[string, Change]>([
    ['nothing', () => null],
    ['a page of a website', () => '<html><script>alert(1)</script></html>'],
    ['numbers that are none', () => ({ value: { lamports: 'x', owner: 'x', data: ['x'] } })],
    [
      'half an account',
      (method, _, honest) =>
        method === 'getSlot'
          ? honest
          : { value: { lamports: 1, owner: toBase58(pool.ref.program), data: ['AgAA', 'base64'] } },
    ],
    [
      'a transaction without its inside',
      (method, _, honest) =>
        method === 'getTransaction'
          ? { slot: 1, transaction: ['AQ==', 'base64'], meta: { err: null, fee: 1 } }
          : honest,
    ],
    ['no such transaction', (method, _, honest) => (method === 'getTransaction' ? null : honest)],
  ])('changes nothing by answering with %s', async (_, lie) => {
    const chain = chainOf(await deposit(1n * SOL));
    let ask: typeof fetch = chain.fetch;
    const { scanner } = await open(at((...asked) => ask(...asked)));
    await scanner.sync();
    chain.include(await deposit(2n * SOL), DEPOSITOR);
    chain.advance();
    ask = lying(chain, lie);
    await expect(scanner.sync()).rejects.toBeInstanceOf(Error);
    expect(scanner.balance(NATIVE)).toBe(kept(1n * SOL));
    ask = chain.fetch;
    await scanner.sync();
    expect(scanner.balance(NATIVE)).toBe(kept(1n * SOL) + kept(2n * SOL));
  });
});

describe('a long list of transactions', () => {
  const PAGE = 1_000;

  /** Transactions of strangers that only name the pool's address: anybody can make them, for the network fee. */
  async function crowded(strangers: number) {
    const chain = chainOf(await deposit(1n * SOL));
    for (let i = 0; i < strangers; i++) chain.land([]);
    return chain;
  }
  /** Real nodes hand out a thousand at most. */
  const inPages: Change = (method, _, honest) =>
    method === 'getSignaturesForAddress' ? (honest as unknown[]).slice(0, PAGE) : honest;
  const read = (chain: FakeSolana) => chain.calls.filter((c) => c === 'getTransaction').length;

  it('is walked to its end, each transaction once', async () => {
    const chain = await crowded(2 * PAGE + 300);
    const { scanner } = await open(at(lying(chain, inPages)));
    await scanner.sync();
    expect(scanner.balance(NATIVE)).toBe(kept(1n * SOL));
    expect(chain.calls.filter((c) => c === 'getSignaturesForAddress')).toHaveLength(3);
    expect(read(chain)).toBe(chain.sent.length);
  });

  it('is an error, not a smaller balance, when the node cuts it short', async () => {
    const chain = await crowded(300);
    const { scanner } = await open(
      at(
        lying(chain, (method, _, honest) =>
          method === 'getSignaturesForAddress' ? (honest as unknown[]).slice(0, 100) : honest,
        ),
      ),
    );
    await expect(scanner.sync()).rejects.toThrow('the node showed 0');
  });

  it('is not read whole again on every visit', async () => {
    const chain = await crowded(2 * PAGE);
    const { scanner, store } = await open(at(lying(chain, inPages)));
    await scanner.sync();
    const firstVisit = read(chain);
    chain.calls.length = 0;
    const again = await open(at(lying(chain, inPages)), { store });
    await again.scanner.sync();
    expect(again.scanner.balance(NATIVE)).toBe(kept(1n * SOL));
    expect(read(chain), `the first visit read ${firstVisit}`).toBeLessThan(firstVisit / 10);
  });

  it('ends even when the node hands out the same page for ever', async () => {
    const chain = await crowded(PAGE + 10);
    let pages = 0;
    const { source } = await open(
      at(
        lying(chain, (method, params, honest) => {
          if (method !== 'getSignaturesForAddress') return honest;
          // Far more than the pool can have: whoever still asks would never stop.
          if (++pages === 100) throw new Error('still asking');
          return params[1].before
            ? [...chain.sent]
                .slice(0, PAGE)
                .map(({ signature, slot }) => ({ signature, slot, err: null }))
            : (honest as unknown[]).slice(0, PAGE);
        }),
      ),
    );
    await source.latestBlock().catch(() => undefined);
    expect(pages).toBeLessThan(100);
  });
});

describe('notes that are not what they say', () => {
  it('count for nothing when the commitment is of another one', async () => {
    const chain = new FakeSolana();
    const forged = (await deposit(3n * SOL)).slice();
    // The first commitment, with the encrypted note beside it left as it was.
    forged.fill(1, 320, 480);
    chain.include(forged, DEPOSITOR);
    const { source, scanner } = await open(at(chain.fetch));
    await scanner.sync();
    const { change, incoming } = waitingMoney(source.transactions(), {
      keys: alice,
      domain: solanaDomain,
      notes: [],
    });
    expect([change.size, incoming.length]).toEqual([0, 0]);
    chain.advance();
    await scanner.sync();
    expect(scanner.balance(NATIVE)).toBe(0n);
  });
});

describe('sending', () => {
  const transaction = signedTransaction(
    legacyMessage({
      payer: RELAYER,
      blockhash: new Uint8Array(32).fill(1),
      instructions: [],
      limits: { units: 1_000 },
    }),
    [new Uint8Array(64).fill(7)],
  );
  const signature = base58.encode(new Uint8Array(64).fill(7));
  const node = (answers: Record<string, (() => unknown) | undefined>) =>
    solanaRpc('http://node', {
      fetch: ((_url: string, init: { body: string }) => {
        const { method } = JSON.parse(init.body) as { method: string };
        return Promise.resolve(Response.json({ result: answers[method]!() }));
      }) as unknown as typeof fetch,
    });

  it('goes by the signature it knows, not by the one the node hands back', async () => {
    const rpc = node({
      sendTransaction: () => base58.encode(new Uint8Array(64).fill(9)),
      getBlockHeight: () => 1,
      getSignatureStatuses: () => ({
        value: [{ slot: 5, err: null, confirmationStatus: 'confirmed' }],
      }),
    });
    expect((await sendAndConfirm(rpc, transaction, 10n, { everyMs: 1 })).signature).toBe(signature);
  });

  it('does not count one that a single leader has seen and the network then dropped', async () => {
    let looks = 0;
    const rpc = node({
      sendTransaction: () => signature,
      getBlockHeight: () => (looks < 5 ? 1 : 43),
      getSignatureStatuses: () => ({
        value: [looks++ < 5 ? { slot: 5, err: null, confirmationStatus: 'processed' } : null],
      }),
    });
    await expect(sendAndConfirm(rpc, transaction, 10n, { everyMs: 1 })).rejects.toBeInstanceOf(
      TransactionExpiredError,
    );
  });
});

describe('amounts and addresses at their edges', () => {
  async function withOneSol() {
    const chain = chainOf(await deposit(1n * SOL));
    const account = await open(at(chain.fetch));
    await account.scanner.sync();
    return account;
  }

  it.each([
    ['nothing', 0n],
    ['less than nothing', -1n],
    ['more than Solana can count', 1n << 64n],
  ])('makes no deposit of %s', async (_, amount) => {
    const { builder } = await withOneSol();
    await expect(builder.deposit({ token: zeroAddress, amount })).rejects.toBeInstanceOf(Error);
  });

  it('makes one of the most Solana can count', async () => {
    const { builder } = await withOneSol();
    const most = (1n << 64n) - 1n;
    const { data } = await builder.deposit({ token: USDC_MINT, amount: most });
    expect(decodePayload(fromHex(data)).amount).toBe(most);
  });

  it('charges its fee on the smallest amounts without going below zero', async () => {
    const { builder } = await withOneSol();
    for (const amount of [1n, 2n, 666n, 667n]) {
      const { moorFee, amount: said } = await builder
        .deposit({ token: USDC_MINT, amount })
        .then((tx) => decodePayload(fromHex(tx.data)));
      expect(said).toBe(amount);
      expect(moorFee).toBeLessThanOrEqual(amount);
    }
  });

  it('takes nothing out that is not there', async () => {
    const { builder, scanner } = await withOneSol();
    const recipient = toBase58(RECIPIENT);
    const over = scanner.balance(NATIVE) + 1n;
    await expect(
      builder.withdraw({ token: zeroAddress, amount: over, recipient }),
    ).rejects.toBeInstanceOf(InsufficientFundsError);
    await expect(
      builder.withdraw({ token: USDC_MINT, amount: 1n, recipient }),
    ).rejects.toBeInstanceOf(InsufficientFundsError);
    expect(builder.holds.size).toBe(0);
  });

  it('refuses a relayer fee larger than the amount', async () => {
    const { builder } = await withOneSol();
    await expect(
      builder.withdraw({
        token: zeroAddress,
        amount: SOL / 2n,
        recipient: toBase58(RECIPIENT),
        relay: { relayerFee: SOL, fromAmount: { direct: SOL } },
      }),
    ).rejects.toBeInstanceOf(Error);
    expect(builder.holds.size).toBe(0);
  });

  it.each([
    ['nothing', ''],
    ['an address one byte short', base58.encode(new Uint8Array(31).fill(9))],
    ['one a byte long', base58.encode(new Uint8Array(33).fill(9))],
    ['letters that base58 leaves out', '0OIl'.repeat(10)],
    ['an EVM wallet', '0x00000000000000000000000000000000000000aa'],
    ['a Moor address', encodeAddress(newPaymentAddress(bob))],
    ['the system program, which is thirty-two zeros', '11111111111111111111111111111111'],
  ])('pays nothing out to %s', async (_, recipient) => {
    const { builder } = await withOneSol();
    await expect(
      builder.withdraw({ token: zeroAddress, amount: SOL / 2n, recipient }),
    ).rejects.toBeInstanceOf(Error);
    expect(builder.holds.size).toBe(0);
  });

  it('sends to no Moor address of another chain', async () => {
    const { builder } = await withOneSol();
    const root = new Uint8Array(64).fill(2);
    for (const chain of [solanaChain(101), solanaChain(103), evmChain(4663), evmChain(8453)]) {
      const to = encodeAddress(newPaymentAddress(deriveShieldedKeys(root, chain)));
      await expect(
        builder.send({ token: zeroAddress, amount: SOL / 2n, to }),
      ).rejects.toBeInstanceOf(Error);
    }
    expect(builder.holds.size).toBe(0);
  });
});

describe('the keys of one signature', () => {
  const root = new Uint8Array(64).fill(5);

  it('are the same every time, and others on every network', () => {
    const chains = [
      solanaChain(101),
      solanaChain(103),
      solanaChain(104),
      evmChain(101),
      evmChain(104),
    ];
    const keys = chains.map((chain) => deriveShieldedKeys(root, chain));
    expect(deriveShieldedKeys(root, solanaChain(101)).ivk).toBe(keys[0]!.ivk);
    expect(new Set(keys.map((k) => k.ivk)).size).toBe(chains.length);
    expect(new Set(keys.map((k) => k.ownerKey)).size).toBe(chains.length);
  });

  it('give addresses that only read on their own network', () => {
    const text = encodeAddress(newPaymentAddress(deriveShieldedKeys(root, solanaChain(104))));
    expect(() => decodeAddress(text, solanaChain(103))).toThrow();
    expect(() => decodeAddress(text, solanaChain(101))).toThrow();
    expect(() => decodeAddress(text, evmChain(104))).toThrow();
  });
});

it('reads the pool these tests go by', () => expect(pool.ref.pool).toBe(POOL));
