import {
  IncrementalMerkleTree,
  domainValue,
  noteCommitmentFromOwner,
  publicSignalsOf,
  solanaExtDataHash,
  solanaSwapDataHash,
} from '@moor/circuits';
import { ciphertextHash, solanaChain, tokenAssetId, type Prover } from '@moor/shielded';
import {
  KIND,
  PoolAccounts,
  RECENT_ROOTS,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  LOOKUP_TABLE_PROGRAM,
  accountKeys,
  decodePayload,
  encodeRoute,
  firstSignature,
  fromBase58,
  historyAfter,
  keyBytes,
  legacyMessage,
  messageOf,
  poolAddress,
  signatureText,
  signedTransaction,
  toBase58,
  type DecodedPayload,
  type SolanaAddress,
} from '@moor/shielded/solana';
import { envelopeAccount } from '@moor/shielded/solana/fake-node';
import { LISTED_TOKENS } from '@moor/shielded/solana-tokens';
import {
  bytesToHex,
  concatBytes,
  hexToBytes,
  numberToBytes,
  sha256,
  zeroAddress,
  type Hex,
} from 'viem';

import type { SolanaChain } from '../src/lib/solanaChain';

/**
 * A Solana with one pool on it and a relayer beside it, for the app's engine to run against whole. It keeps the
 * program's rules about notes, envelopes, signatures and rent, checks no proof, and hashes a payment's notes at once.
 * Every answer can be changed on its way to the app, and every call is written down.
 */

const key = (byte: number): SolanaAddress => bytesToHex(new Uint8Array(32).fill(byte));
/** Real addresses are spread evenly; these two are the public ones of USDC and of a well-known wallet program. */
export const USDC = fromBase58('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
export const EXCHANGE = fromBase58('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4');
const PROGRAM = key(0x11);
export const RELAYER = key(0x13);
export const NODE = 'http://node.test';
export const SPARE = 'http://spare.test';
export const RELAY = 'http://relayer.test';

export const CHAIN: SolanaChain = {
  rpcs: [NODE, SPARE],
  chainId: 104,
  program: PROGRAM,
  pool: poolAddress(PROGRAM, key(0x12)),
  relayerUrl: RELAY,
  tokens: [{ ...LISTED_TOKENS[0]!, pools: [] }],
  table: null,
  exchange: { program: EXCHANGE, usdcPerSol: 60 },
  archive: null,
  crossings: null,
  proving: { wasm: '', zkey: '' },
};

export const accounts = new PoolAccounts({
  program: PROGRAM,
  pool: CHAIN.pool,
  tree: fromBase58('A5wEEs5abyGcnpiwL43y1VVKG8GsoitgNjSrKeAxMP2s'),
  feeRecipient: key(0x18),
});
const { ref } = accounts;
const chainRef = solanaChain(CHAIN.chainId);
const domain = domainValue(2, BigInt(CHAIN.chainId), keyBytes(CHAIN.pool));

const word = (value: bigint) => numberToBytes(value, { size: 32 });
const u64 = (value: bigint | number) => numberToBytes(BigInt(value), { size: 8 }).reverse();

/** What every proof made here binds, which is all the program would learn from checking one. */
const proved = new Set<bigint>();

/** Proves nothing, but hands back what the proof would make public, so the builder's own checks run. */
export const prover: Prover = {
  prove: (input) => {
    proved.add(BigInt(input.extDataHash as bigint));
    return Promise.resolve({
      proof: {
        pi_a: ['1', '2'],
        pi_b: [
          ['3', '4'],
          ['5', '6'],
        ],
        pi_c: ['7', '8'],
        protocol: 'groth16',
        curve: 'bls12381',
      },
      publicSignals: publicSignalsOf(input),
    });
  },
};

export type Call = {
  program: SolanaAddress;
  accounts: { address: SolanaAddress; signer: boolean; writable: boolean }[];
  data: Uint8Array;
};

/** The calls a transaction in the format of every wallet makes, with what it lets each do. */
export function callsOf(
  transaction: Uint8Array,
  tables: ReadonlyMap<SolanaAddress, readonly SolanaAddress[]> = new Map(),
): Call[] {
  const signed = messageOf(transaction);
  const throughTable = signed[0] === 0x80;
  const message = throughTable ? signed.slice(1) : signed;
  const own = accountKeys(transaction);
  const keys = [...own];
  let looked = 0;
  const [signers, readonlySigners, readonlyOthers] = message as unknown as [number, number, number];
  let at = 3;
  const length = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = message[at++]!;
      value |= (byte & 0x7f) << shift;
      if (byte < 0x80) return value;
    }
  };
  length();
  at += own.length * 32 + 32;
  const meta = (i: number) => ({
    address: keys[i]!,
    signer: i < signers,
    writable:
      i < signers
        ? i < signers - readonlySigners
        : i < own.length
          ? i < own.length - readonlyOthers
          : i < own.length + looked,
  });
  const calls = Array.from({ length: length() }, () => {
    const program = own[message[at++]!]!;
    const named = Array.from({ length: length() }, () => message[at++]!);
    const size = length();
    const data = message.slice(at, at + size);
    at += size;
    return { program, named, data };
  });
  for (let left = throughTable ? length() : 0; left > 0; left--) {
    const table = tables.get(bytesToHex(message.slice(at, at + 32)));
    at += 32;
    const take = () => Array.from({ length: length() }, () => table?.[message[at++]!] as Hex);
    const writable = take();
    looked = writable.length;
    keys.push(...writable, ...take());
  }
  if (keys.some((k) => !k)) throw new Error('InvalidAddressLookupTableIndex');
  return calls.map(({ program, named, data }) => ({ program, accounts: named.map(meta), data }));
}

