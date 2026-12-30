import {
  IncrementalMerkleTree,
  bigIntToBytesBE,
  domainValue,
  noteCommitmentFromOwner,
} from '@moor/circuits';
import { base58, base64 } from '@scure/base';
import { zeroAddress, zeroHash } from 'viem';

import { solanaChain, tokenAssetId } from '../src/index';
import type { PoolContext } from '../src/index';
import {
  EVENT_TAG,
  KIND,
  PoolAccounts,
  RECENT_ROOTS,
  TREE_HEAD_BYTES,
  decodePayload,
  historyAfter,
  keyBytes,
  legacyMessage,
  poolAddress,
  signedTransaction,
  toBase58,
} from '../src/solana/index';
import { concatBytes, u64, u8, word } from '../src/solana/layout';
import type { SolanaAddress } from '../src/solana/index';

const key = (byte: number): SolanaAddress => `0x${byte.toString(16).padStart(2, '0').repeat(32)}`;

export const LOCAL = solanaChain(104);
export const PROGRAM = key(0x11);
export const CREATOR = key(0x12);
export const RELAYER = key(0x13);
export const DEPOSITOR = key(0x14);
export const RECIPIENT = key(0x15);
export const USDC_MINT = key(0x16);
export const POOL = poolAddress(PROGRAM, CREATOR);
export const pool = new PoolAccounts({
  program: PROGRAM,
  pool: POOL,
  tree: key(0x17),
  feeRecipient: key(0x18),
});
export const solanaDomain = domainValue(2, 104n, keyBytes(POOL));
export const solanaPool: PoolContext = {
  address: POOL,
  chain: LOCAL,
  domain: solanaDomain,
  feeAsset: tokenAssetId(LOCAL, zeroAddress),
  wrappedNative: zeroAddress,
};

interface Sent {
  signature: string;
  slot: number;
  transaction: Uint8Array;
  records: Uint8Array[];
}

/** A payload somebody wrote down, as the program keeps it (solana/SPEC.md). */
export const envelopeAccount = (at: SolanaAddress, writer: SolanaAddress, payload: Uint8Array) => {
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, payload.length, true);
  return concatBytes(u8(4), new Uint8Array(7), keyBytes(writer), keyBytes(at), length, payload);
};

/**
 * A node with one pool on it, which writes down what the program would for a payload. It checks no proof and moves no
 * money: that is for the tests that run the program itself. Notes wait for `advance` before a root covers them.
 */
export class FakeSolana {
  slot = 100;
  history: bigint;
  readonly tree = new IncrementalMerkleTree();
  readonly sent: Sent[] = [];
  readonly calls: string[] = [];
  /** Who owns what sits at an address, besides the pool's own. */
  readonly owners = new Map<string, string>();
  /** Payloads written down, by the address in base58. */
  readonly envelopes = new Map<string, { writer: SolanaAddress; payload: Uint8Array }>();
  /** Lamports of a wallet. */
  wallet = 1_000_000_000;
  private inserted = 0;
  private roots: bigint[] = [this.tree.root];
  private readonly waiting: bigint[] = [];

  constructor(
    private readonly at: PoolAccounts = pool,
    private readonly domain = solanaDomain,
  ) {
    this.history = domain;
  }

  include(payload: Uint8Array, submitter: SolanaAddress, amountOut = 0n): void {
    const p = decodePayload(payload);
    if (!this.roots.includes(p.root)) throw new Error('a root the pool does not know');
    const { swap } = p;
    const surplus = swap ? amountOut - swap.minOut : 0n;
    const leftover = () =>
      noteCommitmentFromOwner(
        this.domain,
        surplus,
        tokenAssetId(LOCAL, swap!.mintOut),
        swap!.surplusP,
      );
    const commitments = [...p.commitments, ...(surplus > 0n ? [leftover()] : [])];
    const ciphertexts = [...p.ciphertexts, ...(surplus > 0n ? [swap!.surplusCiphertext] : [])];
    const body = concatBytes(
      u8(EVENT_TAG),
      u8(1),
      u8(p.kind),
      u8(commitments.length),
      u64(BigInt(this.inserted + this.waiting.length)),
      ...p.nullifiers.map(word),
      ...commitments.map(word),
      ...ciphertexts,
      word(p.assocRoot),
      keyBytes(submitter),
      keyBytes(p.recipient),
      keyBytes(p.mint),
      ...[p.amount, p.relayerFee, p.refund, p.moorFee, p.feeFromAmount].map(u64),
      ...(p.kind === KIND.swap ? [keyBytes(swap!.mintOut), u64(amountOut), u64(swap!.minOut)] : []),
    );
    this.waiting.push(...commitments);
    this.history = historyAfter(this.history, concatBytes(body, new Uint8Array(32)));
    this.land([concatBytes(body, word(this.history))]);
  }

