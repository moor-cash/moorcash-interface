import {
  feeAccountAbi,
  moorRelayFeesAbi,
  moorPoolAbi,
  moorRelayAbi,
  moorRelayersAbi,
  moorSolanaOrdersAbi,
  solanaOrderAccountAbi,
  moorAccountsAbi,
} from '@moor/contracts';
import {
  BaseError,
  decodeErrorResult,
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  isAddressEqual,
  maxUint256,
} from 'viem';
import type { Address, Hex, PublicClient } from 'viem';

import { feeTermsJson } from './fee-terms';
import { solanaOrderJson } from './solana-orders';
import { sentTogether } from './together';
import type { AccountRun, FeeLaneTerms, PreparedTransaction } from './tx';

/** Key of the native coin in a relayer's fee document (the registry convention the app reads). */
export const NATIVE_FEE_KEY = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

/** Version of the relayer HTTP API this client speaks (moor-relayer docs/api.md). */
export const RELAY_API_VERSION = 'v1';

/**
 * One active relayer as the app resolves it from RelayerRegistry: its address, the URL it registered, and its fee
 * document (`GET {url}/fees`), chain id -> lowercase token address -> fee in base units.
 */
export interface RelayerListing {
  address: Address;
  url: string;
  feeByChain: Readonly<Record<string, Readonly<Record<string, bigint>>>>;
}

export interface RankedRelayer {
  relayer: RelayerListing;
  /** What it is paid, in wei of the pool chain's native coin. */
  fee: bigint;
}

/**
 * Relayers that quote the native coin on `chainId`, cheapest first. The relayer fee is always paid in the native coin
 * (ADR-0022 D8), so a relayer that quotes only tokens for this chain cannot be used. A quote is the least a relayer
 * takes: with a common `price`, one that asks for less is paid the price all the same (ADR-0067). Equal fees keep the
 * input order.
 */
export function rankRelayers(
  relayers: readonly RelayerListing[],
  chainId: number,
  { maxFee, price = 0n }: { maxFee?: bigint | undefined; price?: bigint | undefined } = {},
): RankedRelayer[] {
  return relayers
    .flatMap((relayer) => {
      const quote = relayer.feeByChain[String(chainId)]?.[NATIVE_FEE_KEY];
      if (quote === undefined || quote < 0n) return [];
      const fee = quote > price ? quote : price;
      return maxFee !== undefined && fee > maxFee ? [] : [{ relayer, fee }];
    })
    .sort((a, b) => (a.fee === b.fee ? 0 : a.fee < b.fee ? -1 : 1));
}

/** A uniform integer in [0, bound), for any bound of at least 1. */
export type RandomBelow = (bound: bigint) => bigint;

/**
 * `RandomBelow` from crypto.getRandomValues: draws as many random bits as the bound has and rejects values at or above
 * it, so every result is equally likely (each draw is accepted with probability above 1/2).
 */
export const secureRandomBelow: RandomBelow = (bound) => {
  if (bound < 1n) throw new RangeError(`cannot draw a number below ${bound}`);
  const bits = (bound - 1n).toString(2).length;
  const bytes = new Uint8Array(Math.ceil(bits / 8));
  const topMask = 0xff >> (bytes.length * 8 - bits);
  for (;;) {
    globalThis.crypto.getRandomValues(bytes);
    bytes[0]! &= topMask;
    let value = 0n;
    for (const byte of bytes) value = (value << 8n) | BigInt(byte);
    if (value < bound) return value;
  }
};

/**
 * The highest fee in the price band: `floor(cheapest * 12 / 10)`. Fees are whole wei, so `fee <= bandCeiling(c)` is
 * exactly `10 * fee <= 12 * c`: at most 1.2 times the cheapest quote, the bound included (ADR-0028).
 */
export function bandCeiling(cheapest: bigint): bigint {
  return (cheapest * 12n) / 10n;
}

function draw(randomBelow: RandomBelow, bound: bigint): bigint {
  const value = randomBelow(bound);
  if (typeof value !== 'bigint' || value < 0n || value >= bound) {
    throw new RangeError(`randomBelow(${bound}) returned ${String(value)}`);
  }
  return value;
}

/** Every order equally likely. */
function shuffle<T>(items: readonly T[], randomBelow: RandomBelow): T[] {
  const left = [...items];
  const drawn: T[] = [];
  while (left.length > 1) {
    drawn.push(...left.splice(Number(draw(randomBelow, BigInt(left.length))), 1));
  }
  return [...drawn, ...left];
}

/**
 * The order in which to try relayers (ADR-0067). With the common price known, those that take it are drawn evenly and
 * the ones asking for more follow from the lowest fee up. Without it, those within 1.2 times the cheapest fee are drawn
 * evenly first. Equal fees are in random order everywhere, and neither stake nor a lower fee brings more work.
 * A fresh draw per transaction, so no wallet is pinned to one relayer.
 */
export function orderRelayers(
  ranked: readonly RankedRelayer[],
  {
    price,
    randomBelow = secureRandomBelow,
  }: { price?: bigint | undefined; randomBelow?: RandomBelow | undefined } = {},
): RankedRelayer[] {
  if (ranked.length === 0) return [];
  const cheapest = ranked.reduce((low, { fee }) => (fee < low ? fee : low), ranked[0]!.fee);
  const firstUpTo = price ?? bandCeiling(cheapest);
  const place = ({ fee }: RankedRelayer) => (fee <= firstUpTo ? 0n : fee);
  return shuffle(ranked, randomBelow).sort((a, b) => {
    const [x, y] = [place(a), place(b)];
    return x === y ? 0 : x < y ? -1 : 1;
  });
}