/** What an instruction of the pool's program does, by its first byte (solana/SPEC.md). */
const TAG = {
  transactEnvelope: 3,
  swapEnvelope: 5,
  advance: 6,
  writeEnvelope: 7,
  closeEnvelope: 8,
};

/** The program turned a transaction away, with the number of the reason. */
export class ProgramError extends Error {
  constructor(readonly code: number) {
    super(`custom program error: ${code}`);
  }
}

export type Payout = {
  to: SolanaAddress;
  mint: SolanaAddress;
  /** What the recipient got, and what the relayer took out of it. */
  amount: bigint;
  fee: bigint;
};

type Landed = {
  signature: string;
  slot: number;
  transaction: Uint8Array;
  records: Uint8Array[];
};
type Slice = { offset: number; length: number };
type Params = [string, Record<string, unknown> & { dataSlice?: Slice }];

const base64 = (bytes: Uint8Array) => {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
};

/** A wrong or late answer in place of the true one: throw for a broken connection. */
type Change = (method: string, params: Params, honest: () => unknown, url: string) => unknown;

const RENT = { empty: 890_880n, perByte: 6_960n };

const TOKENS = [USDC, ...LISTED_TOKENS.map((t) => t.mint)];

/** A coin of the older token program, as its mint says. */
export function mintOf(mint: SolanaAddress, decimals: number) {
  const data = new Uint8Array(82);
  data.set([decimals, 1], 44);
  return { get: (a: SolanaAddress) => (a === mint ? { owner: TOKEN_PROGRAM, data } : null) };
}

export class FakeSolanaChain {
  slot = 1_000;
  height = 500;
  readonly payouts: Payout[] = [];
  readonly deposits: { from: SolanaAddress; mint: SolanaAddress; amount: bigint }[] = [];
  readonly landed: Landed[] = [];
  readonly calls: string[] = [];
  readonly holds = new Map<SolanaAddress, bigint>();
  /** Accounts that are there from the start or were made since, by who owns them. */
  readonly existing = new Map<SolanaAddress, SolanaAddress>();
  readonly envelopes = new Map<SolanaAddress, { writer: SolanaAddress; payload: Uint8Array }>();
  /** Accounts of other programs, whole: the pools a swap goes through. */
  others: { get(address: SolanaAddress): { owner: SolanaAddress; data: Uint8Array } | null }[] = [];
  /** The payload of the last deposit a wallet sent through an envelope. */
  landedPayload: Uint8Array | undefined;
  change: Change = (_method, _params, honest) => honest();
  private readonly spent = new Set<bigint>();
  private readonly tree = new IncrementalMerkleTree();
  private readonly roots = [this.tree.root];
  private history = domain;

  constructor() {
    this.existing.set(USDC, TOKEN_PROGRAM);
    this.existing.set(EXCHANGE, fromBase58('BPFLoaderUpgradeab1e11111111111111111111111'));
    this.existing.set(ref.tree, PROGRAM);
  }

