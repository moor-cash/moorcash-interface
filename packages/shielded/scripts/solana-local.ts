/**
 * Opens a Moor Pool on a Solana chain on this computer, with play money: a USDC of its own, a wallet that has some, and an
 * exchange that trades it at a fixed price. Every key is the hash of a name, so nothing here is worth anything elsewhere.
 * Running it again on the same chain changes nothing.
 *
 *   npx tsx scripts/solana-local.ts <node url> <tree account bytes> [folder for the relayer's key] [mint,mint,…]
 *
 * With mints, all in base58 and USDC first, the chain has been started with copies of them that let this script make more.
 * They stand in for the play USDC and its exchange, so swaps go through copies of real pools.
 *
 * Prints the addresses as JSON.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha2';
import { toBytes } from 'viem';

import { concatBytes, toHex } from '../src/bytes';
import {
  MINT_BYTES,
  PoolAccounts,
  TOKEN_PROGRAM,
  WRAPPED_SOL,
  accountKeys,
  createAccount,
  createTokenAccount,
  fromBase58,
  initialize,
  keyBytes,
  legacyMessage,
  openVault,
  poolAddress,
  programAddress,
  readMint,
  sendAndConfirm,
  signedTransaction,
  solanaRpc,
  toBase58,
  tokenAccountOf,
  transferSol,
} from '../src/solana/index';
import type { Instruction, SolanaAddress } from '../src/solana/index';
import { LISTED_TOKENS } from '../src/solana/listed';
import { makeTable, tableAddresses } from './solana-table';

const SOL = 1_000_000_000n;
const USDC = 1_000_000n;
/** Moor's number for a chain on this computer, unless it stands in for another one. */
const CHAIN_ID = BigInt(process.env.MOOR_SOLANA_CHAIN_ID ?? 104);
const LIMIT = SOL / 10n;

const [url = 'http://127.0.0.1:8899', treeBytes, keyFolder, copied] = process.argv.slice(2);
if (!Number(treeBytes)) throw new Error('how many bytes does the tree account have?');

const rpc = solanaRpc(url);
const seeds = new Map<SolanaAddress, Uint8Array>();
function keyOf(name: string): SolanaAddress {
  const seed = sha256(toBytes(`moor local ${name}`));
  const address = toHex(ed25519.getPublicKey(seed));
  seeds.set(address, seed);
  return address;
}

const program = keyOf('program');
const creator = keyOf('creator');
const tree = keyOf('tree');
const feeRecipient = keyOf('fees');
const depositor = keyOf('depositor');
/** The test wallet with only a Solana account. */
const saver = keyOf('saver');
const relayer = keyOf('relayer');
const copies = copied ? copied.split(',').map(fromBase58) : [];
const usdc = copies[0] ?? keyOf('usdc');
const exchange = keyOf('exchange');
const desk = programAddress(exchange, ['exchange']).address;
const pool = poolAddress(program, creator);
const accounts = new PoolAccounts({ program, pool, tree, feeRecipient });

/** Signed by everyone the instructions ask for, the creator paying. */
async function run(...instructions: Instruction[]): Promise<void> {
  const { blockhash, lastValidBlockHeight } = await rpc.blockhash();
  const message = legacyMessage({
    payer: creator,
    instructions,
    blockhash,
    limits: { units: 1_400_000 },
  });
  const unsigned = Array.from({ length: message[0]! }, () => new Uint8Array(64));
  const signers = accountKeys(signedTransaction(message, unsigned)).slice(0, message[0]);
  const signatures = signers.map((key) => ed25519.sign(message, seeds.get(key)!));
  await sendAndConfirm(rpc, signedTransaction(message, signatures), lastValidBlockHeight);
}