/** What the app shows the user before a failover relayer may charge more than the fee they accepted. */
export interface FeeIncrease {
  /** The fee the user accepted: the first relayer's fee, or the last increase they confirmed. */
  previousFee: bigint;
  newFee: bigint;
  relayer: RelayerListing;
}

export type RelayStatus = 'pending' | 'submitted' | 'confirmed' | 'failed';

/**
 * Error codes of the relayer API (docs/api.md in moor-relayer), plus the client's own: `timeout`, `network`,
 * `unknown`, `unknown_outcome` (the notes were spent by a version whose relayer never answered) and
 * `fee_increase_declined` (the next relayer charges more than the user accepted and they did not confirm it).
 */
export type RelayErrorCode =
  | 'bad_request'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'unsupported_chain'
  | 'unsupported_pool'
  | 'relayer_must_be_zero'
  | 'unsupported_transaction'
  | 'fee_too_low'
  | 'deadline_too_soon'
  | 'ciphertext_mismatch'
  | 'simulation_failed'
  | 'conflict'
  | 'rate_limited'
  | 'gas_price_too_high'
  | 'insufficient_relayer_balance'
  | 'paused'
  | 'unavailable'
  | 'not_found'
  | 'internal'
  | 'reverted'
  | 'dropped'
  | 'timeout'
  | 'network'
  | 'unknown'
  | 'unknown_outcome'
  | 'fee_increase_declined';

export class RelayError extends Error {
  override name = 'RelayError';
  constructor(
    readonly code: RelayErrorCode,
    message: string,
    /** For `simulation_failed` and `reverted`: the Pool's custom error name when it could be decoded. */
    readonly reason?: string,
    /** For `fee_too_low`: the fee the relayer asks for now. */
    readonly requiredFee?: bigint,
  ) {
    super(message);
  }
}

export type RelayProgress =
  | { type: 'preparing'; relayer: RelayerListing; fee: bigint; attempt: number }
  | { type: 'sending'; relayer: RelayerListing; fee: bigint; attempt: number }
  /** It has taken the transaction, and sends it after the ones before it. */
  | { type: 'queued'; relayer: RelayerListing; id: string }
  | { type: 'submitted'; relayer: RelayerListing; id: string; txHash: Hex }
  | { type: 'confirmed'; relayer: RelayerListing; id: string; txHash: Hex }
  /** It has too much to do right now and is asked again in a moment. */
  | { type: 'busy'; relayer: RelayerListing; error: RelayError }
  | { type: 'failover'; relayer: RelayerListing; error: RelayError };

/** The pool, read through the app's own RPC. A relayer's word is never taken for what happened on chain. */
export interface PoolReader {
  /** True when every nullifier is marked spent (Pool.isSpent). */
  isSpent(nullifiers: readonly bigint[]): Promise<boolean>;
  /**
   * Optional dry run of the transaction before any relayer sees it; throws a RelayError when the pool would revert.
   * Without it, a transaction the pool refuses is tried on every relayer before the client gives up. `relayer` is the
   * one about to be asked: a transaction that pays its relayer out of the amount runs as that relayer would send it.
   */
  simulate?(tx: PreparedTransaction, relayer: RelayerListing): Promise<void>;
}

export interface RelayClientOptions {
  relayers: readonly RelayerListing[];
  chainId: number;
  /** Checks outcomes on chain: a relayer that claims success is believed only once the nullifiers are spent. */
  pool: PoolReader;
  /** The pool's maxRelayerFee; relayers quoting more are skipped, since the pool would refuse their fee. */
  maxRelayerFee?: bigint;
  /** What every relayer that takes it is paid on this chain now, in wei; without it each is paid its own quote. */
  price?: bigint;
  /** Allows plain http to localhost and 127.0.0.1, for local development. Off by default: https only. */
  allowHttp?: boolean;
  /** How long a relayer has to accept a transaction (the POST answer). Default 8 s. */
  ackTimeoutMs?: number;
  /** How long a relayer has to get an accepted transaction on chain before the next one is tried. Default 120 s. */
  confirmTimeoutMs?: number;
  pollIntervalMs?: number;
  /** How long to wait before each new try with a busy relayer once nobody else is left; about 40 s in all. */
  busyPausesMs?: readonly number[];
  /** Per status request; default 5 s. */
  requestTimeoutMs?: number;
  /** Relayers to try at most, in the order of `orderRelayers`; default all of them. */
  maxAttempts?: number;
  /**
   * Asked before failing over to a relayer whose fee is above the fee the user accepted (the first relayer's fee, or
   * the last increase confirmed here). Resolve true to go on at the new fee. Without it, or when it resolves false,
   * the client stops with `fee_increase_declined`. An equal or lower fee never asks.
   */
  confirmFeeIncrease?: (increase: FeeIncrease) => Promise<boolean>;
  /** Source of randomness for picking relayers; default `secureRandomBelow`. Tests inject a fixed one. */
  randomBelow?: RandomBelow;
  onProgress?: (event: RelayProgress) => void;
  fetch?: typeof fetch;
}

