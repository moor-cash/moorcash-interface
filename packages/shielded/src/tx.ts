import {
  ASSOC_TREE_DEPTH,
  BLS12_381_R,
  CHAIN_FAMILY_SOLANA,
  DIVERSIFIER_BYTES,
  FEE_OUTPUT_SLOT,
  MAIN_OUTPUTS,
  buildJoinSplit,
  diversifiedOwner,
  diversifierToField,
  dummyNote,
  encodeSwapPath,
  encodeV3Path,
  PUBLIC_INPUTS,
  depositLabel,
  isFieldElement,
  mainOutputLabel,
  MAX_VALUE,
  noteOwnerCommitment,
  noteRcm,
  outputRho,
  signedPublicAmount,
  spendNullifier,
  swapFeeOf,
  bytesToBigIntLE,
} from '@moor/circuits';
import type {
  ExtData,
  IncrementalMerkleTree,
  JoinSplitRequest,
  Note,
  SpendInput,
  SwapData,
  SwapHop,
} from '@moor/circuits';
import { randomBytes } from '@noble/hashes/utils';
import { zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';

import { decodeAddress } from './address';
import type { ChainRef } from './chain';
import { dialectOf, tokenAssetId } from './dialect';
import type { Dialect } from './dialect';
import { ciphertextHash, encryptSurplusNote, padMemo, sealNote } from './encryption';
import { feeAccountAddress, feePartOf, newFeeTerms } from './fee-terms';
import type { FeeFromAmount, FeeTerms } from './fee-terms';
import {
  parseSolanaOrderMemos,
  solanaOrderAddress,
  solanaOrderMemos,
  solanaOrderTerms,
} from './solana-orders';
import type { SolanaOrderTerms, SolanaOrdersRef } from './solana-orders';
import { crossingAccount, crossingMemos, crossingSolanaKey } from './crossings';
import type { NotedCrossing } from './crossings';
import { parseWithdrawalMemos, withdrawalMemos } from './withdrawal-memo';
import { depositFeeOf, moorFeeOf } from './fees';
import { followUpMemo } from './follow-up-memo';
import { isOwnAddress, newPaymentAddress } from './keys';
import type { PaymentAddress, ShieldedKeys } from './keys';
import { markKindOf, withMarks } from './marks';
import type { Prover } from './proof';
import { NoteTree } from './note-tree';
import { SURPLUS_OUTPUT_INDEX } from './scanner';
import type { Scanner } from './scanner';
import { encodeRoute } from './solana/payload';
import type { SwapRoute } from './solana/payload';
import type { Holds, OwnedNote } from './store';

/** The immutable facts of one pool deployment that every transaction binds (`readPoolContext` in rpc.ts). */
export interface PoolContext {
  address: Address;
  chain: ChainRef;
  domain: bigint;
  /** asset_id of the native coin, the fee lane's asset. */
  feeAsset: bigint;
  /** The wrapped native coin the pool's router path names for the native coin (Pool.wrappedNative); swaps only. */
  wrappedNative?: Address;
}

/**
 * Native coin the fee lane pays when someone else submits the transaction. Self-submission pays nothing here and the
 * fee lane carries dummies. A relayer client would quote these terms and receive the PreparedTransaction; that client
 * is not built yet (see TransactionSubmitter).
 */
export interface FeeLaneTerms {
  relayerFee: bigint;
  /** Native coin for a fresh withdrawal recipient's gas; withdrawals only. */
  refund?: bigint;
  /**
   * Takes the fee out of the amount instead of a native-coin note (ADR-0049): a withdrawal gives up part of what its
   * recipient gets, a send or a merge withdraws just enough to pay for itself. Allows no refund.
   */
  fromAmount?: FeeFromAmount;
  /**
   * The relayer's own address, on Solana: the proof names it and nobody else can submit the transaction. Another relayer
   * then needs another proof, of the same notes, so only one of the two can land.
   */
  submitter?: Address;
}

/** One payment to a MOOR address; the recipient receives exactly `amount`. */
export interface Payment {
  to: PaymentAddress | string;
  amount: bigint;
  memo?: Uint8Array;
}

/** A payment whose address is decoded and checked for the pool's chain. */
export interface PlannedPayment {
  to: PaymentAddress;
  amount: bigint;
  memo?: Uint8Array;
}

/** Recipients one private send pays: every main output but the change (ADR-0030 P3: four main outputs). */
export const PAYMENTS_PER_SEND = MAIN_OUTPUTS - 1;

/** A Private Swap's terms (ADR-0030 P4 to P6, proposal 5.2 and 5.3). */
export interface SwapParams {
  /** `address(0)`: the native coin. */
  tokenIn: Address;
  tokenOut: Address;
  /** The amount entered E, in tokenIn: the 0.20% swap fee comes out of it and the router receives the rest. */
  amount: bigint;
  /**
   * The smallest output accepted, in tokenOut: the router's amountOutMinimum and the total of the proof's
   * output-asset notes, which is public. How the app sets it from a quote and slippage is its own choice.
   */
  minOut: bigint;
  /**
   * The route, with the tokens between tokenIn and tokenOut, if any: `hops` names each hop's Uniswap pool (v2, v3 or
   * hook-less v4, ADR-0047); `fees` alone is an all-v3 route, one fee tier per hop.
   */
  route:
    | { fees?: readonly number[]; hops?: readonly SwapHop[]; via?: readonly Address[] }
    /** On Solana: the call the swap makes, worked out by whoever quoted it. */
    | { call: SwapRoute };
  /**
   * Option A (ADR-0018 R8): MOOR addresses paid in tokenOut, each exactly the amount entered, at most minOut in all;
   * whatever is not assigned stays in this account's own note. Those that fit are paid in the swap's proof, the rest
   * by private sends right after it (ADR-0030 P4).
   */
  recipients?: readonly Payment[];
  /**
   * Through a relayer: its fee in the native coin. From the fee lane by default; with `inRoute`, the route itself pays
   * it out of the input (ADR-0049 T2), so no native-coin note is needed; `fromAmount` then prices the merges, if any.
   */
  relay?: Omit<FeeLaneTerms, 'refund'> & { inRoute?: boolean };
}

/** How a swap would spend notes and pay its recipients (TransactionBuilder.planSwap). */
export interface SwapPlan extends SpendPlan {
  amountIn: bigint;
  swapFee: bigint;
  /** Recipients paid inside the swap's proof, in the order entered. */
  inProof: readonly PlannedPayment[];
  /** Recipients paid by follow-up sends after the swap, in the order entered. */
  followUps: readonly PlannedPayment[];
  /** Follow-up sends needed, PAYMENTS_PER_SEND recipients each. */
  followUpSends: number;
  /** This account's own output-asset note in the proof: minOut minus what the in-proof recipients get. */
  ownOut: bigint;
  /** What comes back to this account in tokenIn. */
  change: bigint;
}

/** What a prepared Private Swap binds beyond ExtData, and how its recipients are paid. */
export interface PreparedSwap {
  /** Pool.SwapData, hashed into ExtData.swapDataHash. */
  data: SwapData;
  /** The surplus note's ciphertext, logged by the pool only when the router pays above minOut. */
  surplusCiphertext: Uint8Array;
  tokenIn: Address;
  tokenOut: Address;
  amountEntered: bigint;
  amountIn: bigint;
  swapFee: bigint;
  minOut: bigint;
  recipients: readonly PlannedPayment[];
  followUps: readonly PlannedPayment[];
}

export interface PreparedTransaction {
  /** A merge is a send to this account's own new address: on chain it looks like any private send. */
  kind: 'deposit' | 'send' | 'withdraw' | 'merge' | 'swap';
  /** Pool.transact (or, for a swap, Pool.swap) call: send `data` to `to` with `value` wei. */
  to: Address;
  data: Hex;
  value: bigint;
  /** A token deposit pulls from the sender, so the token's reserve needs this allowance first. */
  approval?: { token: Address; amount: bigint };
  extData: ExtData;
  nullifiers: readonly [bigint, bigint, bigint];
  /** Main outputs 0 to 3, then the fee output (ADR-0030: four main outputs). */
  commitments: readonly [bigint, bigint, bigint, bigint, bigint];
  /** The notes this transaction spends; they show as spent once the scanner sees the nullifiers. */
  spends: readonly OwnedNote[];
  /**
   * MOOR fee in the main lane's asset (0.15% on a deposit or withdrawal, 0.20% on a swap); the relayer fee and refund
   * the fee lane pays in native coin carry none (ADR-0033 F1).
   */
  fees: { moorFee: bigint; relayerFee: bigint; refund: bigint };
  /** Root of the association set the proof used, 0 for none (ADR-0034). */
  assocRoot: bigint;
  /** Set on a Private Swap. */
  swap?: PreparedSwap;
  /**
   * Set when the withdrawal pays its relayer out of its own amount: `extData.recipient` is the one-time address of
   * these terms, and only they can release or claim what reaches it. A withdrawal with a recipient also carries them
   * in its own notes, so the account's keys find them again on chain (withdrawal-memo.ts).
   */
  terms?: FeeTerms;
  /** A swap whose route pays the relayer, which the swap's own calldata does not say. */
  feeInRoute?: boolean;
  /**
   * Set when the withdrawal goes to a token in a Solana wallet: `extData.recipient` is the one-time address of these
   * terms, which also pay the relayer. The withdrawal carries them in its own notes (solana-orders.ts).
   */
  solanaOrder?: SolanaOrder;
  /** Set on a withdrawal to the one-time account of a swap to another chain (ADR-0072). */
  crossing?: NotedCrossing;
  /** The order of a one-time account that is sent with it, or that makes this deposit itself. */
  run?: AccountRun;
}

/** An order of a one-time account as its key signed it: `data` is the call of MoorAccounts. */
export interface AccountRun {
  contract: Address;
  data: Hex;
  /** The relayer it pays. For any other it has to be signed again, which takes no new proof. */
  feeTo: Address;
}

export interface SolanaOrder {
  orders: SolanaOrdersRef;
  terms: SolanaOrderTerms;
}

/**
 * Hands a PreparedTransaction to the chain. `walletSubmitter` (submit.ts) sends it from the user's own wallet; a
 * relayer submitter, which would post the same calldata to a relayer that pays the gas and takes `relayerFee`
 * (binding ANY, ADR-0017), is the planned second implementation.
 */
export interface TransactionSubmitter {
  submit(tx: PreparedTransaction): Promise<Hex>;
}

export class InsufficientFundsError extends Error {
  override name = 'InsufficientFundsError';
}

/**
 * No single native-coin note outside the main lane's inputs covers the fee lane (the relayer fee and any refund), even
 * if the native balance as a whole does.
 */
export class FeeNoteError extends InsufficientFundsError {
  override name = 'FeeNoteError';
  /** What the fee lane has to pay, in base units. */
  readonly amount: bigint;

  constructor(message: string, amount: bigint) {
    super(message);
    this.amount = amount;
  }
}

/**
 * How a send or withdrawal would spend this account's notes. A join-split has two main inputs, so a payment that needs
 * more notes first runs `merges` merge transactions (`TransactionBuilder.merge`), each joining two notes into one.
 * Every merge is a full transaction: proved, submitted, and seen by the scanner before the next step.
 */
export interface SpendPlan {
  /** Notes that together cover the amount, largest first. */
  notes: number;
  /** Merge transactions needed before the payment; zero when two notes or fewer cover it. */
  merges: number;
  /**
   * The notes come from more than one deposit label, so the new notes get a mixed label that no published set is
   * expected to hold (ADR-0034 C3). The wallet should say so before going ahead.
   */
  mixesLabels: boolean;
  /**
   * What the notes must cover: the amount, with the fees of this transaction and of its merges when they come out of
   * the same notes. `merge` takes it as its `amount`.
   */
  needs: bigint;
}

interface OutputPlan {
  value: bigint;
  recipient: PaymentAddress;
  memo?: Uint8Array;
  /** 'out': a note in the swap's output asset (the circuit's private selector). Default 'in'. */
  asset?: 'in' | 'out';
}

interface SwapTerms {
  tokenIn: Address;
  tokenOut: Address;
  assetOut: bigint;
  amountEntered: bigint;
  minOut: bigint;
  path: Uint8Array;
  recipients: readonly PlannedPayment[];
  followUps: readonly PlannedPayment[];
}

/** For a transaction built before its owner asked for it. */
export interface BuildOptions {
  /**
   * Leaves the notes free until `hold` takes them, since it may never be sent. Aborting `signal` stops the proof.
   */
  ahead?: { signal?: AbortSignal };
}

/** A tree nothing is known of but its root. The notes a deposit seems to spend are worth nothing and in no tree. */
function treeWithRoot(root: bigint): JoinSplitRequest['tree'] {
  const { depth, zeros } = new NoteTree();
  const path = () => {
    throw new Error('nothing is known of this tree but its root');
  };
  return { depth, size: 0, zeros, root, path };
}

interface Plan extends BuildOptions {
  kind: PreparedTransaction['kind'];
  assetId: bigint;
  mainInputs: OwnedNote[];
  /** At most MAIN_OUTPUTS; the builder pads the rest with zero-value notes to this account. */
  mainOutputs: OutputPlan[];
  ext: Omit<ExtData, 'relayer' | 'deadline' | 'ciphertextHashes' | 'swapDataHash'>;
  /** Who alone can submit it (`FeeLaneTerms.submitter`). */
  submitter?: Address | undefined;
  swap?: SwapTerms;
  /** The relayer fee when it comes out of the main lane's amount instead of the fee lane (ADR-0049). */
  feeFromAmount?: bigint;
  terms?: FeeTerms;
  solanaOrder?: SolanaOrder;
  crossing?: NotedCrossing;
  /** One per output, in slot order; only for a transaction whose outputs all go to this account. */
  memos?: Uint8Array[];
  feeInRoute?: boolean;
  /**
   * Proves the labels against this association set (ADR-0034); root 0 (no proof) when omitted. Every input, the fee
   * note included, was chosen with a label the set holds.
   */
  associationSet?: IncrementalMerkleTree;
  /** Instead of the scanner's, for a transaction that spends nothing. */
  root?: bigint;
  validFor?: bigint;
}

export interface TransactionBuilderOptions {
  keys: ShieldedKeys;
  pool: PoolContext;
  /** A synced scanner for this account and pool: the tree to prove against and the notes to spend. */
  scanner: Pick<Scanner, 'tree' | 'notes'>;
  prover: Prover;
  /** Seconds a prepared transaction stays valid (ExtData.deadline); by default SELF_SENT_SECONDS or RELAYED_SECONDS. */
  validFor?: bigint;
  now?: () => bigint;
  /** Holds saved before a reload (ShieldedStore.loadHolds), so notes still in flight are not picked again. */
  holds?: Holds;
  /** Called whenever the holds change, to save them (ShieldedStore.saveHolds). */
  onHoldsChange?: (holds: Holds) => void;
}

const MAX_MAIN_INPUTS = 2;
/** Long enough to find the wallet and confirm there. */
const SELF_SENT_SECONDS = 3600n;
/** A relayer sends within seconds. One that goes silent keeps the notes held until then, since it may still send. */
const RELAYED_SECONDS = 600n;
/** The deadline is public and says when a transaction was built. Whole steps keep that rough for one built ahead. */
const DEADLINE_STEP = 120n;
const randomField = () => bytesToBigIntLE(randomBytes(64)) % BLS12_381_R;

/**
 * Builds deposits, private sends and withdrawals as one join-split each (ADR-0022 D7): picks the notes, computes
 * the MOOR fees, encrypts every output (dummies too, so every transaction has the same shape), proves, and returns
 * the exact Pool.transact calldata.
 */
export class TransactionBuilder {
  /**
   * Nullifier -> ExtData.deadline of every note this builder has put in a transaction the scanner has not yet seen
   * spent. Without it, two transactions built before the next sync would pick the same notes and the second would
   * revert; after the deadline the pool refuses the first one, so its notes are free again.
   */
  private readonly pending: Map<bigint, bigint>;
  private readonly dialect: Dialect;

  constructor(private readonly options: TransactionBuilderOptions) {
    const { keys, pool } = options;
    this.dialect = dialectOf(pool.chain);
    this.pending = new Map(options.holds ?? []);
    if (
      keys.chain.chainId !== pool.chain.chainId ||
      keys.chain.chainFamily !== pool.chain.chainFamily
    ) {
      throw new Error('the keys were derived for another chain than the pool');
    }
  }

  /**
   * Moves `amount` of `token` (zero address: native coin) from the sender's 0x address into the pool. `amount` is the
   * amount entered E: the sender pays all of it, the pool keeps the 0.15% MOOR fee depositFeeOf(E), and the new note
   * of this account holds E - fee.
   */
  async deposit(params: {
    token: Address;
    amount: bigint;
    memo?: Uint8Array;
    ahead?: BuildOptions['ahead'];
    /** Any root the pool has had. A deposit spends nothing, so it need not wait for the scan to have one. */
    root?: bigint;
    /** How long it stays good, where that is longer than usual: for money that is still on its way. */
    validFor?: bigint;
  }): Promise<PreparedTransaction> {
    const token = this.dialect.address(params.token);
    assertAmount(params.amount);
    const moorFee = depositFeeOf(params.amount);
    return this.build({
      kind: 'deposit',
      assetId: this.assetOf(token),
      mainInputs: [],
      mainOutputs: [this.toSelf(params.amount - moorFee, params.memo), this.toSelf(0n)],
      ext: {
        recipient: 0n,
        extAmount: params.amount,
        relayerFee: 0n,
        refund: 0n,
        moorFee,
        token: this.dialect.toInt(token),
      },
      ...(params.ahead && { ahead: params.ahead }),
      ...(params.root !== undefined && { root: params.root }),
      ...(params.validFor !== undefined && { validFor: params.validFor }),
    });
  }

  /**
   * Sends `amount` to a MOOR address; the recipient gets all of it (no MOOR fee on a send) and the change returns
   * to a fresh address of this account. ExtData names no token, so the transaction does not show the asset.
   */
  async send(params: {
    to: PaymentAddress | string;
    token: Address;
    amount: bigint;
    memo?: Uint8Array;
    relay?: FeeLaneTerms;
    ahead?: BuildOptions['ahead'];
  }): Promise<PreparedTransaction> {
    const { to, amount, memo, ...rest } = params;
    return this.sendMany({ ...rest, payments: [{ to, amount, ...(memo ? { memo } : {}) }] });
  }

  /**
   * Pays up to PAYMENTS_PER_SEND MOOR addresses in one private send, each exactly its amount; the change returns to a
   * fresh address of this account. `followUpOf` marks the send as a follow-up of the swap at that position: the tag
   * goes in the change note's memo, which only this account reads (follow-up-memo.ts).
   */
  async sendMany(params: {
    payments: readonly Payment[];
    token: Address;
    relay?: FeeLaneTerms;
    followUpOf?: number;
    ahead?: BuildOptions['ahead'];
  }): Promise<PreparedTransaction> {
    const { payments } = params;
    if (payments.length === 0 || payments.length > PAYMENTS_PER_SEND) {
      throw new RangeError(`a send pays 1 to ${PAYMENTS_PER_SEND} addresses`);
    }
    const planned = payments.map((p) => this.planPayment(p));
    const total = planned.reduce((t, p) => t + p.amount, 0n);
    assertAmount(total);
    const token = this.dialect.address(params.token);
    const assetId = this.assetOf(token);
    const fee = this.sendFee(token, params.relay);
    const inputs = this.selectNotes(assetId, total + fee.entered);
    const change = this.toSelf(
      sum(inputs) - total - fee.entered,
      params.followUpOf === undefined ? undefined : followUpMemo(params.followUpOf),
    );
    return this.build({
      kind: 'send',
      assetId,
      mainInputs: inputs,
      mainOutputs: [...planned.map(paymentOutput), change],
      ...fee.plan,
      submitter: params.relay?.submitter,
      ...(params.ahead && { ahead: params.ahead }),
    });
  }

  /**
   * How a send or a merge pays its relayer: from the fee lane, or by withdrawing just the relayer's part to a one-time
   * address whose terms name no recipient (ADR-0049 T3). `entered` is what that withdrawal takes from the notes.
   */
  private sendFee(
    token: Address,
    relay: FeeLaneTerms | undefined,
  ): { entered: bigint; plan: Pick<Plan, 'ext' | 'feeFromAmount' | 'terms'> } {
    const { dialect } = this;
    const relayerFee = relay?.relayerFee ?? 0n;
    if (relayerFee === 0n || !relay?.fromAmount) {
      return {
        entered: 0n,
        plan: {
          ext: { recipient: 0n, extAmount: 0n, relayerFee, refund: 0n, moorFee: 0n, token: 0n },
        },
      };
    }
    const { fromAmount } = relay;
    const entered = feePartOf(relayerFee, fromAmount);
    const moorFee = moorFeeOf(entered);
    const paidOut = entered - moorFee;
    if ('direct' in fromAmount) {
      return {
        entered,
        plan: {
          ext: {
            recipient: 0n,
            extAmount: -paidOut,
            relayerFee: 0n,
            refund: 0n,
            moorFee,
            token: dialect.toInt(token),
            feeFromAmount: paidOut,
          },
          feeFromAmount: relayerFee,
        },
      };
    }
    const terms = newFeeTerms({
      source: fromAmount,
      recipient: zeroAddress,
      token,
      fee: relayerFee,
      paidOut,
    });
    return {
      entered,
      plan: {
        ext: {
          recipient: dialect.toInt(feeAccountAddress(fromAmount.forwarder, terms)),
          extAmount: -paidOut,
          relayerFee: 0n,
          refund: 0n,
          moorFee,
          token: dialect.toInt(token),
        },
        feeFromAmount: relayerFee,
        terms,
      },
    };
  }

  /**
   * How a Private Swap would spend this account's notes and pay its recipients, without proving anything. Throws
   * InsufficientFundsError when the notes cannot cover the amount entered, FeeNoteError when a relayed swap has no
   * separate native-coin note for its fee lane, and RangeError for terms the pool or ADR-0030 refuses.
   */
  planSwap(params: SwapParams): SwapPlan {
    const terms = this.swapTerms(params);
    const assetIn = this.assetOf(terms.tokenIn);
    const { covering, needs } = this.coveringWithMerges(assetIn, terms.amountEntered, params.relay);
    const change = sum(covering.slice(0, MAX_MAIN_INPUTS)) - terms.amountEntered;
    const layout = layoutSwap(
      change > 0n || covering.length > MAX_MAIN_INPUTS,
      terms.recipients,
      terms.minOut,
    );
    const spend = planOf(covering, needs);
    // Every note that covers the amount stays out of the fee lane's reach, as swap() leaves its main inputs out.
    if (!params.relay?.inRoute) this.assertFeeNotes(params.relay, covering, spend.merges + 1);
    return {
      ...spend,
      amountIn: terms.amountIn,
      swapFee: terms.swapFee,
      inProof: layout.inProof,
      followUps: layout.followUps,
      followUpSends: Math.ceil(layout.followUps.length / PAYMENTS_PER_SEND),
      ownOut: layout.ownOut,
      change: change > 0n ? change : 0n,
    };
  }

  /**
   * A Private Swap in one transaction (ADR-0030 P5): the proof spends notes of tokenIn worth the amount entered E, the
   * pool keeps the 0.20% swap fee f = swapFeeOf(E) and sends E - f through the router, and the output comes back as
   * notes. The proof's output-asset notes hold exactly minOut: the in-proof recipients and this account's own note;
   * whatever the router pays above minOut becomes the surplus note the pool makes on chain from this account's P.
   * Recipients that do not fit are returned in `swap.followUps`, to be paid by `payFollowUps` once the swap is seen.
   */
  async swap(params: SwapParams): Promise<PreparedTransaction> {
    const terms = this.swapTerms(params);
    const assetIn = this.assetOf(terms.tokenIn);
    const inputs = this.selectNotes(assetIn, terms.amountEntered);
    const change = sum(inputs) - terms.amountEntered;
    const layout = layoutSwap(change > 0n, terms.recipients, terms.minOut);
    const { relay } = params;
    const direct =
      relay?.fromAmount && 'direct' in relay.fromAmount ? relay.fromAmount.direct : undefined;
    if (direct !== undefined && direct >= terms.amountIn) {
      throw new RangeError('the amount does not cover the relayer fee');
    }
    const outputs: OutputPlan[] = [
      ...(change > 0n ? [this.toSelf(change)] : []),
      ...(layout.ownOut > 0n ? [{ ...this.toSelf(layout.ownOut), asset: 'out' as const }] : []),
      ...layout.inProof.map((p) => ({ ...paymentOutput(p), asset: 'out' as const })),
    ];
    return this.build({
      kind: 'swap',
      assetId: assetIn,
      mainInputs: inputs,
      // The selectors are private, so the slot order shows nothing on chain; shuffling it keeps a recipient, who
      // learns its own slot, from learning which other slots hold change or other recipients.
      mainOutputs: shuffle([
        ...outputs,
        ...Array.from({ length: MAIN_OUTPUTS - outputs.length }, () => this.toSelf(0n)),
      ]),
      ext: {
        recipient: 0n,
        extAmount: -terms.amountIn,
        relayerFee: relay?.inRoute || direct !== undefined ? 0n : (relay?.relayerFee ?? 0n),
        refund: 0n,
        moorFee: terms.swapFee,
        token: this.dialect.toInt(terms.tokenIn),
        ...(direct !== undefined && { feeFromAmount: direct }),
      },
      submitter: relay?.submitter,
      ...(relay && direct !== undefined && { feeFromAmount: relay.relayerFee }),
      ...(relay?.inRoute ? { feeFromAmount: relay.relayerFee, feeInRoute: true } : {}),
      swap: {
        tokenIn: terms.tokenIn,
        tokenOut: terms.tokenOut,
        assetOut: this.assetOf(terms.tokenOut),
        amountEntered: terms.amountEntered,
        minOut: terms.minOut,
        path: terms.path,
        recipients: layout.inProof,
        followUps: layout.followUps,
      },
    });
  }

  /** Checks a swap's terms and derives the fee, amountIn and the router path. */
  private swapTerms(params: SwapParams) {
    assertAmount(params.amount);
    if (params.minOut <= 0n || params.minOut > MAX_VALUE) {
      throw new RangeError('minOut must be positive and below 2^128');
    }
    if ((params.relay as FeeLaneTerms | undefined)?.refund) {
      throw new RangeError('a swap pays no refund');
    }
    const tokenIn = this.dialect.address(params.tokenIn);
    const tokenOut = this.dialect.address(params.tokenOut);
    const routerIn = this.routerToken(tokenIn);
    const routerOut = this.routerToken(tokenOut);
    if (routerIn === routerOut) throw new RangeError('a swap needs two different tokens');
    const swapFee = swapFeeOf(params.amount);
    const amountIn = params.amount - swapFee;
    if (amountIn <= 0n) throw new RangeError('the amount does not cover the swap fee');
    const path = this.swapPath(params.route, routerIn, routerOut);
    return {
      tokenIn,
      tokenOut,
      amountEntered: params.amount,
      amountIn,
      swapFee,
      minOut: params.minOut,
      path,
      recipients: (params.recipients ?? []).map((p) => this.planPayment(p)),
    };
  }

  private swapPath(route: SwapParams['route'], tokenIn: Address, tokenOut: Address): Uint8Array {
    if ('call' in route) return encodeRoute(route.call);
    const tokens = [tokenIn, ...(route.via ?? []), tokenOut].map((t) => this.dialect.toInt(t));
    const { hops, fees } = route;
    if (!hops && !fees) throw new RangeError('a swap route needs its hops');
    return hops ? encodeSwapPath(tokens, hops) : encodeV3Path(tokens, fees!);
  }

  private routerToken(token: Address): Address {
    if (token !== zeroAddress) return token;
    const { wrappedNative } = this.options.pool;
    if (!wrappedNative)
      throw new Error('the pool context has no wrapped native coin for a native swap leg');
    return this.dialect.address(wrappedNative);
  }

  private planPayment(payment: Payment): PlannedPayment {
    assertAmount(payment.amount);
    return {
      to: this.recipientAddress(payment.to),
      amount: payment.amount,
      ...(payment.memo ? { memo: payment.memo } : {}),
    };
  }

  private recipientAddress(to: PaymentAddress | string): PaymentAddress {
    const { chain } = this.options.pool;
    const address = typeof to === 'string' ? decodeAddress(to, chain) : to;
    // An address decoded without an expected chain (or built for another one) would commit a note here that only the
    // recipient's keys for that other chain could open: the payment would be stranded.
    if (
      address.chain.chainFamily !== chain.chainFamily ||
      address.chain.chainId !== chain.chainId
    ) {
      throw new Error(
        `the address is for chain ${address.chain.chainId}, not the pool's chain ${chain.chainId}`,
      );
    }
    return address;
  }

  /**
   * Withdraws to an address of the pool's chain (on Solana in base58 or hex). `amount` is the amount entered E: it leaves the notes, the MOOR fee is 0.15% of it
   * (ADR-0019 R1, rounded as ADR-0025) and the recipient receives the rest. Through a relayer, the fee lane pays the
   * relayer fee and refund from a separate native-coin note, outside E and with no MOOR fee (ADR-0033); with
   * `relay.fromAmount` the relayer is paid out of what the recipient would get, and needs no such note. With
   * `associationSet`, it spends only notes, the fee note included, whose label the set holds, and the proof shows it
   * (ADR-0034 C8); InsufficientFundsError or FeeNoteError when such notes do not cover the amount or the fee.
   */
  async withdraw(params: {
    recipient: string;
    token: Address;
    amount: bigint;
    relay?: FeeLaneTerms;
    associationSet?: IncrementalMerkleTree;
    ahead?: BuildOptions['ahead'];
  }): Promise<PreparedTransaction> {
    return this.payOut({ ...params, recipient: this.recipientOf(params.recipient) });
  }

  private async payOut(params: {
    recipient: Address;
    token: Address;
    amount: bigint;
    relay?: FeeLaneTerms;
    associationSet?: IncrementalMerkleTree;
    /** What it starts, when `recipient` is the one-time key of a swap to another chain. */
    crossing?: NotedCrossing;
    ahead?: BuildOptions['ahead'];
  }): Promise<PreparedTransaction> {
    assertAmount(params.amount);
    const { recipient, crossing } = params;
    const token = this.dialect.address(params.token);
    const assetId = this.assetOf(token);
    const relayerFee = params.relay?.relayerFee ?? 0n;
    const refund = params.relay?.refund ?? 0n;
    const moorFee = moorFeeOf(params.amount);
    const paidOut = params.amount - moorFee;
    if (paidOut <= 0n) throw new RangeError('the amount does not cover the fees');
    const fromAmount = relayerFee > 0n ? params.relay?.fromAmount : undefined;
    if (fromAmount && refund > 0n) {
      throw new RangeError('a refund needs a native-coin note to pay it from');
    }
    const direct = fromAmount && 'direct' in fromAmount ? fromAmount.direct : undefined;
    if (direct !== undefined && direct >= paidOut) {
      throw new RangeError('the amount does not cover the relayer fee');
    }
    const forwarded = fromAmount && 'forwarder' in fromAmount ? fromAmount : undefined;
    const terms =
      forwarded &&
      newFeeTerms({
        source: forwarded,
        recipient,
        token,
        fee: relayerFee,
        paidOut,
      });
    const set = params.associationSet;
    if (set && set.depth !== ASSOC_TREE_DEPTH) {
      throw new RangeError(`an association set has depth ${ASSOC_TREE_DEPTH}`);
    }
    const inputs = this.selectNotes(assetId, params.amount, set);
    const account = forwarded && terms && feeAccountAddress(forwarded.forwarder, terms);
    const termMemos =
      forwarded &&
      terms &&
      withdrawalMemos({ forwarder: forwarded.forwarder.address, terms, paidOut });
    // Money at an address whose terms do not read back could be lost for good.
    if (termMemos && parseWithdrawalMemos(termMemos.map(padMemo))?.account !== account) {
      throw new Error('the terms of this withdrawal would not read back from its notes');
    }
    return this.build({
      kind: 'withdraw',
      assetId,
      mainInputs: inputs,
      mainOutputs: [this.toSelf(sum(inputs) - params.amount), this.toSelf(0n)],
      ext: {
        recipient: this.dialect.toInt(account ?? recipient),
        extAmount: -paidOut,
        relayerFee: fromAmount ? 0n : relayerFee,
        refund,
        moorFee,
        token: this.dialect.toInt(token),
        ...(direct !== undefined && { feeFromAmount: direct }),
      },
      submitter: params.relay?.submitter,
      ...(fromAmount && { feeFromAmount: relayerFee }),
      ...(terms && { terms }),
      ...(termMemos && { memos: termMemos }),
      ...(crossing && { crossing, memos: crossingMemos(crossing) }),
      ...(set ? { associationSet: set } : {}),
      ...(params.ahead && { ahead: params.ahead }),
    });
  }

  /**
   * Withdraws to the one-time address of an order for a token on Solana (ADR-0058). The order's terms name the relayer's
   * fee, the bridge's and the least that has to arrive, so nothing else pays for it.
   */
  async withdrawToSolana(params: {
    amount: bigint;
    orders: SolanaOrdersRef;
    /** Made for what this amount pays out: `newSolanaOrder`. */
    terms: SolanaOrderTerms;
    ahead?: BuildOptions['ahead'];
  }): Promise<PreparedTransaction> {
    assertAmount(params.amount);
    const { orders, terms, amount } = params;
    const moorFee = moorFeeOf(amount);
    const paidOut = amount - moorFee;
    const account = solanaOrderAddress(orders, terms);
    const memos = solanaOrderMemos(orders.address, terms);
    // As for a withdrawal's fee terms: money at an address whose terms do not read back could be lost for good.
    const noted = parseSolanaOrderMemos(memos.map(padMemo));
    const readBack = noted && solanaOrderTerms(noted, orders, this.options.keys.spending);
    if (!readBack || solanaOrderAddress(orders, readBack) !== account) {
      throw new Error('the terms of this order would not read back from its notes');
    }
    const assetId = this.assetOf(terms.token);
    const inputs = this.selectNotes(assetId, amount);
    return this.build({
      kind: 'withdraw',
      assetId,
      mainInputs: inputs,
      mainOutputs: [this.toSelf(sum(inputs) - amount), this.toSelf(0n)],
      ext: {
        recipient: this.dialect.toInt(account),
        extAmount: -paidOut,
        relayerFee: 0n,
        refund: 0n,
        moorFee,
        token: this.dialect.toInt(terms.token),
      },
      feeFromAmount: terms.fee,
      solanaOrder: { orders, terms },
      memos,
      ...(params.ahead && { ahead: params.ahead }),
    });
  }

  /**
   * Withdraws to the one-time account a swap to another chain starts from (ADR-0072). What the account does next is
   * signed apart from this. On an EVM chain it happens in the same transaction, so the relayer is paid there, with `fee`,
   * and a price that moves costs no second proof. On Solana it follows, and the withdrawal pays its relayer as any other.
   */
  async withdrawToCrossing(params: {
    token: Address;
    amount: bigint;
    crossing: NotedCrossing;
    /** What the account's first order pays whoever sends it, in the native coin. */
    fee?: bigint;
    relay?: FeeLaneTerms;
    ahead?: BuildOptions['ahead'];
  }): Promise<PreparedTransaction> {
    assertAmount(params.amount);
    const { amount, crossing, fee = 0n } = params;
    const { spending } = this.options.keys;
    if (this.options.pool.chain.chainFamily === CHAIN_FAMILY_SOLANA) {
      const { key } = crossingSolanaKey(spending, crossing.salt, 'departure');
      return this.payOut({ ...params, recipient: key });
    }
    const token = this.dialect.address(params.token);
    const moorFee = moorFeeOf(amount);
    const account = crossingAccount(crossing.contract, spending, crossing.salt, 'departure');
    const assetId = this.assetOf(token);
    const inputs = this.selectNotes(assetId, amount);
    return this.build({
      kind: 'withdraw',
      assetId,
      mainInputs: inputs,
      mainOutputs: [this.toSelf(sum(inputs) - amount), this.toSelf(0n)],
      ext: {
        recipient: this.dialect.toInt(account),
        extAmount: moorFee - amount,
        relayerFee: 0n,
        refund: 0n,
        moorFee,
        token: this.dialect.toInt(token),
      },
      feeFromAmount: fee,
      crossing,
      memos: crossingMemos(crossing),
      ...(params.ahead && { ahead: params.ahead }),
    });
  }

  private submitterOf(address: Address): bigint {
    if (this.options.pool.chain.chainFamily !== CHAIN_FAMILY_SOLANA) {
      throw new Error('only a pool on Solana takes a transaction of one submitter alone');
    }
    return this.dialect.toInt(address);
  }

  private recipientOf(text: string): Address {
    let recipient: Address;
    try {
      recipient = this.dialect.recipient(text);
    } catch (cause) {
      throw new Error('a withdrawal needs an address of this chain', { cause });
    }
    if (recipient === zeroAddress) throw new Error('a withdrawal needs a nonzero recipient');
    return recipient;
  }

  /**
   * How a send of `amount` would spend this account's notes. Throws InsufficientFundsError when they cannot cover it,
   * and FeeNoteError when a relayed send has no separate native-coin notes for its fee lane and that of its merges.
   */
  planSend(params: { token: Address; amount: bigint; relay?: FeeLaneTerms }): SpendPlan {
    assertAmount(params.amount);
    const { relay } = params;
    const ownFee = relay?.fromAmount && relay.relayerFee > 0n;
    const { covering, needs } = this.coveringWithMerges(
      this.assetOf(this.dialect.address(params.token)),
      params.amount + (ownFee ? feePartOf(relay.relayerFee, relay.fromAmount!) : 0n),
      relay,
    );
    const plan = planOf(covering, needs);
    this.assertFeeNotes(relay, covering, plan.merges + 1);
    return plan;
  }

  /**
   * As planSend, for a withdrawal of the amount entered. The relayer fee and refund come from the fee lane, outside the
   * amount (ADR-0033), so a relayed withdrawal also needs a native-coin note apart from the covering notes.
   */
  planWithdraw(params: {
    token: Address;
    amount: bigint;
    relay?: FeeLaneTerms;
    associationSet?: IncrementalMerkleTree;
  }): SpendPlan {
    assertAmount(params.amount);
    const set = params.associationSet;
    const { covering, needs } = this.coveringWithMerges(
      this.assetOf(this.dialect.address(params.token)),
      params.amount,
      params.relay,
      set,
    );
    const plan = planOf(covering, needs);
    this.assertFeeNotes(params.relay, covering, plan.merges + 1, set);
    return plan;
  }

  /**
   * The next merge toward a payment of `amount` (the plan's `needs`): the two smallest of the notes that cover it
   * become one note at a fresh address of this account. No MOOR fee (it is a send to self); its relayer is paid as on
   * any send, from the fee lane or out of the merged note. Submit it and sync the
   * scanner before the next step, since the merged note must be in the tree to be spent.
   */
  async merge(params: {
    token: Address;
    amount: bigint;
    relay?: FeeLaneTerms;
  }): Promise<PreparedTransaction> {
    assertAmount(params.amount);
    const token = this.dialect.address(params.token);
    const assetId = this.assetOf(token);
    const covering = this.covering(assetId, params.amount);
    if (covering.length <= MAX_MAIN_INPUTS) {
      throw new Error(`${covering.length} note(s) already cover the amount; nothing to merge`);
    }
    const inputs = covering.slice(-MAX_MAIN_INPUTS);
    const fee = this.sendFee(token, params.relay);
    const merged = sum(inputs) - fee.entered;
    if (merged <= 0n) {
      throw new InsufficientFundsError('the notes to merge are worth less than the relayer fee');
    }
    return this.build({
      kind: 'merge',
      assetId,
      mainInputs: inputs,
      mainOutputs: [this.toSelf(merged), this.toSelf(0n)],
      ...fee.plan,
      submitter: params.relay?.submitter,
    });
  }

  /**
   * The notes that cover `amount` and, when the relayer is paid out of these same notes, the fee of every merge they
   * need first. More fees can take one more note, hence one more merge, so it repeats until the two agree.
   */
  private coveringWithMerges(
    assetId: bigint,
    amount: bigint,
    relay: Pick<FeeLaneTerms, 'relayerFee' | 'fromAmount'> | undefined,
    set?: IncrementalMerkleTree,
  ): { covering: OwnedNote[]; needs: bigint } {
    const perMerge =
      relay?.fromAmount && relay.relayerFee > 0n
        ? feePartOf(relay.relayerFee, relay.fromAmount)
        : 0n;
    let needs = amount;
    for (;;) {
      const covering = this.covering(assetId, needs, set);
      const withMerges = amount + perMerge * BigInt(planOf(covering, needs).merges);
      if (withMerges <= needs) return { covering, needs };
      needs = withMerges;
    }
  }

  /**
   * Each of `transactions` relayed transactions pays its fee lane from one native-coin note outside the notes covering
   * the payment, as build() does, and gets the change back as a note the next one can spend; the last also pays the
   * refund. Every covering note is kept out, since merges may spend any of them first.
   */
  private assertFeeNotes(
    relay: FeeLaneTerms | undefined,
    covering: readonly OwnedNote[],
    transactions: number,
    set?: IncrementalMerkleTree,
  ): void {
    if (relay?.fromAmount) return;
    const relayerFee = relay?.relayerFee ?? 0n;
    const values = this.feeNotes(covering, set).map((n) => n.note.value);
    for (let left = transactions; left > 0; left--) {
      const out = relayerFee + (left === 1 ? (relay?.refund ?? 0n) : 0n);
      if (out === 0n) continue;
      const at = values.findIndex((value) => value >= out);
      if (at < 0) throw feeNoteError(out, set);
      values[at]! -= out;
      values.sort(ascending);
    }
  }

  /**
   * How many relayer fees of `relayerFee` the native-coin notes can pay one after another, leaving alone the notes
   * that cover a payment of `amount` of `token`.
   */
  feePaymentsBeside(params: { token: Address; amount: bigint; relayerFee: bigint }): number {
    if (params.relayerFee <= 0n) throw new RangeError('the relayer fee must be positive');
    const covering = this.covering(this.assetOf(params.token), params.amount);
    return this.feeNotes(covering).reduce(
      (count, n) => count + Number(n.note.value / params.relayerFee),
      0,
    );
  }

  private assetOf(token: Address): bigint {
    return token === zeroAddress
      ? this.options.pool.feeAsset
      : tokenAssetId(this.options.pool.chain, token);
  }

  private toSelf(value: bigint, memo?: Uint8Array): OutputPlan {
    return { value, recipient: newPaymentAddress(this.options.keys), ...(memo ? { memo } : {}) };
  }

  /**
   * Largest-first, at most two notes (the circuit's main lane has two inputs). Every candidate is this account's,
   * which is the one-key rule (ADR-0024 C1: one ask and one nk per proof); a balance spread over more notes needs
   * merges first (planSend, merge).
   */
  private selectNotes(assetId: bigint, amount: bigint, set?: IncrementalMerkleTree): OwnedNote[] {
    const chosen = this.covering(assetId, amount, set);
    if (chosen.length > MAX_MAIN_INPUTS) {
      throw new InsufficientFundsError(
        `the balance covers ${amount} only across ${chosen.length} notes; merge them first`,
      );
    }
    return chosen;
  }

  /**
   * The fewest notes, largest first, whose sum covers `amount`, taken from one deposit label when any label alone
   * covers it, so the new notes keep that label (ADR-0034 C3); otherwise from every label, which mixes them. With an
   * association set, only notes whose label the set holds count, and they must share one label, since a mixed label
   * is in no set. InsufficientFundsError when the notes that count do not cover it.
   */
  private covering(assetId: bigint, amount: bigint, set?: IncrementalMerkleTree): OwnedNote[] {
    const { keys } = this.options;
    const candidates = this.spendable()
      .filter((n) => n.note.assetId === assetId)
      .filter((n) => !set || set.indexOf(n.note.label) >= 0)
      .filter(
        (n) => n.note.owner === diversifiedOwner(keys.ownerKey, diversifierToField(n.diversifier)),
      )
      .sort((a, b) => (a.note.value === b.note.value ? 0 : a.note.value > b.note.value ? -1 : 1));
    const byLabel = new Map<bigint, OwnedNote[]>();
    for (const note of candidates) {
      byLabel.set(note.note.label, [...(byLabel.get(note.note.label) ?? []), note]);
    }
    let best: OwnedNote[] | undefined;
    for (const group of byLabel.values()) {
      const chosen = largestFirst(group, amount);
      if (chosen && (!best || chosen.length < best.length)) best = chosen;
    }
    const chosen = best ?? (set ? undefined : largestFirst(candidates, amount));
    if (!chosen) {
      throw new InsufficientFundsError(
        set
          ? `notes from one deposit in this set do not cover ${amount}`
          : `insufficient shielded balance: ${sum(candidates)} available, ${amount} needed`,
      );
    }
    return chosen;
  }

  private spendOf(owned: OwnedNote): SpendInput {
    return {
      note: owned.note,
      diversifier: diversifierToField(owned.diversifier),
      position: owned.position,
    };
  }

  /** A zero-value input slot: random rho and position, so its nullifier (offset by 2^32) links to nothing. */
  private dummySpend(assetId: bigint): SpendInput {
    const diversifier = diversifierToField(randomBytes(DIVERSIFIER_BYTES));
    return {
      note: dummyNote(
        this.options.keys.spending,
        diversifier,
        assetId,
        randomField(),
        randomBytes(32),
      ),
      diversifier,
      position: Number(bytesToBigIntLE(randomBytes(4))),
    };
  }

  private async build(plan: Plan): Promise<PreparedTransaction> {
    const { keys, pool, scanner, prover } = this.options;
    const { relayerFee, refund } = plan.ext;
    // The fee lane pays the relayer fee and refund with no MOOR fee on them (ADR-0033 F1).
    const feeLaneOut = relayerFee + refund;

    let feeInput: SpendInput;
    let feeOutput: OutputPlan;
    let feeSpend: OwnedNote[] = [];
    if (feeLaneOut === 0n) {
      feeInput = this.dummySpend(pool.feeAsset);
      feeOutput = this.toSelf(0n);
    } else {
      const note = this.selectFeeNote(feeLaneOut, plan.mainInputs, plan.associationSet);
      feeSpend = [note];
      feeInput = this.spendOf(note);
      feeOutput = this.toSelf(note.note.value - feeLaneOut);
    }

    const mainInputs = [
      ...plan.mainInputs.map((n) => this.spendOf(n)),
      ...Array.from({ length: MAX_MAIN_INPUTS - plan.mainInputs.length }, () =>
        this.dummySpend(plan.assetId),
      ),
    ] as [SpendInput, SpendInput];
    const spends = [...mainInputs, feeInput];

    // rho is fixed by the nullifiers, and the ciphertexts (hashed into ExtData, hence into the proof) need rho, so the
    // nullifiers are computed first, exactly as buildJoinSplit will.
    const nullifiers = spends.map((s) =>
      spendNullifier(pool.domain, keys.spending.nk, s.note, BigInt(s.position)),
    ) as [bigint, bigint, bigint];
    // Four main outputs in every transaction (ADR-0030 P3); the slots a plan does not use carry zero-value notes.
    if (plan.mainOutputs.length > MAIN_OUTPUTS)
      throw new Error('too many outputs for one transaction');
    const isPaid = (out: OutputPlan) => !isOwnAddress(keys, out.recipient);
    const paid = plan.mainOutputs.filter(isPaid);
    // The marks of a transaction that pays one other account say it is in the first slot (marks.ts).
    const mainOutputPlans = [
      ...(paid.length === 1
        ? [...paid, ...plan.mainOutputs.filter((out) => out !== paid[0])]
        : plan.mainOutputs),
      ...Array.from({ length: MAIN_OUTPUTS - plan.mainOutputs.length }, () => this.toSelf(0n)),
    ];
    const outputPlans = [...mainOutputPlans, feeOutput].map((out, j) => {
      const memo = plan.memos?.[j];
      return memo ? { ...out, memo } : out;
    });
    const assetOut = plan.swap?.assetOut ?? 0n;
    // The labels the circuit gives the outputs (ADR-0034 C3): computed here too, since each ciphertext carries its
    // note's label and the ciphertext hashes go into ExtData before the proof. A deposit's secret makes its label
    // impossible to recompute from public data.
    const depositSecret = randomField();
    const mainLabel = mainOutputLabel(
      // As in the circuit, only real (non-zero) inputs pass a label on.
      plan.mainInputs.filter((n) => n.note.value > 0n).map((n) => n.note.label),
      plan.ext.extAmount > 0n,
      depositLabel(pool.domain, nullifiers[0], depositSecret),
    );
    const outputs: Note[] = outputPlans.map((out, j) => ({
      value: out.value,
      assetId:
        j === FEE_OUTPUT_SLOT ? pool.feeAsset : out.asset === 'out' ? assetOut : plan.assetId,
      owner: out.recipient.ownerD,
      rho: outputRho(nullifiers, j),
      rseed: randomBytes(32),
      label: j === FEE_OUTPUT_SLOT ? feeInput.note.label : mainLabel,
    }));
    const sealed = outputs.map((note, j) =>
      sealNote({
        note,
        recipient: outputPlans[j]!.recipient,
        domain: pool.domain,
        ovk: keys.ovk,
        ...(outputPlans[j]!.memo ? { memo: outputPlans[j]!.memo } : {}),
      }),
    );
    const marked = { ovk: keys.ovk, nullifier: nullifiers[0] };
    const paidSlots = mainOutputPlans.flatMap((out, j) => (isPaid(out) ? [j] : []));
    const isPublic = plan.kind === 'deposit' || plan.kind === 'withdraw';
    const kind = markKindOf(isPublic, paidSlots, marked);
    const ciphertexts = withMarks(sealed, { ...marked, kind });

    const swap = plan.swap && this.surplus(plan.swap, nullifiers, mainLabel);

    const relayed = plan.ext.relayerFee > 0n || plan.feeFromAmount !== undefined;
    const ext: ExtData = {
      ...plan.ext,
      relayer: plan.submitter ? this.submitterOf(plan.submitter) : 0n,
      deadline: this.deadline(plan.validFor ?? (relayed ? RELAYED_SECONDS : SELF_SENT_SECONDS)),
      ciphertextHashes: ciphertexts.map(ciphertextHash) as unknown as ExtData['ciphertextHashes'],
      swapDataHash: swap ? this.dialect.swapDataHash(swap.data) : 0n,
    };
    const publicAmount = signedPublicAmount(ext);
    const mainNotes = outputs.slice(0, FEE_OUTPUT_SLOT);
    checkBalance(
      mainInputs.map((s) => s.note.value),
      publicAmount,
      mainNotes.filter((_, j) => mainOutputPlans[j]!.asset !== 'out').map((n) => n.value),
      'main lane',
    );
    const publicAmountOut = plan.swap?.minOut ?? 0n;
    checkBalance(
      [],
      publicAmountOut,
      mainNotes.filter((_, j) => mainOutputPlans[j]!.asset === 'out').map((n) => n.value),
      'output asset',
    );
    checkBalance([feeInput.note.value], -feeLaneOut, [outputs[FEE_OUTPUT_SLOT]!.value], 'fee lane');

    const witness = buildJoinSplit({
      domain: pool.domain,
      tree: plan.root === undefined ? scanner.tree : treeWithRoot(plan.root),
      key: keys.spending,
      assetId: plan.assetId,
      assetOut,
      feeAsset: pool.feeAsset,
      mainInputs,
      feeInput,
      mainOutputs: mainNotes.map((note, j) => ({
        ...outputSpec(note),
        asset: mainOutputPlans[j]!.asset ?? 'in',
      })) as unknown as JoinSplitRequest['mainOutputs'],
      feeOutput: outputSpec(outputs[FEE_OUTPUT_SLOT]!),
      publicAmount,
      publicAsset: publicAmount === 0n ? 0n : plan.assetId,
      publicAmountOut,
      publicAssetOut: publicAmountOut === 0n ? 0n : assetOut,
      relayerFee,
      refund,
      extDataHash: this.dialect.extDataHash(ext),
      depositSecret,
      association: plan.associationSet && {
        tree: plan.associationSet,
        mainPosition: Math.max(plan.associationSet.indexOf(mainLabel), 0),
        feePosition: Math.max(plan.associationSet.indexOf(feeInput.note.label), 0),
      },
      surplus: swap?.owner,
    });
    witness.nullifiers.forEach((nf, i) => {
      if (nf !== nullifiers[i]) throw new Error('nullifier mismatch with the witness builder');
    });
    if (witness.mainLabel !== mainLabel || (swap && witness.surplusP !== swap.data.surplusP)) {
      throw new Error('label mismatch with the witness builder');
    }
    const assocRoot = witness.publicSignals[PUBLIC_INPUTS.indexOf('assocRoot')]!;

    const { proof, publicSignals } = await prover.prove(witness.input, plan.ahead);
    if (publicSignals.join() !== witness.publicSignals.join()) {
      throw new Error('the prover returned other public signals than the witness');
    }
    const data = this.dialect.encode({
      proof,
      root: witness.publicSignals[0]!,
      nullifiers: witness.nullifiers,
      commitments: witness.commitments,
      assocRoot,
      ext,
      ciphertexts,
      ...(swap && { swap }),
    });

    const token = this.dialect.fromInt(ext.token);
    const isDeposit = plan.kind === 'deposit';
    const tx: PreparedTransaction = {
      kind: plan.kind,
      to: pool.address,
      data,
      value: isDeposit && token === zeroAddress ? ext.extAmount : 0n,
      ...(isDeposit && token !== zeroAddress ? { approval: { token, amount: ext.extAmount } } : {}),
      extData: ext,
      nullifiers: witness.nullifiers,
      commitments: witness.commitments,
      spends: [...plan.mainInputs, ...feeSpend],
      fees: { moorFee: ext.moorFee, relayerFee: relayerFee + (plan.feeFromAmount ?? 0n), refund },
      assocRoot,
      ...(plan.terms ? { terms: plan.terms } : {}),
      ...(plan.solanaOrder ? { solanaOrder: plan.solanaOrder } : {}),
      ...(plan.crossing ? { crossing: plan.crossing } : {}),
      ...(plan.feeInRoute ? { feeInRoute: true } : {}),
      ...(plan.swap &&
        swap && {
          swap: {
            data: swap.data,
            surplusCiphertext: swap.surplusCiphertext,
            tokenIn: plan.swap.tokenIn,
            tokenOut: plan.swap.tokenOut,
            amountEntered: plan.swap.amountEntered,
            amountIn: -ext.extAmount,
            swapFee: ext.moorFee,
            minOut: plan.swap.minOut,
            recipients: plan.swap.recipients,
            followUps: plan.swap.followUps,
          },
        }),
    };
    if (!plan.ahead) this.take(tx);
    return tx;
  }

  /**
   * The surplus note's owner part and ciphertext, made before the swap (proposal 5.2): rho_s is the rho of output
   * index 5, rcm_s comes from a fresh rseed, and P_s = H(note-owner; owner, rho_s, rcm_s, label) goes into SwapData,
   * with the main outputs' label. The circuit binds P_s to that rho_s and label (ADR-0034), and the pool finishes the
   * note with the surplus it measures.
   */
  private surplus(terms: SwapTerms, nullifiers: readonly [bigint, bigint, bigint], label: bigint) {
    const { keys, pool } = this.options;
    const recipient = newPaymentAddress(keys);
    const rho = outputRho(nullifiers, SURPLUS_OUTPUT_INDEX);
    const rseed = randomBytes(32);
    const surplusCiphertext = encryptSurplusNote({
      note: { assetId: terms.assetOut, owner: recipient.ownerD, rho, rseed, label },
      recipient,
      domain: pool.domain,
      ovk: keys.ovk,
    });
    const data: SwapData = {
      tokenOut: this.dialect.toInt(terms.tokenOut),
      minOut: terms.minOut,
      path: terms.path,
      surplusP: noteOwnerCommitment(recipient.ownerD, rho, noteRcm(rseed, rho), label),
      surplusCiphertextHash: ciphertextHash(surplusCiphertext),
    };
    return { data, surplusCiphertext, owner: { owner: recipient.ownerD, rseed } };
  }

  /**
   * Takes the notes of a transaction built ahead, right before it is sent. False when another transaction has spent or
   * taken one of them since: it can no longer go, and has to be built again.
   */
  hold(tx: PreparedTransaction): boolean {
    const free = new Set(this.spendable().map((n) => n.nullifier));
    if (!tx.spends.every((n) => free.has(n.nullifier))) return false;
    this.take(tx);
    return true;
  }

  private take(tx: PreparedTransaction): void {
    for (const note of tx.spends) this.pending.set(note.nullifier, tx.extData.deadline);
    this.holdsChanged();
  }

  /** Frees the notes of a transaction that was never submitted, or whose submission failed. */
  release(tx: PreparedTransaction): void {
    for (const note of tx.spends) this.pending.delete(note.nullifier);
    this.holdsChanged();
  }

  /** Nullifier -> deadline of every note held by a transaction still waiting to be seen spent or to expire. */
  get holds(): Holds {
    return new Map(this.pending);
  }

  /** The scanner's unspent notes minus those held by a transaction still waiting to be seen or to expire. */
  private spendable(): OwnedNote[] {
    const now = this.now();
    const known = this.options.scanner.notes({ includeSpent: true });
    const spent = new Set(known.filter((n) => n.spent).map((n) => n.nullifier));
    let changed = false;
    for (const [nf, deadline] of this.pending) {
      // Spent notes no longer need holding: the scanner already leaves them out. One it does not know may be a note it
      // has yet to find, while a long history is being read.
      if (deadline < now || spent.has(nf)) {
        this.pending.delete(nf);
        changed = true;
      }
    }
    if (changed) this.holdsChanged();
    return this.options.scanner.notes().filter((n) => !this.pending.has(n.nullifier));
  }

  private holdsChanged(): void {
    this.options.onHoldsChange?.(this.holds);
  }

  /** How long a withdrawal made now for a relayer would be good. */
  relayedUntil(): bigint {
    return this.deadline(RELAYED_SECONDS);
  }

  private deadline(seconds: bigint): bigint {
    const { validFor } = this.options;
    if (validFor !== undefined) return this.now() + validFor;
    const latest = this.now() + seconds;
    return latest - (latest % DEADLINE_STEP);
  }

  private now(): bigint {
    return this.options.now?.() ?? BigInt(Math.floor(Date.now() / 1000));
  }

  /**
   * One native note for the fee lane, not already a main-lane input; the smallest that covers it. With an association
   * set, only a note whose label the set holds, since the proof checks the fee lane's label too.
   */
  private selectFeeNote(
    amount: bigint,
    used: readonly OwnedNote[],
    set?: IncrementalMerkleTree,
  ): OwnedNote {
    const fit = this.feeNotes(used, set).find((n) => n.note.value >= amount);
    if (fit === undefined) throw feeNoteError(amount, set);
    return fit;
  }

  /** The native-coin notes a fee lane may spend beside `used`, smallest first. */
  private feeNotes(used: readonly OwnedNote[], set?: IncrementalMerkleTree): OwnedNote[] {
    return this.spendable()
      .filter(
        (n) =>
          n.note.assetId === this.options.pool.feeAsset &&
          !used.includes(n) &&
          (!set || set.indexOf(n.note.label) >= 0),
      )
      .sort((a, b) => ascending(a.note.value, b.note.value));
  }
}

const ascending = (a: bigint, b: bigint) => (a === b ? 0 : a < b ? -1 : 1);

const feeNoteError = (amount: bigint, set?: IncrementalMerkleTree) =>
  new FeeNoteError(
    set
      ? `no single native-coin note from a deposit in this set covers the fee lane's ${amount} wei`
      : `no single native-coin note covers the fee lane's ${amount} wei`,
    amount,
  );

/** The fewest of `notes` (already largest first) whose sum covers `amount`, or undefined if all of them do not. */
/** Deposits alone, for an account whose pool is not scanned yet: they spend nothing, so all they need is a root. */
export function depositBuilder(
  options: Omit<TransactionBuilderOptions, 'scanner' | 'holds' | 'onHoldsChange'>,
) {
  const unscanned = (): never => {
    throw new Error('the pool is not scanned yet');
  };
  const scanner = {
    get tree() {
      return unscanned();
    },
    notes: unscanned,
  };
  const builder = new TransactionBuilder({ ...options, scanner });
  return (params: Parameters<TransactionBuilder['deposit']>[0] & { root: bigint }) =>
    builder.deposit(params);
}

function largestFirst(notes: readonly OwnedNote[], amount: bigint): OwnedNote[] | undefined {
  const chosen: OwnedNote[] = [];
  for (const note of notes) {
    if (sum(chosen) >= amount) break;
    chosen.push(note);
  }
  return sum(chosen) >= amount ? chosen : undefined;
}

function planOf(covering: readonly OwnedNote[], needs: bigint): SpendPlan {
  return {
    needs,
    notes: covering.length,
    merges: Math.max(0, covering.length - MAX_MAIN_INPUTS),
    mixesLabels: mixesLabels(covering),
  };
}

/** Whether spending these notes together merges more than one deposit label. */
function mixesLabels(notes: readonly OwnedNote[]): boolean {
  return new Set(notes.map((n) => n.note.label)).size > 1;
}

/**
 * Option A slots (proposal 5.3, ADR-0030 P3 and P4). Four main outputs: the input-asset change, if any, takes one;
 * the rest may hold output-asset notes. This account always keeps its own output-asset note in the proof, holding
 * minOut minus the in-proof recipients, except when that is zero and two or more recipients are paid, so no single
 * in-proof note's value equals the public minOut. Recipients that do not fit are paid by follow-up sends from that own
 * note, in the order entered.
 */
function layoutSwap(hasChange: boolean, recipients: readonly PlannedPayment[], minOut: bigint) {
  const total = recipients.reduce((t, p) => t + p.amount, 0n);
  if (total > minOut) {
    throw new RangeError(`the recipients get ${total} in all, more than minOut (${minOut})`);
  }
  if (recipients.length === 1 && total === minOut) {
    // Its amount would equal the public minOut. Lower it, or add another recipient.
    throw new RangeError(
      'a single recipient cannot receive all of minOut: its amount would be public',
    );
  }
  const outSlots = MAIN_OUTPUTS - (hasChange ? 1 : 0);
  const needsOwn = total < minOut || recipients.length < 2;
  const fitsAll = recipients.length + (needsOwn ? 1 : 0) <= outSlots;
  const inProof = fitsAll ? recipients : recipients.slice(0, outSlots - 1);
  const followUps = fitsAll ? [] : recipients.slice(outSlots - 1);
  const ownOut = minOut - inProof.reduce((t, p) => t + p.amount, 0n);
  return { inProof, followUps, ownOut };
}

function paymentOutput(payment: PlannedPayment): OutputPlan {
  return {
    value: payment.amount,
    recipient: payment.to,
    ...(payment.memo ? { memo: payment.memo } : {}),
  };
}

/** Fisher-Yates over 32-bit draws; with at most four slots the modulo bias is below 2^-29. */
function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Number(bytesToBigIntLE(randomBytes(4)) % BigInt(i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function outputSpec(note: Note) {
  return { value: note.value, owner: note.owner, rseed: note.rseed };
}

function sum(notes: readonly OwnedNote[]): bigint {
  return notes.reduce((total, n) => total + n.note.value, 0n);
}

function checkBalance(
  inputs: bigint[],
  publicAmount: bigint,
  outputs: bigint[],
  lane: string,
): void {
  const total = inputs.reduce((a, b) => a + b, 0n) + publicAmount;
  if (
    total !== outputs.reduce((a, b) => a + b, 0n) ||
    outputs.some((v) => v < 0n || !isFieldElement(v))
  ) {
    throw new Error(`the ${lane} does not balance`);
  }
}

function assertAmount(amount: bigint): void {
  if (amount <= 0n || amount >= 1n << 128n)
    throw new RangeError('the amount must be positive and below 2^128');
}
