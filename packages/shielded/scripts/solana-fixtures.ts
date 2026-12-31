/**
 * Writes the transactions the Solana program is tested with: real notes, real proofs, one after another in one pool.
 *
 *   npx tsx scripts/solana-fixtures.ts <folder of joinsplit.wasm and joinsplit.zkey> <output folder>
 */
import { fork } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha2';
import { domainValue } from '@moor/circuits';
import type { ExtData } from '@moor/circuits';
import { toBytes, zeroAddress } from 'viem';

import { fromHex, toHex } from '../src/bytes';
import {
  MemoryStore,
  Scanner,
  TransactionBuilder,
  deriveShieldedKeys,
  dialectOf,
  encodeAddress,
  newPaymentAddress,
  tokenAssetId,
} from '../src/index';
import type { Groth16Proof, PreparedTransaction, Prover } from '../src/index';
import {
  PoolAccounts,
  TOKEN_PROGRAM,
  WRAPPED_SOL,
  compressProof,
  decodePayload,
  decodeRoute,
  encodePayload,
  encodeRoute,
  keyBytes,
  poolAddress,
  programAddress,
  solanaRpc,
  solanaSource,
  swapAccounts,
  toBase58,
  tokenAccountOf,
  transactAccounts,
} from '../src/solana/index';
import type { AccountMeta, Payload, SolanaAddress, SwapRoute } from '../src/solana/index';
import { stubProver } from '../test/fake-chain';
import { FakeSolana, LOCAL } from '../test/fake-solana';

const PROVERS = 4;
const SOL = 1_000_000_000n;
const USDC = 1_000_000n;

const seedOf = (name: string) => sha256(toBytes(name));
const keyOf = (name: string): SolanaAddress => toHex(ed25519.getPublicKey(seedOf(name)));

const [program, creator, tree, feeRecipient, depositor, relayer, recipient, usdc, exchange] = [
  'moor local program',
  'moor local creator',
  'moor local tree',
  'moor local fees',
  'moor local depositor',
  'moor local relayer',
  'moor local recipient',
  'moor local usdc',
  'moor local exchange',
].map(keyOf) as [
  SolanaAddress,
  SolanaAddress,
  SolanaAddress,
  SolanaAddress,
  SolanaAddress,
  SolanaAddress,
  SolanaAddress,
  SolanaAddress,
  SolanaAddress,
];

const ref = { program, pool: poolAddress(program, creator), tree, feeRecipient };
const pool = new PoolAccounts(ref);
const domain = domainValue(LOCAL.chainFamily, LOCAL.chainId, keyBytes(ref.pool));
const dialect = dialectOf(LOCAL);
const node = new FakeSolana(pool, domain);
const desk = programAddress(exchange, ['exchange']).address;

/** What a proof is made from. The proofs themselves come last, several at a time. */
interface Job {
  name: string;
  input: Record<string, unknown>;
  payload: Payload;
  entry: Record<string, unknown>;
}
const jobs: Job[] = [];
let captured: Record<string, unknown> | undefined;
const recorder: Prover = {
  prove(input) {
    captured = input;
    return stubProver.prove(input);
  },
};

async function account(seed: number) {
  const keys = deriveShieldedKeys(new Uint8Array(64).fill(seed), LOCAL);
  const source = solanaSource(solanaRpc('http://node', { fetch: node.fetch }), pool, {
    chain: LOCAL,
    domain,
  });
  const scanner = await Scanner.open({
    keys,
    source,
    store: new MemoryStore(),
    domain,
    confirmations: 0n,
  });
  const builder = new TransactionBuilder({
    keys,
    scanner,
    prover: recorder,
    pool: {
      address: ref.pool,
      chain: LOCAL,
      domain,
      feeAsset: tokenAssetId(LOCAL, zeroAddress),
      wrappedNative: zeroAddress,
    },
    // Long enough that the files stay good.
    validFor: 20n * 365n * 86_400n,
  });
  return { keys, scanner, builder };
}

const wire = (a: AccountMeta) => ({
  address: toBase58(a.address),
  signer: a.signer ?? false,
  writable: a.writable ?? false,
});