const u64 = (value: bigint) => {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, value, true);
  return bytes;
};
const token = (
  accounts: Instruction['accounts'],
  data: readonly Uint8Array[],
  program = TOKEN_PROGRAM,
): Instruction => ({
  program,
  accounts,
  data: concatBytes(...data),
});
/** No freeze authority; the creator can make more. */
const initializeMint = token(
  [{ address: usdc, writable: true }],
  [Uint8Array.of(20, 6), keyBytes(creator), Uint8Array.of(0)],
);
const mintTo = (owner: SolanaAddress, amount: bigint, mint = usdc, program = TOKEN_PROGRAM) =>
  token(
    [
      { address: mint, writable: true },
      { address: tokenAccountOf(owner, mint, program), writable: true },
      { address: creator, signer: true },
    ],
    [Uint8Array.of(7), u64(amount)],
    program,
  );
const syncNative = (account: SolanaAddress) =>
  token([{ address: account, writable: true }], [Uint8Array.of(17)]);

const missing = async (address: SolanaAddress) => (await rpc.account(address)) === null;

async function fund(owner: SolanaAddress, amount: bigint) {
  if ((await rpc.balance(owner)) >= amount / 2n) return;
  await rpc.call('requestAirdrop', [toBase58(owner), Number(amount)]);
}

await fund(creator, 10_000_000n * SOL);
await fund(depositor, 1_000n * SOL);
await fund(saver, 1_000n * SOL);
await fund(relayer, 100n * SOL);
// An account below the rent of an empty one cannot take a fee.
await fund(feeRecipient, SOL);

if (await missing(usdc)) {
  const stock = tokenAccountOf(desk, WRAPPED_SOL);
  await run(
    createAccount(creator, usdc, await rpc.rent(MINT_BYTES), MINT_BYTES, TOKEN_PROGRAM),
    initializeMint,
    createTokenAccount(creator, depositor, usdc),
    mintTo(depositor, 10_000_000n * USDC),
    createTokenAccount(creator, saver, usdc),
    mintTo(saver, 10_000_000n * USDC),
  );
  await run(
    createTokenAccount(creator, desk, usdc),
    mintTo(desk, 10_000_000n * USDC),
    createTokenAccount(creator, desk, WRAPPED_SOL),
    transferSol(creator, stock, 50_000n * SOL),
    syncNative(stock),
  );
}

if (await missing(tree)) {
  const bytes = Number(treeBytes);
  await run(createAccount(creator, tree, await rpc.rent(bytes), bytes, program));
}
if (await missing(pool)) {
  await run(
    initialize({ program, tree, feeRecipient }, creator, {
      chainId: CHAIN_ID,
      maxRelayerFee: LIMIT,
      maxRefund: LIMIT,
    }),
  );
}
for (const mint of copies) {
  const { owner: program, data } = (await rpc.account(mint))!;
  const amount = 10_000_000n * 10n ** BigInt(readMint(data).decimals);
  for (const owner of [depositor, saver])
    if (await missing(tokenAccountOf(owner, mint, program)))
      await run(
        createTokenAccount(creator, owner, mint, program),
        mintTo(owner, amount, mint, program),
      );
}
// A copied token gets its vault as it does on the real chain: with the first deposit or swap that brings it.
if (await missing(accounts.vault(usdc).vault)) await run(openVault(accounts, creator, usdc));

// With the real pools: what a wallet's own swap points at instead of naming it.
const listed = LISTED_TOKENS.filter(({ mint }) => copies.includes(mint));
const table =
  listed.length > 0 &&
  (await makeTable({
    rpc,
    authority: creator,
    addresses: await tableAddresses(rpc, accounts, listed),
    run,
  }));

if (keyFolder) {
  const secret = [...seeds.get(relayer)!, ...keyBytes(relayer)];
  writeFileSync(join(keyFolder, 'relayer-key.json'), JSON.stringify(secret));
}

const named = {
  program,
  pool,
  tree,
  usdc,
  ...(copies.length === 0 && { exchange }),
  ...(table && { table }),
  depositor,
  relayer,
  recipient: keyOf('recipient'),
};
const written = Object.entries(named).map(([name, hex]) => [name, { hex, base58: toBase58(hex) }]);
process.stdout.write(`${JSON.stringify(Object.fromEntries(written), null, 2)}\n`);