export interface RelayRequest {
  /**
   * Builds and proves the transaction for these relay terms, e.g. `(relay) => builder.send({ ...params, relay })`. One
   * with an order of a one-time account is asked for again for each relayer, whose address the order names.
   */
  prepare(terms: FeeLaneTerms, relayer: RelayerListing): Promise<PreparedTransaction>;
  /** Frees the notes of a prepared transaction that will not be used (TransactionBuilder.release). */
  release?(tx: PreparedTransaction): void;
}

export interface RelayResult {
  relayer: RelayerListing;
  id: string;
  /** As the relayer reported it. That the transaction landed is checked on chain through its nullifiers. */
  txHash: Hex;
  tx: PreparedTransaction;
}

interface Attempt {
  relayer: RelayerListing;
  tx: PreparedTransaction;
  /** It never answered, so it may have the transaction. */
  silent?: boolean;
  /** Set once the relayer accepted the transaction. */
  ack?: Ack;
}

/** Without a hash the transaction is in line at the relayer, and was not sent yet. */
interface Ack {
  id: string;
  txHash?: Hex;
}

/** A relayer that had taken the transaction says that it did not send it after all: the same as a no at once. */
class NotSentError extends RelayError {
  constructor({ code, message, reason, requiredFee }: RelayError) {
    super(code, message, reason, requiredFee);
  }
}

/**
 * Sends a private send or withdrawal through one relayer at a time, drawn evenly among those that take the common
 * price, and then from the lowest fee up (`orderRelayers`). A failover relayer that charges more than the fee the user
 * accepted is used only after `confirmFeeIncrease` says yes. One that refuses because gas has risen is asked again
 * after all the others, at the fee it names and under the same question. A relayer that does not accept the
 * transaction within `ackTimeoutMs`, answers with any error, or does not get it on chain within `confirmTimeoutMs`, is
 * dropped for the next one: a relayer cannot end the attempt, only the client's own checks can. Success is read from
 * the pool (the nullifiers are spent), never from a relayer's status.
 *
 * The relayer fee is bound in the proof, so the transaction is proved again when the next relayer's fee differs and
 * the same one is resent when it does not. A relayer that was given a version may still submit it later, so every new
 * version must spend at least one note of each earlier one: then at most one version can land. When proving again
 * picks other notes (a new incoming note changed the selection), the client stops with `conflict` instead.
 */
export class RelayClient {
  private readonly fetch: typeof fetch;