/** The payload with everything in it, a swap's route accounts included, which the bytes alone do not name. */
function payloadOf(tx: PreparedTransaction): Payload {
  const { swap, ...rest } = decodePayload(fromHex(tx.data));
  if (!swap) return rest;
  return { ...rest, swap: { ...swap, route: decodeRoute(tx.swap!.data.path) } };
}

function accountsOf(payload: Payload, submitter: SolanaAddress): AccountMeta[] {
  const { swap } = payload;
  return swap
    ? swapAccounts(pool, submitter, payload, { mintOut: swap.mintOut, ...swap.route })
    : transactAccounts(pool, submitter, payload);
}

interface Extra {
  submitter: 'depositor' | 'relayer';
  amountOut?: bigint;
}

function record(name: string, tx: PreparedTransaction, { submitter, amountOut = 0n }: Extra) {
  const input = captured!;
  const payload = payloadOf(tx);
  const key = submitter === 'relayer' ? relayer : depositor;
  node.include(encodePayload(payload), key, amountOut);
  node.advance();
  jobs.push({
    name,
    input,
    payload,
    entry: {
      submitter,
      accounts: accountsOf(payload, key).map(wire),
      instruction: payload.swap ? 'swap' : 'transact',
      event: toHex(node.sent.at(-1)!.records[0]!),
      rootAfter: toHex(word(node.tree.root)),
      notesAfter: node.tree.size,
      ...(amountOut > 0n && { amountOut: amountOut.toString() }),
    },
  });
  return { input, tx, submitter: key };
}

const word = (v: bigint) => keyBytes(dialect.fromInt(v));

/**
 * The same notes with other terms, and a proof that is valid for them: only the program's own rules can refuse it.
 * `before` names the transaction it takes the place of.
 */
function refuse(
  name: string,
  before: string,
  { input, tx, submitter }: ReturnType<typeof record>,
  why: string,
  change: (
    ext: ExtData,
    swap: { route: SwapRoute; minOut: bigint } | undefined,
  ) => Partial<ExtData> | void,
  accounts?: (list: AccountMeta[]) => AccountMeta[],
) {
  const payload = payloadOf(tx);
  const route = payload.swap?.route;
  const changed = route && { route: { ...route }, minOut: payload.swap!.minOut };
  const ext = { ...tx.extData, ...change(tx.extData, changed) };
  if (changed) {
    ext.swapDataHash = dialect.swapDataHash({
      ...tx.swap!.data,
      path: encodeRoute(changed.route),
    });
    payload.swap = { ...payload.swap!, route: changed.route };
  }
  Object.assign(payload, {
    recipient: dialect.fromInt(ext.recipient),
    amount: ext.extAmount < 0n ? -ext.extAmount : ext.extAmount,
    refund: ext.refund,
    relayerFee: ext.relayerFee,
    moorFee: ext.moorFee,
    deadline: ext.deadline,
    feeFromAmount: ext.feeFromAmount ?? 0n,
  });
  const list = accountsOf(payload, submitter);
  jobs.push({
    name,
    input: { ...input, extDataHash: dialect.extDataHash(ext) },
    payload,
    entry: {
      refused: why,
      insteadOf: before,
      submitter: submitter === relayer ? 'relayer' : 'depositor',
      accounts: (accounts?.(list) ?? list).map(wire),
      instruction: payload.swap ? 'swap' : 'transact',
    },
  });
}

/** A call to the play exchange: takes `amountIn` from the scratch account and pays `amountOut` into the other. */
function routeOf(
  tokenIn: SolanaAddress,
  tokenOut: SolanaAddress,
  amountIn: bigint,
  amountOut: bigint,
): SwapRoute {
  const [mintIn, mintOut] = [tokenIn, tokenOut].map((m) =>
    m === zeroAddress ? WRAPPED_SOL : m,
  ) as [SolanaAddress, SolanaAddress];
  const le = (v: bigint) =>
    Uint8Array.from({ length: 8 }, (_, i) => Number((v >> BigInt(8 * i)) & 0xffn));
  const plain = (address: SolanaAddress, writable = false) => ({
    address,
    writable,
    signer: false,
  });
  return {
    program: exchange,
    accounts: [
      { address: pool.scratch, writable: false, signer: true },
      plain(pool.scratchIn, true),
      plain(pool.scratchOut, true),
      plain(tokenAccountOf(desk, mintIn), true),
      plain(tokenAccountOf(desk, mintOut), true),
      plain(desk),
      plain(TOKEN_PROGRAM),
    ],
    data: Uint8Array.of(1, ...le(amountIn), ...le(amountOut)),
  };
}

