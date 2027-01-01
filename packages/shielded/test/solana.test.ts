import { bls12_381 } from '@noble/curves/bls12-381';
import { concatBytes, getAddress, hexToBytes, numberToHex, pad, zeroAddress } from 'viem';
import { describe, expect, it, vi } from 'vitest';

import {
  MemoryStore,
  ScanIntegrityError,
  Scanner,
  TransactionBuilder,
  decodeAddress,
  deriveShieldedKeys,
  encodeAddress,
  newPaymentAddress,
  tokenAssetId,
  crossingSolanaKey,
  moorFeeOf,
  newCrossing,
} from '../src/index';
import type { PreparedTransaction } from '../src/index';
import { fromHex } from '../src/bytes';
import { ownMark, ownMarkKey, readMarks, saltOf, seesCheck } from '../src/marks';
import {
  KIND,
  PAYLOAD_BYTES,
  SYSTEM_PROGRAM,
  SolanaNodeError,
  accountKeys,
  compressProof,
  decodePayload,
  encodePayload,
  firstSignature,
  fromBase58,
  isOnCurve,
  keyBytes,
  largeMessage,
  LOOKUP_TABLE_PROGRAM,
  legacyMessage,
  readTable,
  tableMessage,
  transactionBytes,
  messageOf,
  programAddress,
  provableTree,
  signedTransaction,
  solanaAddress,
  solanaRpc,
  solanaSource,
  swapAccounts,
  toBase58,
  tokenAccountOf,
  transactAccounts,
} from '../src/solana/index';
import type { Instruction, SolanaAddress } from '../src/solana/index';
import { stubProver } from './fake-chain';
import {
  DEPOSITOR,
  FakeSolana,
  LOCAL,
  POOL,
  PROGRAM,
  RECIPIENT,
  RELAYER,
  USDC_MINT,
  pool,
  solanaDomain,
  solanaPool,
} from './fake-solana';
import vectors from './fixtures/solana-vectors.json';

const SOL = 1_000_000_000n;
const KIND_AT = 576;
const alice = deriveShieldedKeys(new Uint8Array(64).fill(1), LOCAL);
const bob = deriveShieldedKeys(new Uint8Array(64).fill(2), LOCAL);