  constructor(private readonly options: RelayClientOptions) {
    this.fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  /** The relayers this client would try, in order. Each call is a new draw. */
  candidates(): RankedRelayer[] {
    const { relayers, chainId, maxRelayerFee: maxFee, price, randomBelow } = this.options;
    const ordered = orderRelayers(rankRelayers(relayers, chainId, { maxFee, price }), {
      price,
      randomBelow,
    });
    return ordered.slice(0, this.options.maxAttempts ?? ordered.length);
  }

  /**
   * `order` is a draw from `candidates()`, for an app that shows the first relayer's fee before the user accepts it;
   * by default the client draws one itself. The first relayer's fee is the accepted fee either way.
   */
  async submit(
    request: RelayRequest,
    order: readonly RankedRelayer[] = this.candidates(),
  ): Promise<RelayResult> {
    const candidates = [...order];
    if (candidates.length === 0) {
      throw new RelayError(
        'unsupported_chain',
        `no relayer quotes the native coin on chain ${this.options.chainId}`,
      );
    }
    const attempts: Attempt[] = [];
    let tx: PreparedTransaction | undefined;
    let last: RelayError | undefined;
    // Once a relayer may hold the transaction its notes stay reserved: it could still land.
    let maybeSent = false;
    /** Handed over and turned down. A relayer whose node failed under it can have sent it before it said no. */
    const turnedDown = new Set<PreparedTransaction>();
    let acceptedFee = candidates[0]!.fee;
    const pauses = [...(this.options.busyPausesMs ?? BUSY_PAUSES_MS)];
    for (const [index, { relayer, fee }] of candidates.entries()) {
      const attempt = index + 1;
      if (fee > acceptedFee) {
        await this.failIfLanded(turnedDown);
        const confirmed = await this.confirmIncrease({
          previousFee: acceptedFee,
          newFee: fee,
          relayer,
        });
        if (!confirmed) {
          if (maybeSent) {
            const landed = await this.landed(attempts);
            if (landed) return landed;
          }
          await this.failIfLanded(turnedDown);
          if (tx && !maybeSent) request.release?.(tx);
          throw new RelayError(
            'fee_increase_declined',
            `the next relayer charges ${fee}, more than the accepted ${acceptedFee}`,
          );
        }
        acceptedFee = fee;
      }
      const isOthers = tx?.run && !isAddressEqual(tx.run.feeTo, relayer.address);
      if (tx === undefined || tx.fees.relayerFee !== fee || isOthers) {
        this.emit({ type: 'preparing', relayer, fee, attempt });
        await this.failIfLanded(turnedDown);
        // Freed so that proving again can pick the same notes; checkSameNotes makes sure it did.
        if (tx) request.release?.(tx);
        const next = await request
          .prepare({ relayerFee: fee }, relayer)
          .catch(async (error: unknown) => {
            await this.failIfLanded(turnedDown);
            throw error;
          });
        try {
          checkPrepared(next, fee);
          checkSameNotes(next, attempts);
        } catch (error) {
          request.release?.(next);
          throw error;
        }
        tx = next;
      }
      // Nobody has seen it yet, so a refusal that would meet every relayer ends the attempt before any of them does.
      if (attempts.length === 0) {
        try {
          // Found out before it is handed over, a dead relayer costs nothing: afterwards the notes would stay held.
          const [answers] = await Promise.all([
            this.answers(relayer),
            this.options.pool.simulate?.(tx, relayer),
          ]);
          // A lost connection silences the relayer and the nodes alike, and only the nodes are waited for.
          if (!answers && !(await this.answers(relayer))) {
            last = new RelayError('network', 'the relayer does not answer');
            this.emit({ type: 'failover', relayer, error: last });
            continue;
          }
        } catch (error) {
          if (error instanceof RelayError && RELAYER_FAULTS.has(error.reason ?? '')) {
            last = error;
            this.emit({ type: 'failover', relayer, error });
            continue;
          }
          if (saysSpent(error)) await this.failIfLanded(turnedDown, LANDED_LOOKS);
          request.release?.(tx);
          throw error;
        }
      }
      const current: Attempt = { relayer, tx };
      attempts.push(current);
      try {
        this.emit({ type: 'sending', relayer, fee, attempt });
        current.ack = await this.post(relayer, tx);
        maybeSent = true;
        const txHash = await this.awaitConfirmation(relayer, current.ack, tx);
        this.emit({ type: 'confirmed', relayer, id: current.ack.id, txHash });
        return { relayer, id: current.ack.id, txHash, tx };
      } catch (error) {
        const relayError = asRelayError(error);
        if (relayError instanceof NotSentError) {
          delete current.ack;
          maybeSent = attempts.some((a) => a.ack || a.silent);
        }
        // No answer is not a no: the relayer may have the transaction and send it.
        current.silent = !current.ack && isSilence(relayError);
        if (current.silent) maybeSent = true;
        const looks = saysSpent(relayError) ? LANDED_LOOKS : 1;
        if (maybeSent) {
          const landed = await this.landed(attempts, looks);
          if (landed) return landed;
        } else if (looks > 1) {
          await this.failIfLanded(turnedDown, looks);
        }
        turnedDown.add(tx);
        last = relayError;
        const pause =
          BUSY.has(relayError.code) && !maybeSent && attempt === candidates.length
            ? pauses.shift()
            : undefined;
        if (pause !== undefined) {
          // Nobody holds the transaction, so the next try starts over with it.
          attempts.pop();
          this.emit({ type: 'busy', relayer, error: relayError });
          await sleep(spread(pause));
          await this.failIfLanded(turnedDown);
          candidates.push({ relayer, fee });
          continue;
        }
        this.emit({ type: 'failover', relayer, error: relayError });
        const raised = this.raisedFee(relayError, fee);
        const askedBefore = attempts.filter((a) => a.relayer === relayer).length > 1;
        if (raised !== undefined && !askedBefore) candidates.push({ relayer, fee: raised });
      }
    }
    if (attempts.some((a) => a.silent)) {
      const answer = await this.askSilent(attempts);
      if ('txHash' in answer) return answer;
      last = answer;
    }
    if (tx && !attempts.some((a) => a.silent || a.ack)) {
      await this.failIfLanded(turnedDown);
      request.release?.(tx);
    }
    throw last ?? new RelayError('unknown', 'no relayer accepted the transaction');
  }

  /**
   * Once nobody is left to try, hands the relayers that never answered the same transaction again. One that has it
   * answers with the job it already runs, so it is not sent twice, and a no means it was never sent, unless it came
   * without a look at the transaction. The error is `unknown_outcome` while any of them has not said.
   */
  private async askSilent(attempts: readonly Attempt[]): Promise<RelayResult | RelayError> {
    let last: RelayError | undefined;
    for (const attempt of attempts) {
      for (let tries = 0; attempt.silent && tries < SILENT_RETRIES; tries++) {
        await sleep(this.options.pollIntervalMs ?? 1_000);
        try {
          attempt.ack = await this.post(attempt.relayer, attempt.tx);
          attempt.silent = false;
          const txHash = await this.awaitConfirmation(attempt.relayer, attempt.ack, attempt.tx);
          return { relayer: attempt.relayer, id: attempt.ack.id, txHash, tx: attempt.tx };
        } catch (error) {
          last = asRelayError(error);
          if (last instanceof NotSentError) delete attempt.ack;
          attempt.silent = !attempt.ack && (isSilence(last) || isUnread(last));
        }
      }
    }
    const landed = await this.landed(attempts);
    if (landed) return landed;
    if (last && !attempts.some((a) => a.silent)) return last;
    return new RelayError('unknown_outcome', 'a silent relayer may still send the transaction');
  }

  /** Whether the relayer answers at all, whatever it says. An error page of the server in front of it is no answer. */
  private async answers(relayer: RelayerListing): Promise<boolean> {
    try {
      const url = endpoint(relayer.url, '/health', this.options.allowHttp);
      const timeout = this.options.requestTimeoutMs ?? 5_000;
      const response = await this.request(url, { method: 'GET' }, timeout);
      return response.status < 500 || isHealth(await readJson(response));
    } catch {
      return false;
    }
  }

  /** The higher fee a relayer asks for in place of `fee`, unless the pool would refuse it. */
  private raisedFee({ code, requiredFee }: RelayError, fee: bigint): bigint | undefined {
    if (code !== 'fee_too_low' || requiredFee === undefined || requiredFee <= fee) return undefined;
    const { maxRelayerFee } = this.options;
    return maxRelayerFee === undefined || requiredFee <= maxRelayerFee ? requiredFee : undefined;
  }

  private emit(event: RelayProgress): void {
    this.options.onProgress?.(event);
  }

  /** A callback that throws counts as a no: the client then stops the same way. */
  private async confirmIncrease(increase: FeeIncrease): Promise<boolean> {
    const ask = this.options.confirmFeeIncrease;
    if (!ask) return false;
    try {
      return (await ask(increase)) === true;
    } catch {
      return false;
    }
  }

  /** True when this exact version landed. Its dummy inputs have nullifiers no other version shares. */
  private async spent(tx: PreparedTransaction): Promise<boolean> {
    try {
      return await this.options.pool.isSpent(tx.nullifiers);
    } catch {
      return false;
    }
  }

  private async post(relayer: RelayerListing, tx: PreparedTransaction): Promise<Ack> {
    const path = endpoint(relayer.url, `/${RELAY_API_VERSION}/relay`, this.options.allowHttp);
    // With many in front of it, a relayer that knows this gives the transaction a place in line instead of a no.
    const url = `${path}?queue=1`;
    const body = JSON.stringify(relayRequest(this.options.chainId, tx));
    const response = await this.request(
      url,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body },
      this.options.ackTimeoutMs ?? 8_000,
    );
    const json = await readJson(response);
    if (!response.ok) throw errorFrom(response.status, json);
    if (isRecord(json) && typeof json.id === 'string') {
      if (isHash(json.txHash)) return { id: json.id, txHash: json.txHash };
      if (json.queued === true) return { id: json.id };
    }
    // Taken in, by the look of it, so this must not read as a no.
    throw new RelayError('network', 'the relayer answered without an id and transaction hash');
  }