async function build() {
  const alice = await account(1);
  const bob = await account(2);
  const to = () => encodeAddress(newPaymentAddress(bob.keys));
  const { builder, scanner } = alice;
  const next = () => scanner.sync();
  await next();
  // What a relayer sends names it, as the app has it, but for 08 and 11: those anybody may submit.
  const submitter = relayer;
  const direct = (fee: bigint) => ({ relayerFee: fee, fromAmount: { direct: fee }, submitter });

  const deposit = record(
    '01-deposit-sol',
    await builder.deposit({ token: zeroAddress, amount: 100n * SOL }),
    {
      submitter: 'depositor',
    },
  );
  refuse(
    'x-deposit-fee-too-low',
    '01-deposit-sol',
    deposit,
    'the fee is not 0.15% of the amount',
    (e) => ({
      extAmount: e.extAmount - 1n,
      moorFee: e.moorFee - 1n,
    }),
  );
  refuse('x-deposit-expired', '01-deposit-sol', deposit, 'the deadline is in 1970', () => ({
    deadline: 1n,
  }));
  refuse(
    'x-deposit-with-recipient',
    '01-deposit-sol',
    deposit,
    'a deposit names a recipient',
    () => ({
      recipient: dialect.toInt(recipient),
    }),
  );
  refuse(
    'x-deposit-fee-from-amount',
    '01-deposit-sol',
    deposit,
    'a deposit pays a relayer out of the amount',
    () => ({
      feeFromAmount: 5n,
    }),
  );

  // A second note of SOL: the fee lane never takes the one that is being spent.
  await next();
  record('02-deposit-sol-small', await builder.deposit({ token: zeroAddress, amount: 5n * SOL }), {
    submitter: 'depositor',
  });

  await next();
  const sent = record(
    '03-send-sol-own-fee',
    await builder.send({ token: zeroAddress, amount: 10n * SOL, to: to(), relay: direct(40_000n) }),
    { submitter: 'relayer' },
  );
  refuse(
    'x-send-own-fee-with-recipient',
    '03-send-sol-own-fee',
    sent,
    'the fee is all of it, and a recipient is named',
    () => ({
      recipient: dialect.toInt(recipient),
    }),
  );

  await next();
  const withdrawal = record(
    '04-withdraw-sol-fee-lane',
    await builder.withdraw({
      token: zeroAddress,
      amount: 20n * SOL,
      recipient,
      relay: { relayerFee: 40_000n, submitter },
    }),
    { submitter: 'relayer' },
  );
  refuse(
    'x-withdraw-fee-too-low',
    '04-withdraw-sol-fee-lane',
    withdrawal,
    'the fee is not 0.15% of the amount',
    (e) => ({
      extAmount: e.extAmount - 1n,
      moorFee: e.moorFee - 1n,
    }),
  );
  refuse(
    'x-withdraw-no-recipient',
    '04-withdraw-sol-fee-lane',
    withdrawal,
    'nobody is named to receive it',
    () => ({
      recipient: 0n,
    }),
  );

  await next();
  record('05-deposit-usdc', await builder.deposit({ token: usdc, amount: 1_000n * USDC }), {
    submitter: 'depositor',
  });

  await next();
  const fromAmount = record(
    '06-withdraw-usdc-fee-from-amount',
    await builder.withdraw({ token: usdc, amount: 100n * USDC, recipient, relay: direct(5_000n) }),
    { submitter: 'relayer' },
  );
  refuse(
    'x-withdraw-fee-above-amount',
    '06-withdraw-usdc-fee-from-amount',
    fromAmount,
    'the relayer would get more than the amount',
    (e) => ({
      feeFromAmount: 1n - e.extAmount,
    }),
  );
  refuse(
    'x-withdraw-to-another-account',
    '06-withdraw-usdc-fee-from-amount',
    fromAmount,
    "the token account is not the recipient's",
    () => undefined,
    (list) => list.map((a, i) => (i === 14 ? { ...a, address: tokenAccountOf(relayer, usdc) } : a)),
  );

  await next();
  const tokenSend = record(
    '07-send-usdc-fee-lane',
    await builder.send({
      token: usdc,
      amount: 50n * USDC,
      to: to(),
      relay: { relayerFee: 40_000n, submitter },
    }),
    { submitter: 'relayer' },
  );
  refuse(
    'x-send-with-recipient',
    '07-send-usdc-fee-lane',
    tokenSend,
    'a send names a recipient',
    () => ({
      recipient: dialect.toInt(recipient),
    }),
  );

  await next();
  const tooDear = await builder.withdraw({
    token: usdc,
    amount: 60n * USDC,
    recipient,
    relay: { relayerFee: 100_000_001n },
    ahead: {},
  });
  const dearInput = captured!;
  record(
    '08-withdraw-usdc-refund',
    await builder.withdraw({
      token: usdc,
      amount: 60n * USDC,
      recipient,
      relay: { relayerFee: 40_000n, refund: 1_000_000n },
    }),
    { submitter: 'relayer' },
  );
  refuse(
    'x-withdraw-relayer-fee-above-cap',
    '08-withdraw-usdc-refund',
    { input: dearInput, tx: tooDear, submitter: relayer },
    'the relayer fee is one lamport above the cap',
    () => undefined,
  );

  await next();
  const sold = 5n * SOL - 10_000_000n;
  const swap = record(
    '09-swap-sol-usdc',
    await builder.swap({
      tokenIn: zeroAddress,
      tokenOut: usdc,
      amount: 5n * SOL,
      minOut: 600n * USDC,
      route: { call: routeOf(zeroAddress, usdc, sold - 60_000n, 612n * USDC) },
      relay: direct(60_000n),
    }),
    { submitter: 'relayer', amountOut: 612n * USDC },
  );
  const otherRoute = (name: string, why: string, change: (route: SwapRoute) => SwapRoute) =>
    refuse(name, '09-swap-sol-usdc', swap, why, (_ext, s) => {
      s!.route = change(s!.route);
    });
  const paying = (amountIn: bigint, amountOut: bigint) =>
    routeOf(zeroAddress, usdc, amountIn, amountOut);
  otherRoute('x-swap-too-little', 'the exchange pays one unit less than the smallest output', () =>
    paying(sold - 60_000n, 600n * USDC - 1n),
  );
  otherRoute('x-swap-leaves-input', 'the exchange leaves one lamport of the input behind', () =>
    paying(sold - 60_001n, 612n * USDC),
  );
  otherRoute('x-swap-calls-the-pool', "the route is the pool's own program", (r) => ({
    ...r,
    program,
  }));
  otherRoute('x-swap-relayer-signs', "the route is given the relayer's signature", (r) => ({
    ...r,
    accounts: [...r.accounts, { address: relayer, writable: true, signer: true }],
  }));

  await next();
  const soldUsdc = 200n * USDC - 400_000n;
  record(
    '10-swap-usdc-sol',
    await builder.swap({
      tokenIn: usdc,
      tokenOut: zeroAddress,
      amount: 200n * USDC,
      minOut: 1n * SOL,
      route: { call: routeOf(usdc, zeroAddress, soldUsdc - 8_000n, 1_600_000_000n) },
      relay: direct(8_000n),
    }),
    { submitter: 'relayer', amountOut: 1_600_000_000n },
  );

  await next();
  record(
    '11-swap-exact',
    await builder.swap({
      tokenIn: zeroAddress,
      tokenOut: usdc,
      amount: 1n * SOL,
      minOut: 120n * USDC,
      route: { call: routeOf(zeroAddress, usdc, 998_000_000n, 120n * USDC) },
      relay: { relayerFee: 40_000n },
    }),
    { submitter: 'relayer', amountOut: 120n * USDC },
  );

  await next();
  record(
    '12-withdraw-usdc-self-sent',
    await builder.withdraw({ token: usdc, amount: 500n * USDC, recipient }),
    {
      submitter: 'depositor',
    },
  );
  await next();
  await bob.scanner.sync();
  return {
    alice: Object.fromEntries(
      [...scanner.balances()].map(([a, v]) => [toHex(word(a)), v.toString()]),
    ),
    bob: Object.fromEntries(
      [...bob.scanner.balances()].map(([a, v]) => [toHex(word(a)), v.toString()]),
    ),
  };
}