  paidTo(to: string): Payout[] {
    return this.payouts.filter((p) => p.to === fromBase58(to));
  }

  private postedRoute(): SolanaAddress[] {
    const accounts = (this.posted.accounts ?? []) as { address: string }[];
    return accounts.map((a) => fromBase58(a.address));
  }

  /** The hash a payload has when `submitter` sends it, as the program works it out. */
  private boundTo(
    p: DecodedPayload,
    submitter: SolanaAddress,
    route: readonly SolanaAddress[],
  ): bigint {
    const { swap } = p;
    return solanaExtDataHash({
      recipient: BigInt(p.recipient),
      relayer: p.bound ? BigInt(submitter) : 0n,
      extAmount: p.kind === KIND.deposit ? p.amount : -p.amount,
      relayerFee: p.relayerFee,
      refund: p.refund,
      moorFee: p.moorFee,
      deadline: p.deadline,
      token: BigInt(p.mint),
      ciphertextHashes: p.ciphertexts.map(ciphertextHash) as [
        bigint,
        bigint,
        bigint,
        bigint,
        bigint,
      ],
      swapDataHash: swap
        ? solanaSwapDataHash({
            tokenOut: BigInt(swap.mintOut),
            minOut: swap.minOut,
            surplusP: swap.surplusP,
            surplusCiphertextHash: ciphertextHash(swap.surplusCiphertext),
            path: encodeRoute({
              ...swap.route,
              accounts: swap.route.flags.map((flags, i) => ({ address: route.at(i)!, ...flags })),
            }),
          })
        : 0n,
      feeFromAmount: p.feeFromAmount,
    });
  }

  /** The program's `transact`: its checks in their order, then the notes and the money. */
  transact(
    payload: Uint8Array,
    submitter: SolanaAddress,
    transaction?: Uint8Array,
    route = this.postedRoute(),
  ): string {
    const p = decodePayload(payload);
    if (!proved.has(this.boundTo(p, submitter, route))) throw new ProgramError(66);
    if (p.nullifiers.some((n) => this.spent.has(n))) throw new ProgramError(67);
    if (!this.roots.includes(p.root)) throw new ProgramError(55);
    if (p.kind === KIND.withdraw && p.recipient === zeroAddress && p.feeFromAmount !== p.amount)
      throw new ProgramError(59);
    if (p.kind === KIND.deposit) {
      const has = this.holds.get(submitter) ?? 0n;
      if (p.mint === zeroAddress && has < p.amount) throw new Error('insufficient lamports');
      if (p.mint === zeroAddress) this.holds.set(submitter, has - p.amount);
      this.deposits.push({ from: submitter, mint: p.mint, amount: p.amount });
    }
    if (p.kind === KIND.withdraw && p.recipient !== zeroAddress) {
      const paid = p.amount - p.feeFromAmount;
      const has = this.holds.get(p.recipient) ?? 0n;
      if (p.mint === zeroAddress) {
        if (has + paid < RENT.empty) throw new Error('insufficient funds for rent');
        this.holds.set(p.recipient, has + paid);
      }
      this.payouts.push({ to: p.recipient, mint: p.mint, amount: paid, fee: p.feeFromAmount });
    }
    p.nullifiers.forEach((n) => this.spent.add(n));
    return this.record(p, submitter, transaction);
  }

  private record(p: DecodedPayload, submitter: SolanaAddress, transaction?: Uint8Array): string {
    const { swap } = p;
    const amountOut = swap ? swap.minOut + 1n : 0n;
    const commitments = [
      ...p.commitments,
      ...(swap
        ? [
            noteCommitmentFromOwner(
              domain,
              amountOut - swap.minOut,
              tokenAssetId(chainRef, swap.mintOut),
              swap.surplusP,
            ),
          ]
        : []),
    ];
    const body = concatBytes([
      Uint8Array.of(255, 1, p.kind, commitments.length),
      u64(this.tree.size),
      ...p.nullifiers.map(word),
      ...commitments.map(word),
      ...p.ciphertexts,
      ...(swap ? [swap.surplusCiphertext] : []),
      word(p.assocRoot),
      ...[submitter, p.recipient, p.mint].map(keyBytes),
      ...[p.amount, p.relayerFee, p.refund, p.moorFee, p.feeFromAmount].map(u64),
      ...(swap ? [keyBytes(swap.mintOut), u64(amountOut), u64(swap.minOut)] : []),
    ]);
    this.history = historyAfter(this.history, concatBytes([body, new Uint8Array(32)]));
    this.tree.insertMany(commitments);
    this.roots.push(this.tree.root);
    this.slot += 1;
    this.height += 1;
    const id = transaction
      ? firstSignature(transaction)
      : numberToBytes(BigInt(this.slot), { size: 64 });
    const signature = signatureText(bytesToHex(id));
    this.landed.push({
      signature,
      slot: this.slot,
      transaction: signedTransaction(
        legacyMessage({
          payer: submitter,
          instructions: [{ program: PROGRAM, accounts: [], data: new Uint8Array(1) }],
          blockhash: new Uint8Array(32),
          limits: { units: 1 },
        }),
        [id],
      ),
      records: [concatBytes([body, word(this.history)])],
    });
    this.slot += 1;
    return signature;
  }