  private async status(relayer: RelayerListing, id: string) {
    const response = await this.request(
      endpoint(
        relayer.url,
        `/${RELAY_API_VERSION}/status/${encodeURIComponent(id)}`,
        this.options.allowHttp,
      ),
      { method: 'GET' },
      this.options.requestTimeoutMs ?? 5_000,
    );
    const json = await readJson(response);
    if (!response.ok) throw errorFrom(response.status, json);
    if (!isRecord(json) || !isStatus(json.status)) {
      throw new RelayError('unknown', 'the relayer answered with an unknown status');
    }
    const code: RelayErrorCode | undefined =
      json.code === 'reverted' || json.code === 'dropped' ? json.code : undefined;
    return {
      status: json.status,
      txHash: isHash(json.txHash) ? json.txHash : undefined,
      reason: typeof json.reason === 'string' ? json.reason : undefined,
      code,
      refusal: isRecord(json.error) ? errorFrom(response.status, json) : undefined,
    };
  }

  /**
   * Polls the relayer until it reports the transaction confirmed and the pool shows its nullifiers spent. A relayer
   * that reports `failed` is dropped at once; one that never gets it on chain is dropped at the deadline. The time in
   * line before it does not count. `ack` is kept up to date.
   */
  private async awaitConfirmation(
    relayer: RelayerListing,
    ack: Ack,
    tx: PreparedTransaction,
  ): Promise<Hex> {
    const confirmMs = this.options.confirmTimeoutMs ?? 120_000;
    let deadline = Date.now() + confirmMs;
    const slow = this.options.pollIntervalMs ?? 1_000;
    const isOut = () => {
      if (ack.txHash) this.emit({ type: 'submitted', relayer, id: ack.id, txHash: ack.txHash });
      else this.emit({ type: 'queued', relayer, id: ack.id });
    };
    isOut();
    let places = 1;
    for (let asked = 1; ; asked++) {
      // A status request that fails is retried until the deadline; the transaction may still confirm.
      const status = await this.status(relayer, ack.id).catch((error: unknown) =>
        // Started again, it has forgotten whom it had in line.
        !ack.txHash && places < MOST_PLACES && asRelayError(error).code === 'not_found'
          ? 'forgotten'
          : undefined,
      );
      if (status === 'forgotten') {
        places++;
        try {
          Object.assign(ack, await this.post(relayer, tx));
        } catch (error) {
          const refusal = asRelayError(error);
          throw isSilence(refusal) ? refusal : new NotSentError(refusal);
        }
        if (ack.txHash) isOut();
        deadline = Date.now() + confirmMs;
        continue;
      }
      if (!ack.txHash && status) {
        deadline = Date.now() + confirmMs;
        if (status.refusal) throw new NotSentError(status.refusal);
        if (status.txHash) {
          ack.txHash = status.txHash;
          isOut();
        }
      }
      if (status?.status === 'confirmed' && ack.txHash && (await this.spent(tx))) {
        return status.txHash ?? ack.txHash;
      }
      if (status?.status === 'failed') {
        throw new RelayError(
          status.code ?? 'reverted',
          'the relayer reports the transaction failed',
          status.reason,
        );
      }
      if (Date.now() >= deadline) {
        if (ack.txHash && (await this.spent(tx))) return ack.txHash;
        throw new RelayError(
          'unknown',
          'the transaction did not show up on chain in time',
          'unverified',
        );
      }
      await sleep(asked <= QUICK_POLLS ? Math.min(QUICK_POLL_MS, slow) : slow);
    }
  }