const stringify = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(stringify) : String(value);

/** Each prover is a process of its own, since one proof fills one processor. */
async function prove(artifacts: string, all: Job[]): Promise<Groth16Proof[]> {
  const proofs = new Array<Groth16Proof>(all.length);
  let next = 0;
  const worker = async () => {
    const child = fork(fileURLToPath(import.meta.url), ['--prove', artifacts], {
      execArgv: process.execArgv,
    });
    while (next < all.length) {
      const i = next++;
      const input = Object.fromEntries(
        Object.entries(all[i]!.input).map(([k, v]) => [k, stringify(v)]),
      );
      proofs[i] = await new Promise((done, failed) => {
        child.once('message', (m: Groth16Proof | { error: string }) =>
          'error' in m ? failed(new Error(`${all[i]!.name}: ${m.error}`)) : done(m),
        );
        child.send(input);
      });
      console.warn(`proved ${all[i]!.name}`);
    }
    child.kill();
  };
  await Promise.all(Array.from({ length: PROVERS }, worker));
  return proofs;
}

async function proverProcess(artifacts: string) {
  const { groth16 } = await import('snarkjs');
  process.on('message', (input) => {
    groth16
      .fullProve(
        input as never,
        join(artifacts, 'joinsplit.wasm'),
        join(artifacts, 'joinsplit.zkey'),
        undefined,
        undefined,
        { singleThread: true },
      )
      .then(
        ({ proof }) => process.send!(proof),
        (e: Error) => process.send!({ error: e.message }),
      );
  });
}