  /** A transaction signed by a wallet: refused unless that wallet itself signed exactly this. */
  private async take(transaction: Uint8Array): Promise<string> {
    const signature = signatureText(bytesToHex(firstSignature(transaction)));
    if (this.landed.some((t) => t.signature === signature)) return signature;
    const [payer] = accountKeys(transaction);
    const raw = new Uint8Array(keyBytes(payer!));
    const by = await crypto.subtle.importKey('raw', raw, 'Ed25519', false, ['verify']);
    const signed = await crypto.subtle.verify(
      'Ed25519',
      by,
      new Uint8Array(firstSignature(transaction)),
      new Uint8Array(messageOf(transaction)),
    );
    if (!signed) throw new Error('signature verification failure');
    for (const call of callsOf(transaction, this.tables)) {
      if (call.program !== PROGRAM) continue;
      const [first, second] = call.accounts.map((a) => a.address) as [Hex, Hex];
      switch (call.data[0]) {
        case TAG.writeEnvelope: {
          const view = new DataView(call.data.buffer, call.data.byteOffset);
          const at = call.accounts[2]!.address;
          const envelope = this.envelopes.get(at) ?? {
            writer: first,
            payload: new Uint8Array(view.getUint16(9, true)),
          };
          envelope.payload.set(call.data.slice(13), view.getUint16(11, true));
          this.envelopes.set(at, envelope);
          break;
        }
        case TAG.closeEnvelope:
          if (!this.envelopes.delete(second)) throw new ProgramError(80);
          break;
        case TAG.transactEnvelope:
        case TAG.swapEnvelope: {
          const envelope = this.envelopes.get(first);
          if (!envelope) throw new ProgramError(80);
          if (envelope.writer !== second) throw new ProgramError(81);
          if (sha256(envelope.payload) !== bytesToHex(call.data.slice(1)))
            throw new ProgramError(83);
          const own = decodePayload(envelope.payload).swap?.route.flags.length ?? 0;
          const id = this.transact(
            envelope.payload,
            call.accounts[2]!.address,
            transaction,
            call.accounts.slice(call.accounts.length - own).map((a) => a.address),
          );
          this.landedPayload = envelope.payload;
          this.envelopes.delete(first);
          return id;
        }
        default:
      }
    }
    this.landed.push({ signature, slot: this.slot, transaction, records: [] });
    return signature;
  }