  /** A transaction of the program that is none of this pool's: another pool's record, or none at all. */
  land(records: Uint8Array[]): void {
    this.slot += 1;
    const transaction = signedTransaction(
      legacyMessage({
        payer: RELAYER,
        instructions: [{ program: this.at.ref.program, accounts: [], data: new Uint8Array(1) }],
        blockhash: new Uint8Array(32),
        limits: { units: 1 },
      }),
      [bigIntToBytesBE(BigInt(this.slot), 64)],
    );
    const signature = base58.encode(bigIntToBytesBE(BigInt(this.slot), 64));
    this.sent.push({ signature, slot: this.slot, transaction, records });
  }

  /** Works what waits into the tree, or the first of it, and makes a root of that. */
  advance(notes = this.waiting.length): void {
    this.slot += 1;
    for (const leaf of this.waiting.splice(0, notes)) this.tree.insert(leaf);
    this.inserted = this.tree.size;
    this.roots.push(this.tree.root);
  }

  private treeAccount(): Uint8Array {
    const queued = this.inserted + this.waiting.length;
    const ring = new Uint8Array(RECENT_ROOTS * 32);
    this.roots.forEach((root, i) => ring.set(word(root), 32 * (i % RECENT_ROOTS)));
    const head = concatBytes(
      u8(2),
      new Uint8Array(7),
      keyBytes(this.at.ref.pool),
      ...[this.inserted, queued, this.inserted, this.roots.length, this.slot].map((n) =>
        u64(BigInt(n)),
      ),
      word(this.history),
    );
    if (head.length !== TREE_HEAD_BYTES) throw new Error('the head of the tree has changed');
    return concatBytes(head, ring);
  }

  /** Stands in for `fetch`, so the client's own reading of a node's answers runs too. */
  fetch: typeof fetch = (_url, init) => {
    const { method, params } = JSON.parse(init!.body as string) as {
      method: string;
      params: [string, Record<string, never>];
    };
    this.calls.push(method);
    return Promise.resolve(
      Response.json({ jsonrpc: '2.0', id: 1, result: this.answer(method, params) }),
    );
  };

  private answer(
    method: string,
    params: [
      string,
      { until?: string; before?: string; dataSlice?: { offset: number; length: number } },
    ],
  ): unknown {
    switch (method) {
      case 'getSlot':
        return this.slot;
      case 'getLatestBlockhash':
        return { value: { blockhash: toBase58(zeroHash), lastValidBlockHeight: this.slot + 150 } };
      case 'getMinimumBalanceForRentExemption':
        return 890_880;
      case 'getBalance':
        return { value: this.wallet };
      case 'getAccountInfo': {
        const owner = this.owners.get(params[0]);
        if (owner) return { value: { lamports: 1, owner, data: ['', 'base64'] } };
        const written = this.envelopes.get(params[0]);
        if (written) {
          const data = envelopeAccount(this.at.ref.pool, written.writer, written.payload);
          const owner = toBase58(this.at.ref.program);
          return { value: { lamports: 1, owner, data: [base64.encode(data), 'base64'] } };
        }
        if (params[0] !== toBase58(this.at.ref.tree)) return { value: null };
        const { offset, length } = params[1].dataSlice!;
        const data = this.treeAccount().slice(offset, offset + length);
        return {
          context: { slot: this.slot },
          value: {
            lamports: 1,
            owner: toBase58(this.at.ref.program),
            data: [base64.encode(data), 'base64'],
          },
        };
      }
      case 'getSignaturesForAddress': {
        const newest = [...this.sent].reverse();
        const from = newest.findIndex((t) => t.signature === params[1].before) + 1;
        const until = newest.findIndex((t) => t.signature === params[1].until);
        return newest
          .slice(from, until === -1 ? undefined : until)
          .map(({ signature, slot }) => ({ signature, slot, err: null, blockTime: 1_700_000_000 }));
      }
      case 'getTransaction': {
        const found = this.sent.find((t) => t.signature === params[0]);
        return (
          found && {
            slot: found.slot,
            blockTime: 1_700_000_000,
            transaction: [base64.encode(found.transaction), 'base64'],
            meta: {
              err: null,
              fee: 5_000,
              innerInstructions: [
                {
                  index: 0,
                  // The keys of that transaction: the payer, the compute budget program, the pool's program.
                  instructions: found.records.map((r) => ({
                    programIdIndex: 2,
                    data: base58.encode(r),
                  })),
                },
              ],
            },
          }
        );
      }
      default:
        throw new Error(`the fake node has no ${method}`);
    }
  }
}