async function open(node: FakeSolana, keys = alice, store = new MemoryStore()) {
  const source = solanaSource(solanaRpc('http://node', { fetch: node.fetch }), pool, {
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
  const tree = provableTree(scanner, source);
  const builder = new TransactionBuilder({
    keys,
    scanner: {
      get tree() {
        return tree();
      },
      notes: (options) => scanner.notes(options),
    },
    pool: solanaPool,
    prover: stubProver,
  });
  return { source, scanner, builder };
}

const payloadOf = (tx: PreparedTransaction) => decodePayload(fromHex(tx.data));

describe('Solana addresses and transactions, against those of its own crates', () => {
  const [program, payer, second, writable, readable, mint] = [
    vectors.program,
    vectors.payer,
    vectors.second,
    vectors.writable,
    vectors.readable,
    vectors.mint,
  ].map(fromBase58) as [
    SolanaAddress,
    SolanaAddress,
    SolanaAddress,
    SolanaAddress,
    SolanaAddress,
    SolanaAddress,
  ];

  it('derives program addresses and token accounts', () => {
    const seeds = ['vault', new Uint8Array(32).fill(5), new Uint8Array(32).fill(6)];
    expect(programAddress(program, seeds)).toEqual({
      address: fromBase58(vectors.pda),
      bump: vectors.bump,
    });
    expect(toBase58(tokenAccountOf(payer, mint))).toBe(vectors.tokenAccount);
    expect(isOnCurve(payer)).toBe(true);
    expect(isOnCurve(fromBase58(vectors.pda))).toBe(false);
  });

  const instructions: Instruction[] = [
    {
      program,
      accounts: [
        { address: readable },
        { address: writable, writable: true },
        { address: second, signer: true },
        { address: payer, signer: true, writable: true },
      ],
      data: Uint8Array.of(1, 2, 3),
    },
    {
      program,
      accounts: [{ address: readable, writable: true }],
      data: new Uint8Array(300).fill(5),
    },
  ];
  const params = {
    payer,
    instructions,
    blockhash: new Uint8Array(32).fill(7),
    limits: { units: 1_400_000, priorityFee: 14_000n, loadedBytes: 8 << 20 },
  };

  it.each([
    ['legacy', legacyMessage, vectors.legacy],
    ['large', largeMessage, vectors.large],
  ] as const)('writes a %s transaction', (_name, write, expected) => {
    const theirs = fromHex(`0x${expected}`);
    const message = write(params);
    expect(message).toEqual(messageOf(theirs));
    const signatures = [firstSignature(theirs), secondSignature(theirs)];
    expect(signedTransaction(message, signatures)).toEqual(theirs);
    expect(accountKeys(theirs).slice(0, 4)).toEqual([
      payer,
      second,
      ...[writable, readable].sort(),
    ]);
    expect(accountKeys(theirs)).toContain(program);
  });

  describe('a transaction that takes addresses from a table', () => {
    const table = {
      address: fromBase58(vectors.table),
      addresses: vectors.tableAddresses.map(fromBase58),
    };
    const through: Instruction[] = [
      ...instructions,
      {
        program,
        accounts: [{ address: mint }, { address: writable, writable: true }],
        data: Uint8Array.of(6),
      },
    ];

    it('is written as Solana’s own library writes it', () => {
      const theirs = fromHex(`0x${vectors.short}`);
      const message = tableMessage({ ...params, instructions: through, table });
      expect(message).toEqual(messageOf(theirs));
      expect(transactionBytes(message)).toBe(theirs.length);
      expect(signedTransaction(message, [firstSignature(theirs), secondSignature(theirs)])).toEqual(
        theirs,
      );
      // Whoever signs and whatever is called stays in the transaction itself, also when the table has it.
      expect(accountKeys(theirs)).toEqual(expect.arrayContaining([payer, second, program]));
      expect(accountKeys(theirs)).not.toContain(writable);
    });

    it('names no table it takes nothing from', () => {
      const other = { ...table, addresses: [table.address] };
      const bare = tableMessage({ ...params, table: other });
      expect(bare.length).toBe(legacyMessage(params).length + 2);
    });

    it('has room for many accounts, though no more than the network locks at once', () => {
      const addresses = Array.from({ length: 80 }, (_, i) => numberToHex(i + 1, { size: 32 }));
      const naming = (count: number) =>
        tableMessage({
          ...params,
          instructions: [
            {
              program,
              accounts: addresses.slice(0, count).map((address) => ({ address })),
              data: new Uint8Array(),
            },
          ],
          table: { ...table, addresses },
        });
      // With the payer, the program and the one that sets the limits: 64.
      expect(transactionBytes(naming(61))).toBeLessThan(600);
      expect(() => naming(62)).toThrow(RangeError);
    });

    it('is read from the account that holds the table', () => {
      const head = new Uint8Array(56);
      head[0] = 1;
      head.fill(0xff, 4, 12);
      const data = concatBytes([head, ...table.addresses.map((a) => hexToBytes(a))]);
      const held = { lamports: 1n, owner: LOOKUP_TABLE_PROGRAM, data };
      expect(readTable(table.address, held)).toEqual(table);
      expect(readTable(table.address, null)).toBeNull();
      expect(readTable(table.address, { ...held, owner: program })).toBeNull();
      // One that is being taken down cannot be counted on.
      expect(readTable(table.address, { ...held, data: data.with(5, 0) })).toBeNull();
      expect(readTable(table.address, { ...held, data: data.with(0, 0) })).toBeNull();
      expect(readTable(table.address, { ...held, data: data.slice(0, 60) })).toBeNull();
    });
  });

  const secondSignature = (tx: Uint8Array) => (tx[0] === 0x81 ? tx.slice(-64) : tx.slice(65, 129));

  it('counts the two spellings of the zero address as one account', () => {
    const message = legacyMessage({
      ...params,
      instructions: [
        { program: SYSTEM_PROGRAM, accounts: [{ address: zeroAddress }], data: new Uint8Array() },
      ],
    });
    const keys = accountKeys(signedTransaction(message, [new Uint8Array(64)]));
    expect(keys.filter((k) => k === SYSTEM_PROGRAM)).toHaveLength(1);
  });

  it('refuses text that is no address', () => {
    expect(() => solanaAddress('0x5555555555555555555555555555555555555555')).toThrow(TypeError);
    expect(() => solanaAddress('not an address')).toThrow(TypeError);
    expect(solanaAddress(toBase58(SYSTEM_PROGRAM))).toBe(zeroAddress);
    expect(solanaAddress(RECIPIENT.toUpperCase().replace('0X', '0x'))).toBe(RECIPIENT);
  });
});

describe('payload', () => {
  it('compresses a proof the way the curve library does', () => {
    const { G1, G2 } = bls12_381;
    for (const k of [1n, 2n, 5n, 12_345n]) {
      const [a, b, c] = [
        G1.ProjectivePoint.BASE.multiply(k),
        G2.ProjectivePoint.BASE.multiply(k + 1n),
        G1.ProjectivePoint.BASE.multiply(k + 2n),
      ];
      const g1 = (p: typeof a) => [p.toAffine().x.toString(), p.toAffine().y.toString(), '1'];
      const { x, y } = b.toAffine();
      const compressed = compressProof({
        pi_a: g1(a),
        pi_b: [
          [x.c0.toString(), x.c1.toString()],
          [y.c0.toString(), y.c1.toString()],
          ['1', '0'],
        ],
        pi_c: g1(c),
        protocol: 'groth16',
        curve: 'bls12381',
      });
      expect(compressed.slice(0, 48)).toEqual(a.toRawBytes(true));
      expect(compressed.slice(48, 144)).toEqual(b.toRawBytes(true));
      expect(compressed.slice(144)).toEqual(c.toRawBytes(true));
    }
  });

  it('says in the top bit of its kind that only one account can submit it', async () => {
    const { scanner, builder } = await open(new FakeSolana());
    await scanner.sync();
    const { data } = await builder.deposit({ token: zeroAddress, amount: SOL });
    const { swap: _none, ...open_ } = decodePayload(fromHex(data));
    expect(open_.bound).toBe(false);

    const bound = encodePayload({ ...open_, bound: true });
    expect(bound).toHaveLength(fromHex(data).length);
    expect(bound[KIND_AT]).toBe(0x80 | KIND.deposit);
    expect(decodePayload(bound)).toMatchObject({ kind: KIND.deposit, bound: true });
  });

  it('knows no other bit in its kind', async () => {
    const { scanner, builder } = await open(new FakeSolana());
    await scanner.sync();
    const { data } = await builder.deposit({ token: zeroAddress, amount: SOL });
    for (const kind of [4, 0x40, 0x7f, 0x84, 0xc0, 0xff]) {
      const bytes = fromHex(data);
      bytes[KIND_AT] = kind;
      expect(() => decodePayload(bytes), String(kind)).toThrow(RangeError);
    }
  });
});

describe('a pool on Solana', () => {
  it('gives an account addresses of its own there', () => {
    const text = encodeAddress(newPaymentAddress(alice));
    expect(text.startsWith('moort1')).toBe(true);
    expect(decodeAddress(text, LOCAL).chain).toEqual(LOCAL);
  });

  it('takes a deposit, a send and a withdrawal that pays its own relayer', async () => {
    const node = new FakeSolana();
    const { scanner, builder } = await open(node);
    await scanner.sync();

    const deposit = await builder.deposit({ token: zeroAddress, amount: 10n * SOL });
    expect(payloadOf(deposit)).toMatchObject({
      kind: KIND.deposit,
      amount: 10n * SOL,
      moorFee: 15_000_000n,
      mint: zeroAddress,
      recipient: zeroAddress,
    });
    node.include(fromHex(deposit.data), DEPOSITOR);

    await scanner.sync();
    expect(scanner.balances().get(solanaPool.feeAsset) ?? 0n, 'no root covers it yet').toBe(0n);
    node.advance();
    await scanner.sync();
    expect(scanner.balances().get(solanaPool.feeAsset)).toBe(9_985_000_000n);

    const send = await builder.send({
      token: zeroAddress,
      amount: 2n * SOL,
      to: encodeAddress(newPaymentAddress(bob)),
      relay: { relayerFee: 30_000n, fromAmount: { direct: 30_000n } },
    });
    const carried = payloadOf(send);
    expect(carried).toMatchObject({ kind: KIND.withdraw, recipient: zeroAddress, relayerFee: 0n });
    expect(carried.feeFromAmount).toBe(carried.amount);
    expect(carried.amount).toBeGreaterThanOrEqual(30_000n);
    node.include(fromHex(send.data), RELAYER);
    node.advance();
    await scanner.sync();

    const theirs = await open(node, bob);
    await theirs.scanner.sync();
    expect(theirs.scanner.balances().get(solanaPool.feeAsset)).toBe(2n * SOL);

    const withdrawal = await builder.withdraw({
      token: zeroAddress,
      amount: 3n * SOL,
      recipient: toBase58(RECIPIENT),
      relay: { relayerFee: 50_000n, fromAmount: { direct: 50_000n } },
    });
    expect(payloadOf(withdrawal)).toMatchObject({
      kind: KIND.withdraw,
      recipient: RECIPIENT,
      amount: 3n * SOL - 4_500_000n,
      moorFee: 4_500_000n,
      relayerFee: 0n,
      feeFromAmount: 50_000n,
    });
    expect(withdrawal.terms).toBeUndefined();
  });

  it('marks its transactions for the accounts they belong to, in payloads of the same length', async () => {
    const node = new FakeSolana();
    const { scanner, builder } = await open(node);
    await scanner.sync();
    const deposit = await builder.deposit({ token: zeroAddress, amount: 10n * SOL });
    node.include(fromHex(deposit.data), DEPOSITOR);
    node.advance();
    await scanner.sync();
    const send = await builder.send({
      token: zeroAddress,
      amount: 2n * SOL,
      to: encodeAddress(newPaymentAddress(bob)),
    });

    for (const [tx, kinds] of [
      [deposit, ['own']],
      [send, ['payment', 'wide']],
    ] as const) {
      expect(fromHex(tx.data)).toHaveLength(PAYLOAD_BYTES);
      const { nullifiers, ciphertexts } = payloadOf(tx);
      const marks = readMarks(nullifiers[0]!, ciphertexts)!;
      const salt = saltOf(nullifiers[0]!);
      expect(kinds).toContain(marks.kind);
      expect(marks.own).toEqual(ownMark(ownMarkKey(alice.ovk), salt));
      const first = { epk: ciphertexts[0]!.slice(0, 32), salt, slot: 0, check: marks.checks[0]! };
      expect(seesCheck(bob.ivk, first)).toBe(tx === send);
    }
  });

  it('swaps through the call it was given, and leaves the relayer its part of the input', async () => {
    const node = new FakeSolana();
    const { scanner, builder } = await open(node);
    await scanner.sync();
    const deposit = await builder.deposit({ token: zeroAddress, amount: 10n * SOL });
    node.include(fromHex(deposit.data), DEPOSITOR);
    node.advance();
    await scanner.sync();

    const route = {
      program: RELAYER,
      accounts: [
        { address: pool.scratch, writable: false, signer: true },
        { address: pool.scratchIn, writable: true, signer: false },
      ],
      data: Uint8Array.of(9, 8, 7),
    };
    const swap = await builder.swap({
      tokenIn: zeroAddress,
      tokenOut: USDC_MINT,
      amount: 5n * SOL,
      minOut: 600_000_000n,
      route: { call: route },
      relay: { relayerFee: 70_000n, fromAmount: { direct: 70_000n } },
    });
    const payload = payloadOf(swap);
    expect(payload).toMatchObject({
      kind: KIND.swap,
      amount: 5n * SOL - 10_000_000n,
      moorFee: 10_000_000n,
      feeFromAmount: 70_000n,
      swap: {
        mintOut: USDC_MINT,
        minOut: 600_000_000n,
        route: { program: RELAYER, data: route.data },
      },
    });
    const accounts = swapAccounts(pool, RELAYER, payload, { mintOut: USDC_MINT, ...route });
    expect(accounts.slice(-2)).toEqual([
      { address: pool.scratch, writable: false },
      { address: pool.scratchIn, writable: true },
    ]);

    node.include(fromHex(swap.data), RELAYER, 612_000_000n);
    node.advance();
    await scanner.sync();
    expect(scanner.balances().get(tokenAssetId(LOCAL, USDC_MINT))).toBe(612_000_000n);
  });

  it('ties every relayed payment to the relayer it is made for, and nothing else', async () => {
    const node = new FakeSolana();
    const { scanner, builder } = await open(node);
    await scanner.sync();
    for (const amount of [10n * SOL, SOL, SOL]) {
      const deposit = await builder.deposit({ token: zeroAddress, amount });
      expect(payloadOf(deposit).bound, 'a deposit is paid by whoever signs it').toBe(false);
      expect(deposit.extData.relayer).toBe(0n);
      node.include(fromHex(deposit.data), DEPOSITOR);
    }
    node.advance();
    await scanner.sync();

    const relay = { relayerFee: 50_000n, fromAmount: { direct: 50_000n }, submitter: RELAYER };
    const fromNote = { relayerFee: 50_000n, submitter: RELAYER };
    const token = zeroAddress;
    const to = encodeAddress(newPaymentAddress(bob));
    const recipient = toBase58(RECIPIENT);
    const route = { program: RELAYER, accounts: [], data: Uint8Array.of(1) };
    const payments = [
      () => builder.send({ token, amount: SOL, to, relay }),
      () => builder.withdraw({ token, amount: SOL, recipient, relay }),
      () =>
        builder.swap({
          tokenIn: token,
          tokenOut: USDC_MINT,
          amount: SOL,
          minOut: 1n,
          route: { call: route },
          relay,
        }),
      () => builder.merge({ token, amount: 11n * SOL, relay }),
      () => builder.withdraw({ token, amount: SOL, recipient, relay: fromNote }),
    ];
    for (const make of payments) {
      const tx = await make();
      builder.release(tx);
      expect(payloadOf(tx).bound, tx.kind).toBe(true);
      expect(tx.extData.relayer, tx.kind).toBe(BigInt(RELAYER));
    }

    const own = await builder.withdraw({ token, amount: SOL, recipient });
    expect(payloadOf(own).bound).toBe(false);
    expect(own.extData.relayer).toBe(0n);
  });

  it('pays the one-time key of a swap to another chain, which the scan finds again', async () => {
    const node = new FakeSolana();
    const { scanner, builder } = await open(node);
    await scanner.sync();
    const deposit = await builder.deposit({ token: USDC_MINT, amount: 100_000_000n });
    node.include(fromHex(deposit.data), DEPOSITOR);
    node.advance();
    await scanner.sync();

    const crossing = newCrossing({
      contract: getAddress(pad('0xac', { size: 20 })),
      toChain: 8453,
      takeToken: pad('0xdc'),
    });
    const { key } = crossingSolanaKey(alice.spending, crossing.salt, 'departure');
    const relay = { relayerFee: 50_000n, fromAmount: { direct: 150_000n }, submitter: RELAYER };
    const amount = 20_000_000n;
    const tx = await builder.withdrawToCrossing({ token: USDC_MINT, amount, crossing, relay });
    const moorFee = moorFeeOf(amount);
    expect(payloadOf(tx)).toMatchObject({
      ...{ kind: KIND.withdraw, mint: USDC_MINT, recipient: key, bound: true },
      ...{ amount: amount - moorFee, moorFee, feeFromAmount: 150_000n },
    });
    expect(tx.crossing).toEqual(crossing);

    node.include(fromHex(tx.data), RELAYER);
    node.advance();
    await scanner.sync();
    expect(scanner.transfers().at(-1)).toMatchObject({
      ...{ kind: 'withdrawal', amount, account: key, crossing },
    });
  });

  it('refuses a fee that eats the whole amount, and an address of another chain', async () => {
    const node = new FakeSolana();
    const { scanner, builder } = await open(node);
    await scanner.sync();
    const deposit = await builder.deposit({ token: zeroAddress, amount: SOL });
    node.include(fromHex(deposit.data), DEPOSITOR);
    node.advance();
    await scanner.sync();
    const base = { token: zeroAddress, amount: 100_000n };
    await expect(
      builder.withdraw({
        ...base,
        recipient: toBase58(RECIPIENT),
        relay: { relayerFee: 99_850n, fromAmount: { direct: 99_850n } },
      }),
    ).rejects.toThrow('does not cover the relayer fee');
    await expect(
      builder.withdraw({ ...base, recipient: '0x5555555555555555555555555555555555555555' }),
    ).rejects.toThrow('an address of this chain');
  });

  it('reads back every payload it writes', async () => {
    const node = new FakeSolana();
    const { scanner, builder } = await open(node);
    await scanner.sync();
    const { data } = await builder.deposit({ token: USDC_MINT, amount: 1_000_000n });
    const { swap: _none, ...payload } = decodePayload(fromHex(data));
    expect(encodePayload(payload)).toEqual(fromHex(data));
    expect(() => decodePayload(fromHex(data).slice(0, -1))).toThrow(RangeError);
    const accounts = transactAccounts(pool, DEPOSITOR, payload);
    expect(accounts).toHaveLength(16);
    expect(accounts[14]).toEqual({ address: tokenAccountOf(DEPOSITOR, USDC_MINT), writable: true });
    expect(accounts[11], 'a deposit has no recipient').toEqual({ address: PROGRAM });
    expect(keyBytes(POOL)).toHaveLength(32);
  });
});

describe('the history a node shows', () => {
  let deposits: Promise<Uint8Array[]> | undefined;

  async function makeDeposits(): Promise<Uint8Array[]> {
    const { scanner, builder } = await open(new FakeSolana());
    await scanner.sync();
    const made: Uint8Array[] = [];
    for (const amount of [1n, 2n, 3n]) {
      const { data } = await builder.deposit({ token: zeroAddress, amount: amount * SOL });
      made.push(fromHex(data));
    }
    return made;
  }

  async function threeDeposits(node = new FakeSolana()) {
    for (const payload of await (deposits ??= makeDeposits())) node.include(payload, DEPOSITOR);
    node.advance();
    return node;
  }

  it('is refused when a transaction is missing, changed or out of order', async () => {
    const missing = await threeDeposits();
    missing.sent.splice(1, 1);
    await expect((await open(missing)).source.latestBlock()).rejects.toThrow(
      'the pool has 15 notes',
    );

    const changed = await threeDeposits();
    changed.sent[1]!.records[0]![200]! ^= 1;
    await expect((await open(changed)).source.latestBlock()).rejects.toThrow(
      'the pool has 15 notes',
    );

    const swapped = await threeDeposits();
    swapped.sent.splice(0, 2, swapped.sent[1]!, swapped.sent[0]!);
    await expect((await open(swapped)).source.latestBlock()).rejects.toThrow(
      'the pool has 15 notes',
    );
  });

  it('is only wrong, and not merely late, when a node goes on lacking a transaction', async () => {
    const node = await threeDeposits();
    node.sent.pop();
    const { source } = await open(node);
    const clock = vi.spyOn(Date, 'now');
    try {
      await expect(source.latestBlock()).rejects.toThrow(SolanaNodeError);
      clock.mockReturnValue(Date.now() + 19_000);
      await expect(source.latestBlock()).rejects.toThrow(SolanaNodeError);
      clock.mockReturnValue(Date.now() + 2_000);
      await expect(source.latestBlock()).rejects.toThrow(ScanIntegrityError);
    } finally {
      clock.mockRestore();
    }
  });

  it('is read on from where the saved scan stopped, junk after it included', async () => {
    const node = await threeDeposits();
    for (let i = 0; i < 30; i++) node.land([]);
    const store = new MemoryStore();
    const first = await open(node, alice, store);
    await first.scanner.sync();
    const balance = first.scanner.balance(solanaPool.feeAsset);
    expect(balance).toBeGreaterThan(0n);

    node.calls.length = 0;
    const again = await open(node, alice, store);
    await again.scanner.sync();
    expect(again.scanner.balance(solanaPool.feeAsset)).toBe(balance);
    expect(node.calls).not.toContain('getTransaction');

    await threeDeposits(node);
    await again.scanner.sync();
    expect(again.scanner.balance(solanaPool.feeAsset)).toBe(2n * balance);
    expect(node.calls.filter((c) => c === 'getTransaction')).toHaveLength(3);
  });

  it('comes from whoever has it ready, and from the node when that is wrong or short', async () => {
    const node = await threeDeposits();
    const ready = node.sent.map(({ signature, slot, records }) => ({
      ...{ signature, slot, time: 1_700_000_000, data: records[0]! },
    }));
    const wrong = ready.map((r, i) => (i === 1 ? { ...r, data: r.data.map((b) => b ^ 1) } : r));
    const balances: bigint[] = [];
    for (const [records, read] of [
      [ready, 0],
      [ready.slice(0, 2), 1],
      [wrong, 2],
      [[], 3],
    ] as const) {
      node.calls.length = 0;
      const source = solanaSource(solanaRpc('http://node', { fetch: node.fetch }), pool, {
        ...{ chain: LOCAL, domain: solanaDomain },
        kept: (from) => Promise.resolve(from === 0 ? records : []),
      });
      const scanner = await Scanner.open({
        ...{ keys: alice, source, store: new MemoryStore(), domain: solanaDomain },
        confirmations: 0n,
      });
      await scanner.sync();
      balances.push(scanner.balance(solanaPool.feeAsset));
      expect(node.calls.filter((c) => c === 'getTransaction')).toHaveLength(read);
    }
    expect(new Set(balances).size).toBe(1);
  });

  it('is handed on by one who has read it, and then no transaction is asked for', async () => {
    const node = await threeDeposits();
    const options = { chain: LOCAL, domain: solanaDomain };
    const read = () => solanaRpc('http://node', { fetch: node.fetch });
    const reader = solanaSource(read(), pool, { ...options, keepData: true });
    await reader.refresh();
    const records = reader.transactions().map(({ slot, signature, time, data }) => ({
      ...{ slot: Number(slot), signature, time, data: data! },
    }));
    expect(records.map((r) => r.signature)).toEqual(node.sent.map((t) => t.signature));

    node.calls.length = 0;
    const asked: number[][] = [];
    const other = solanaSource(read(), pool, {
      ...options,
      kept: (from, to) => {
        asked.push([from, to]);
        return Promise.resolve(records);
      },
    });
    const tree = await other.refresh();
    expect(asked).toEqual([[0, Number(tree.queued)]]);
    expect(node.calls).not.toContain('getTransaction');
    expect(other.transactions().map((t) => t.signature)).toEqual(records.map((r) => r.signature));
    expect(other.transactions()[0]!.data).toBeUndefined();
  });

  it('can be spent against a root made in the middle of a transaction', async () => {
    const node = new FakeSolana();
    for (const payload of await (deposits ??= makeDeposits())) node.include(payload, DEPOSITOR);
    // Two whole deposits and two notes of the third.
    node.advance(12);
    const { scanner, source, builder } = await open(node);
    await scanner.sync();
    expect(scanner.tree.size).toBe(10);
    expect(source.covered(scanner.tree.size)).toHaveLength(2);
    const { data } = await builder.withdraw({
      ...{ token: zeroAddress, amount: SOL / 2n },
      recipient: toBase58(RECIPIENT),
    });
    expect(() => node.include(fromHex(data), RELAYER)).not.toThrow();
  });

  it('comes in again whole once the node has caught up', async () => {
    const node = await threeDeposits();
    const [last] = node.sent.splice(-1);
    const { source, scanner } = await open(node);
    await expect(source.latestBlock()).rejects.toThrow(SolanaNodeError);
    node.sent.push(last!);
    await scanner.sync();
    expect(source.transactions()).toHaveLength(3);
    expect(scanner.balances().get(solanaPool.feeAsset)).toBe(5_991_000_000n);
  });

  it('leaves out what other pools of the program wrote', async () => {
    const node = await threeDeposits();
    const foreign = node.sent[0]!.records[0]!.slice();
    foreign.fill(3, 12, 44);
    node.land([foreign]);
    const { scanner, source } = await open(node);
    await scanner.sync();
    expect(source.transactions()).toHaveLength(3);
  });

  it('is scanned in a few steps on a chain as old as the real one', async () => {
    const node = new FakeSolana();
    node.slot = 538_000_000;
    await threeDeposits(node);
    const store = new MemoryStore();
    const saves = vi.spyOn(store, 'apply');
    const source = solanaSource(solanaRpc('http://node', { fetch: node.fetch }), pool, {
      chain: LOCAL,
      domain: solanaDomain,
    });
    const scanner = await Scanner.open({
      keys: alice,
      source,
      store,
      domain: solanaDomain,
      confirmations: 0n,
    });
    await scanner.sync();
    expect(saves.mock.calls.length).toBeLessThan(5);
    expect(scanner.next).toBeGreaterThan(538_000_000n);
  }, 5_000);

  it('asks a node for new transactions only when the pool has some', async () => {
    const node = await threeDeposits();
    const { scanner } = await open(node);
    await scanner.sync();
    node.calls.length = 0;
    await scanner.sync();
    expect(node.calls).not.toContain('getSignaturesForAddress');
    expect(node.calls).not.toContain('getTransaction');
  });
});