  /** Stands in for the browser's `fetch`; what is not this chain or its relayer is offline. */
  fetch = async (url: string, init?: { body?: string }): Promise<Response> => {
    if (url.startsWith(RELAY)) return this.relayer(url.slice(RELAY.length), init?.body);
    if (url !== NODE && url !== SPARE) throw new TypeError('fetch failed');
    const { method, params } = JSON.parse(init!.body!) as { method: string; params: Params };
    this.calls.push(method);
    try {
      const result: unknown = await this.change(
        method,
        params,
        () => this.answer(method, params),
        url,
      );
      return Response.json({ jsonrpc: '2.0', id: 1, result });
    } catch (e) {
      if (e instanceof TypeError) throw e;
      const data =
        e instanceof ProgramError
          ? { err: { InstructionError: [2, { Custom: e.code }] } }
          : { err: 'Other' };
      const { message } = e as Error;
      return Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32002, message, data } });
    }
  };

  /** Its head, and the ring of the roots it had. */
  private treeAccount(): Uint8Array {
    const { size } = this.tree;
    const ring = new Uint8Array(RECENT_ROOTS * 32);
    this.roots.forEach((root, i) => ring.set(word(root), 32 * (i % RECENT_ROOTS)));
    return concatBytes([
      Uint8Array.of(2),
      new Uint8Array(7),
      keyBytes(CHAIN.pool),
      ...[size, size, size, this.roots.length, this.slot].map(u64),
      word(this.history),
      ring,
    ]);
  }

  private poolAccount(): Uint8Array {
    return concatBytes([
      Uint8Array.of(1),
      new Uint8Array(7),
      u64(CHAIN.chainId),
      word(domain),
      word(tokenAssetId(chainRef, zeroAddress)),
      keyBytes(ref.tree),
      keyBytes(ref.feeRecipient),
      u64(100_000_000),
      u64(100_000_000),
    ]);
  }

  private accountAt(
    address: SolanaAddress,
    { offset, length }: Slice = { offset: 0, length: Infinity },
  ) {
    const shown = (owner: SolanaAddress, data: Uint8Array = new Uint8Array()) => ({
      lamports: Number(this.holds.get(address) ?? 1n),
      owner: toBase58(owner),
      data: [base64(data.slice(offset, offset + length)), 'base64'],
    });
    if (address === CHAIN.pool) return shown(PROGRAM, this.poolAccount());
    if (address === ref.tree) return shown(PROGRAM, this.treeAccount());
    const written = this.envelopes.get(address);
    if (written)
      return shown(PROGRAM, envelopeAccount(CHAIN.pool, written.writer, written.payload));
    const table = this.tables.get(address);
    if (table) {
      const head = Uint8Array.of(
        1,
        0,
        0,
        0,
        ...new Uint8Array(8).fill(0xff),
        ...new Uint8Array(44),
      );
      return shown(LOOKUP_TABLE_PROGRAM, concatBytes([head, ...table.map(keyBytes)]));
    }
    const token = TOKENS.find((mint) => accounts.vault(mint).vault === address);
    if (token) return this.vaultless.has(token) ? null : shown(PROGRAM);
    const other = this.others.map((o) => o.get(address)).find((o) => o);
    if (other) return shown(other.owner, other.data);
    const owner = this.existing.get(address);
    if (owner) return shown(owner);
    if ([...this.spent].some((n) => accounts.spent(n) === address)) return shown(PROGRAM);
    return this.holds.has(address) ? shown(SYSTEM_PROGRAM) : null;
  }

  private answer(method: string, params: Params): unknown {
    switch (method) {
      case 'getSlot':
        return this.slot;
      case 'getBlockHeight':
        return this.height;
      case 'getLatestBlockhash':
        return {
          value: {
            blockhash: toBase58(bytesToHex(numberToBytes(BigInt(this.slot), { size: 32 }))),
            lastValidBlockHeight: this.height + 150,
          },
        };
      case 'getBalance':
        return { value: Number(this.holds.get(fromBase58(params[0])) ?? 0n) };
      case 'getMinimumBalanceForRentExemption':
        return Number(RENT.empty + RENT.perByte * BigInt(params[0]));
      case 'getAccountInfo':
        return {
          context: { slot: this.slot },
          value: this.accountAt(fromBase58(params[0]), params[1].dataSlice),
        };
      case 'getMultipleAccounts':
        return {
          value: (params[0] as unknown as string[]).map((a) => this.accountAt(fromBase58(a))),
        };
      case 'getSignaturesForAddress': {
        const newest = [...this.landed].reverse();
        const until = newest.findIndex((t) => t.signature === params[1].until);
        return newest
          .slice(0, until === -1 ? undefined : until)
          .map(({ signature, slot }) => ({ signature, slot, err: null, blockTime: 1_800_000_000 }));
      }
      case 'getTransaction': {
        const found = this.landed.find((t) => t.signature === params[0]);
        if (!found) return null;
        return {
          slot: found.slot,
          blockTime: 1_800_000_000,
          transaction: [btoa(String.fromCharCode(...found.transaction)), 'base64'],
          meta: {
            err: null,
            fee: 5_000,
            innerInstructions: [
              {
                index: 0,
                instructions: found.records.map((r) => ({
                  programIdIndex: accountKeys(found.transaction).indexOf(PROGRAM),
                  data: signatureText(bytesToHex(r)),
                })),
              },
            ],
          },
        };
      }
      case 'sendTransaction':
        return this.take(Uint8Array.from(atob(params[0]), (c) => c.charCodeAt(0)));
      case 'getSignatureStatuses':
        return {
          value: (params[0] as unknown as string[])
            .map((signature) => {
              const found = this.landed.find((t) => t.signature === signature);
              return found && { slot: found.slot, err: null, confirmationStatus: 'confirmed' };
            })
            .map((status) => status ?? null),
        };
      default:
        throw new Error(`the fake node has no ${method}`);
    }
  }

  // The relayer. An honest one by default; tests put their own answers in its place.
  fees: Record<string, { transaction: string; tokenAccount: string; vault: string }> = {
    [toBase58(SYSTEM_PROGRAM)]: {
      transaction: '2500464',
      tokenAccount: '1786128',
      vault: '3483648',
    },
    [toBase58(USDC)]: { transaction: '375070', tokenAccount: '267920', vault: '522547' },
  };
  /** Payloads it was handed, in order. */
  readonly relayed: Uint8Array[] = [];
  /** Addresses written down for transactions to point at, by the table they are in. */
  readonly tables = new Map<SolanaAddress, readonly SolanaAddress[]>();
  /** Tokens the pool has never had, so nobody has made their vaults. */
  readonly vaultless = new Set<SolanaAddress>();
  /** The last request for a payment, as it was posted. */
  posted: Record<string, unknown> = {};
  /** Whether whoever posted it can wait in line. */
  canWait = false;
  /** Accounts it keeps for swaps through a third token, by that token. */
  middles: Record<string, string[]> = {};
  /** Coins the relayer is asked about, by their base58: the pools it finds, and what it asks in one. */
  coins: Record<string, { pools: { venue: string; address: string }[]; fees?: object }> = {};
  /** Those it was asked about. */
  coinsAsked: string[] = [];
  readonly jobs = new Map<string, unknown>();
  onRelay: (payload: Uint8Array) => Response | Promise<Response> = (payload) => {
    if (!decodePayload(payload).bound) {
      const message = 'the payload does not name this relayer';
      return Response.json({ error: { code: 'bad_request', message } }, { status: 400 });
    }
    try {
      return this.job({ status: 'landed', signature: this.transact(payload, RELAYER) });
    } catch (e) {
      const reason = e instanceof ProgramError ? String(e.code) : undefined;
      return Response.json(
        { error: { code: 'simulation_failed', message: 'the pool refuses it', reason } },
        { status: 422 },
      );
    }
  };
  onDeposit: (payload: Uint8Array) => Response = (payload) => {
    const at = accounts.envelope(RELAYER, BigInt(this.envelopes.size + 1));
    this.envelopes.set(at, { writer: RELAYER, payload });
    return Response.json({ envelope: toBase58(at), writer: toBase58(RELAYER) });
  };

  /** Answers with a job that first is on its way and then, when asked again, is what `end` says. */
  job(end: Record<string, unknown>): Response {
    const id = String(this.jobs.size + 1).padStart(32, '0');
    this.jobs.set(id, { id, ...end });
    return Response.json({ id, status: 'sending' });
  }

  private async relayer(address: string, body?: string): Promise<Response> {
    const [path = '', query = ''] = address.split('?');
    const request = (body ? JSON.parse(body) : {}) as { payload?: Hex };
    const payload = request.payload && hexToBytes(request.payload);
    if (path === '/v1/solana')
      return Response.json({
        version: 1,
        chainId: CHAIN.chainId,
        pool: toBase58(CHAIN.pool),
        relayer: toBase58(RELAYER),
        fees: this.fees,
        middles: this.middles,
      });
    if (path.startsWith('/v1/solana/tokens/')) {
      const mint = path.split('/').at(-1)!;
      this.coinsAsked.push(mint);
      return Response.json({ mint, ...(this.coins[mint] ?? { pools: [] }) });
    }
    if (path === '/v1/solana/deposit' && payload) return this.onDeposit(payload);
    if (path === '/v1/solana/relay' && payload) {
      this.relayed.push(payload);
      this.posted = request;
      this.canWait = query === 'queue=1';
      return this.onRelay(payload);
    }
    const job = this.jobs.get(path.split('/').at(-1)!);
    if (job) return Response.json(job);
    return Response.json({ error: { code: 'not_found', message: 'no such job' } }, { status: 404 });
  }
}