  /**
   * After a failure, while a relayer may still hold an earlier version: did one of them land after all? A version whose
   * answer was lost has no known hash, so its relayer is asked for it. Where that stays silent, the client reports
   * `unknown_outcome` and the app rescans instead of offering a retry.
   */
  private async landed(attempts: readonly Attempt[], looks = 1): Promise<RelayResult | undefined> {
    const version = await this.findLanded(new Set(attempts.map((a) => a.tx)), looks);
    if (!version) return undefined;
    // An order signed again for another relayer goes with the same notes, and it says nothing which of the two ran.
    const landed = attempts.filter(({ tx }) =>
      tx.nullifiers.every((n) => version.nullifiers.includes(n)),
    );
    for (const { relayer, ack, tx } of landed) {
      if (ack?.txHash) return { relayer, id: ack.id, txHash: ack.txHash, tx };
    }
    // Whoever sent it still knows its hash, and answers the same transaction with the job it had.
    for (const { relayer, tx } of landed.filter((a) => a.silent || a.ack)) {
      const ack = await this.post(relayer, tx).catch(() => undefined);
      if (ack?.txHash) return { relayer, id: ack.id, txHash: ack.txHash, tx };
    }
    throw wentThrough();
  }

  private async failIfLanded(versions: ReadonlySet<PreparedTransaction>, looks = 1): Promise<void> {
    if (await this.findLanded(versions, looks)) throw wentThrough();
  }

  /** `looks` more than one where someone else saw it land: the node read here can be some blocks behind theirs. */
  private async findLanded(
    versions: ReadonlySet<PreparedTransaction>,
    looks: number,
  ): Promise<PreparedTransaction | undefined> {
    if (versions.size === 0) return undefined;
    for (let look = 1; ; look++) {
      for (const version of versions) if (await this.spent(version)) return version;
      if (look === looks) return undefined;
      await sleep(this.options.pollIntervalMs ?? 1_000);
    }
  }