async function main() {
  if (process.argv[2] === '--prove') return proverProcess(process.argv[3]!);
  const [artifacts, out] = process.argv.slice(2).map((p) => resolve(p));
  if (!artifacts || !out) throw new Error('usage: solana-fixtures.ts <artifacts> <output folder>');
  readFileSync(join(artifacts, 'joinsplit.zkey'), { flag: 'r' });
  const balances = await build();
  const proofs = await prove(artifacts, jobs);
  mkdirSync(out, { recursive: true });
  jobs.forEach(({ name, payload, entry }, i) => {
    const bytes = encodePayload({ ...payload, proof: compressProof(proofs[i]!) });
    const file = { name, ...entry, payload: toHex(bytes), sha256: toHex(sha256(bytes)) };
    writeFileSync(join(out, `${name}.json`), `${JSON.stringify(file, undefined, 2)}\n`);
  });
  const setup = {
    chainId: Number(LOCAL.chainId),
    maxRelayerFee: 100_000_000,
    maxRefund: 100_000_000,
    seeds: 'ed25519 seed = SHA-256 of "moor local <name>"',
    program: toBase58(program),
    creator: toBase58(creator),
    pool: toBase58(ref.pool),
    tree: toBase58(tree),
    fees: toBase58(feeRecipient),
    depositor: toBase58(depositor),
    relayer: toBase58(relayer),
    recipient: toBase58(recipient),
    usdc: toBase58(usdc),
    exchange: toBase58(exchange),
    exchangeAuthority: toBase58(desk),
    domain: toHex(word(domain)),
    solAsset: toHex(word(tokenAssetId(LOCAL, zeroAddress))),
    usdcAsset: toHex(word(tokenAssetId(LOCAL, usdc))),
    solVault: toBase58(pool.vault(zeroAddress).vault),
    usdcVault: toBase58(pool.vault(usdc).vault),
    usdcVaultTokenAccount: toBase58(pool.vault(usdc).token),
    eventAuthority: toBase58(pool.events),
    scratchAuthority: toBase58(pool.scratch),
    transactions: jobs.filter((j) => !j.name.startsWith('x-')).map((j) => j.name),
    refused: jobs.filter((j) => j.name.startsWith('x-')).map((j) => j.name),
    balancesAfter: balances,
  };
  writeFileSync(join(out, 'setup.json'), `${JSON.stringify(setup, undefined, 2)}\n`);
  console.warn(`${jobs.length} transactions in ${pathToFileURL(out).href}`);
  process.exit(0);
}

await main();