  private async request(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await this.fetch(url, {
        ...init,
        signal: controller.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        cache: 'no-store',
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new RelayError('timeout', `the relayer did not answer within ${timeoutMs} ms`);
      }
      throw new RelayError('network', error instanceof Error ? error.message : 'request failed');
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Whether this transaction pays its relayer out of its own amount, which only the relay router can carry out. */
function needsRouter(tx: PreparedTransaction): boolean {
  return tx.terms !== undefined || tx.feeInRoute === true;
}

/**
 * The relay router call a relayer sends for `tx`, refusing any fee below the one agreed. How much of its stake it lets
 * the relay burn is the relayer's own affair, so this sets no limit on that.
 */
export function relayRouterCalldata(tx: PreparedTransaction): Hex {
  const limits = [tx.fees.relayerFee, maxUint256] as const;
  const { functionName, args } = decodeFunctionData({ abi: moorPoolAbi, data: tx.data });
  if (functionName === 'swap') {
    return encodeFunctionData({
      abi: moorRelayAbi,
      functionName,
      args: [...args, ...limits],
    });
  }
  if (functionName !== 'transact') {
    throw new Error('the calldata is not a Pool.transact or Pool.swap call');
  }
  return tx.terms
    ? encodeFunctionData({
        abi: moorRelayAbi,
        functionName: 'withdraw',
        args: [...args, tx.terms, ...limits],
      })
    : encodeFunctionData({ abi: moorRelayAbi, functionName, args: [...args, ...limits] });
}

/** The call a relayer sends for a withdrawal that ends on Solana: MoorSolanaOrders withdraws and places its order. */
export function solanaOrderCalldata(tx: PreparedTransaction): Hex {
  const { functionName, args } = decodeFunctionData({ abi: moorPoolAbi, data: tx.data });
  if (functionName !== 'transact' || !tx.solanaOrder) {
    throw new Error('the calldata is not a withdrawal to Solana');
  }
  return encodeFunctionData({
    abi: moorSolanaOrdersAbi,
    functionName: 'relay',
    args: [...args, tx.solanaOrder.terms, tx.fees.relayerFee],
  });
}

/**
 * A PoolReader on a viem client: `isSpent` reads Pool.isSpent, `simulate` runs the call with eth_call and names the
 * custom error when the node returns revert data. `router` is the registry's RelayRouter: a transaction that pays its
 * relayer out of the amount is run through it, from the relayer's own address, since the pool alone would not show
 * whether the fee arrives.
 */
export function poolReader(
  client: Pick<PublicClient, 'readContract' | 'call'>,
  pool: Address,
  router?: Address,
): PoolReader {
  return {
    async isSpent(nullifiers) {
      const spent = await Promise.all(
        nullifiers.map((n) =>
          client.readContract({
            address: pool,
            abi: moorPoolAbi,
            functionName: 'isSpent',
            args: [n],
          }),
        ),
      );
      return spent.every(Boolean);
    },
    async simulate(tx, relayer) {
      const viaRouter = needsRouter(tx);
      if (viaRouter && !router) {
        throw new Error('a fee out of the amount needs the relay router');
      }
      const { solanaOrder, run } = tx;
      try {
        await client.call(
          run
            ? { account: relayer.address, ...runCall(tx, run) }
            : solanaOrder
              ? {
                  account: relayer.address,
                  to: solanaOrder.orders.address,
                  data: solanaOrderCalldata(tx),
                }
              : viaRouter
                ? { account: relayer.address, to: router!, data: relayRouterCalldata(tx) }
                : { to: tx.to, data: tx.data },
        );
      } catch (error) {
        const reason = revertReason(error);
        throw new RelayError(
          'simulation_failed',
          reason ? `the pool would revert with ${reason}` : 'the pool would revert',
          reason,
        );
      }
    },
  };
}

/** What a relayer sends for a transaction with an order: the order alone where that makes the deposit, or both as one. */
export const runCall = (tx: PreparedTransaction, { contract, data }: AccountRun) =>
  tx.kind === 'deposit' ? { to: contract, data } : sentTogether([tx, { to: contract, data }]);

/** Errors of every contract a relayed transaction can revert in, each name once. */
const REVERT_ABI = [
  ...moorPoolAbi,
  ...moorRelayAbi,
  ...moorRelayFeesAbi,
  ...feeAccountAbi,
  ...moorRelayersAbi,
  ...moorSolanaOrdersAbi,
  ...solanaOrderAccountAbi,
  ...moorAccountsAbi,
].filter((item) => item.type === 'error');

/** Reverts that say something about the relayer asked and nothing about the transaction: the next one may send it. */
const RELAYER_FAULTS: ReadonlySet<string> = new Set(['InsufficientStake', 'ForwardFailed']);

function revertReason(error: unknown): string | undefined {
  if (!(error instanceof BaseError)) return undefined;
  const found = error.walk((e) => typeof (e as { data?: unknown }).data === 'string');
  const data = (found as { data?: Hex } | null)?.data;
  if (!data || data === '0x') return undefined;
  try {
    return decodeErrorResult({ abi: REVERT_ABI, data }).errorName;
  } catch {
    return undefined;
  }
}

/**
 * The POST /v1/relay body: the Pool.transact arguments, numbers as decimal strings. A Private Swap adds the two
 * arguments Pool.swap takes beyond them, `swapData` and `surplusCiphertext`; a withdrawal or send that pays its
 * relayer out of the amount adds `terms` (ADR-0049), one that ends on Solana adds `solanaOrder` (ADR-0058), and one that
 * starts a swap to another chain adds `run` (ADR-0072).
 */
export function relayBody(chainId: number, tx: PreparedTransaction) {
  const run = tx.run && { contract: tx.run.contract, data: tx.run.data };
  const { functionName, args } = decodeFunctionData({ abi: moorPoolAbi, data: tx.data });
  if (functionName !== 'transact' && functionName !== 'swap') {
    throw new Error('the calldata is not a Pool.transact or Pool.swap call');
  }
  const [txn, ext] = args as unknown as [
    {
      proof: Hex;
      root: bigint;
      nullifiers: readonly bigint[];
      commitments: readonly bigint[];
      assocRoot: bigint;
    },
    {
      recipient: Address;
      relayer: Address;
      extAmount: bigint;
      relayerFee: bigint;
      refund: bigint;
      moorFee: bigint;
      deadline: bigint;
      token: Address;
      ciphertextHashes: readonly Hex[];
      swapDataHash: Hex;
    },
  ];
  const body = {
    chainId,
    pool: getAddress(tx.to),
    transaction: {
      proof: txn.proof,
      root: txn.root.toString(),
      nullifiers: txn.nullifiers.map(String),
      commitments: txn.commitments.map(String),
      assocRoot: txn.assocRoot.toString(),
    },
    extData: {
      recipient: ext.recipient,
      relayer: ext.relayer,
      extAmount: ext.extAmount.toString(),
      relayerFee: ext.relayerFee.toString(),
      refund: ext.refund.toString(),
      moorFee: ext.moorFee.toString(),
      deadline: ext.deadline.toString(),
      token: ext.token,
      ciphertextHashes: [...ext.ciphertextHashes],
      swapDataHash: ext.swapDataHash,
    },
  };
  if (functionName === 'transact') {
    const [, , ciphertexts] = args;
    return {
      ...body,
      ciphertexts: [...ciphertexts],
      ...(tx.terms ? { terms: feeTermsJson(tx.terms) } : {}),
      ...(run && { run }),
      ...(tx.solanaOrder
        ? {
            solanaOrder: {
              contract: tx.solanaOrder.orders.address,
              terms: solanaOrderJson(tx.solanaOrder.terms),
            },
          }
        : {}),
    };
  }
  const [, , swapData, ciphertexts, surplusCiphertext] = args;
  return {
    ...body,
    ciphertexts: [...ciphertexts],
    swapData: {
      tokenOut: swapData.tokenOut,
      minOut: swapData.minOut.toString(),
      path: swapData.path,
      surplusP: swapData.surplusP.toString(),
      surplusCiphertextHash: swapData.surplusCiphertextHash,
    },
    surplusCiphertext,
  };
}

/** The same for whatever a relayer takes: a deposit a one-time account makes is that account's order, and nothing else. */
export const relayRequest = (chainId: number, tx: PreparedTransaction) =>
  tx.run && tx.kind === 'deposit'
    ? { chainId, run: { contract: tx.run.contract, data: tx.run.data } }
    : relayBody(chainId, tx);

function checkPrepared(tx: PreparedTransaction, fee: bigint): void {
  // A one-time account deposits by its own order, which is what the relayer sends.
  const byAccount = tx.run && tx.kind === 'deposit';
  if (!byAccount && (tx.kind === 'deposit' || tx.value !== 0n || tx.approval)) {
    throw new Error(
      "a deposit is sent from the user's own wallet; relayers only take sends, withdrawals and swaps",
    );
  }
  if (tx.fees.relayerFee !== fee) {
    throw new Error(`prepare() built a relayer fee of ${tx.fees.relayerFee} instead of ${fee}`);
  }
  if (tx.extData.relayer !== 0n) throw new Error('ExtData.relayer must be zero');
}

/**
 * A new version must spend at least one note of every version a relayer was given, so that only one of them can
 * land. Without this, proving again after a new incoming note could spend other notes and pay the recipient twice.
 */
function checkSameNotes(tx: PreparedTransaction, attempts: readonly Attempt[]): void {
  // A deposit spends none: the money is at its account once, for whichever order runs first.
  if (tx.run && tx.kind === 'deposit') return;
  for (const { tx: earlier } of attempts) {
    if (!earlier.nullifiers.some((n) => tx.nullifiers.includes(n))) {
      throw new RelayError(
        'conflict',
        'proving again picked other notes than a transaction a relayer may still submit; wait until its deadline passes',
      );
    }
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/**
 * `{url}` joined with an API path, keeping any path the relayer registered. https only, no credentials; plain http
 * only to localhost or 127.0.0.1 and only when `allowHttp` is set.
 */
export function endpoint(base: string, path: string, allowHttp = false): string {
  const url = new URL(base);
  const secure =
    url.protocol === 'https:' ||
    (url.protocol === 'http:' && allowHttp && LOCAL_HOSTS.has(url.hostname));
  if (!secure || url.username || url.password) {
    throw new RelayError(
      'bad_request',
      'a relayer URL must be https without credentials (http only to localhost, when allowed)',
    );
  }
  url.search = '';
  url.hash = '';
  url.pathname = `${trimTrailingSlashes(url.pathname)}${path}`;
  return url.toString();
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return undefined;
  }
}

/** What a relayer says at /health, in good shape or not. */
function isHealth(json: unknown): boolean {
  return isRecord(json) && (typeof json.status === 'string' || isRecord(json.error));
}

/**
 * A relayer names a code in every refusal. A server error without one comes from the server in front of it, which may
 * have passed the request on before it lost the answer: that counts as silence.
 */
export function errorFrom(status: number, json: unknown): RelayError {
  const error = isRecord(json) && isRecord(json.error) ? json.error : undefined;
  const code =
    typeof error?.code === 'string'
      ? (error.code as RelayErrorCode)
      : status >= 500
        ? 'network'
        : 'unknown';
  const message =
    typeof error?.message === 'string' ? error.message : `the relayer answered HTTP ${status}`;
  const reason = typeof error?.reason === 'string' ? error.reason : undefined;
  const { requiredFee } = error ?? {};
  const required =
    typeof requiredFee === 'string' && /^[0-9]{1,39}$/.test(requiredFee)
      ? BigInt(requiredFee)
      : undefined;
  return new RelayError(code, message, reason, required);
}

const wentThrough = () =>
  new RelayError(
    'unknown_outcome',
    'the transaction went through, but the relayer that sent it never said so; rescan to see it',
    'NullifierAlreadySpent',
  );
const saysSpent = (e: unknown) => e instanceof RelayError && e.reason === 'NullifierAlreadySpent';
const LANDED_LOOKS = 4;

const SILENT_RETRIES = 2;
/** How many times a transaction is put in line at one relayer that forgets it. */
const MOST_PLACES = 5;
/** Refusals that say something about the moment and nothing about the transaction. */
const BUSY: ReadonlySet<RelayErrorCode> = new Set(['unavailable', 'rate_limited']);
const BUSY_PAUSES_MS = [1_500, 3_000, 6_000, 12_000, 18_000];
/** Up to a third off or on, so that everyone a busy relayer turned away does not come back at once. */
const spread = (ms: number) => ms * (2 / 3 + (Math.random() * 2) / 3);
/** Most chains confirm within a second or two, so the first questions come close together. */
const QUICK_POLLS = 12;
const QUICK_POLL_MS = 250;

function isSilence({ code }: RelayError): boolean {
  return code === 'timeout' || code === 'network';
}

/**
 * These answers come before the relayer reads the request, or from the server in front of it (`unknown`), so they say
 * nothing about a transaction the relayer already has.
 */
function isUnread({ code }: RelayError): boolean {
  return code === 'rate_limited' || code === 'paused' || code === 'unknown';
}

function asRelayError(error: unknown): RelayError {
  if (error instanceof RelayError) return error;
  return new RelayError('unknown', error instanceof Error ? error.message : String(error));
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isHash(value: unknown): value is Hex {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value);
}

export function isStatus(value: unknown): value is RelayStatus {
  return (
    value === 'pending' || value === 'submitted' || value === 'confirmed' || value === 'failed'
  );
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Drops trailing slashes with a linear scan (a `/\/+$/` regex is quadratic on long runs of slashes). */
function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}
