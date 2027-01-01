import { base58, base64 } from '@scure/base';

import type { SolanaAddress } from './address';
import { fromBase58, toBase58 } from './address';
import { fromLongBase58 } from './base58';
import { accountKeys, signersOf, firstSignature } from './message';

/** How sure the network has to be of what it answers: about half a second for either. */
export type Commitment = 'processed' | 'confirmed' | 'finalized';

export class SolanaRpcError extends Error {
  override name = 'SolanaRpcError';

  constructor(
    message: string,
    readonly code?: number,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

/** No node answered, or not with anything usable: worth asking again. */
export class SolanaNodeError extends Error {
  override name = 'SolanaNodeError';
}

export interface AccountInfo {
  lamports: bigint;
  owner: SolanaAddress;
  data: Uint8Array;
  /** The slot the node read it at, where it says so. */
  slot?: bigint;
}

export interface SignatureInfo {
  signature: string;
  slot: number;
  err: unknown;
  blockTime?: number | null;
}

export interface InnerInstruction {
  program: SolanaAddress;
  readonly data: Uint8Array;
}

export interface TransactionInfo {
  slot: number;
  blockTime?: number | null;
  err: unknown;
  fee: bigint;
  signers: SolanaAddress[];
  /** The calls programs made, in order. */
  inner: InnerInstruction[];
}

export interface SignatureStatus {
  slot: number;
  err: unknown;
  confirmationStatus: Commitment;
}

export interface SolanaRpc {
  call<T>(method: string, params: readonly unknown[]): Promise<T>;
  slot(): Promise<bigint>;
  blockhash(): Promise<{ blockhash: Uint8Array; lastValidBlockHeight: bigint }>;
  blockHeight(): Promise<bigint>;
  genesisHash(): Promise<string>;
  balance(address: SolanaAddress): Promise<bigint>;
  account(
    address: SolanaAddress,
    slice?: { offset: number; length: number },
  ): Promise<AccountInfo | null>;
  accounts(addresses: readonly SolanaAddress[]): Promise<(AccountInfo | null)[]>;
  rent(bytes: number): Promise<bigint>;
  /** Every token balance of a wallet, by mint, one token program at a time. */
  tokenBalances(
    owner: SolanaAddress,
    tokenProgram: SolanaAddress,
  ): Promise<Map<SolanaAddress, bigint>>;
  signatures(
    address: SolanaAddress,
    options?: { until?: string; before?: string; limit?: number },
  ): Promise<SignatureInfo[]>;
  transaction(signature: string): Promise<TransactionInfo | null>;
  send(transaction: Uint8Array): Promise<string>;
  statuses(signatures: readonly string[]): Promise<(SignatureStatus | null)[]>;
  /** Whether a spare node is being asked, which may be some blocks behind the first. */
  onSpare(): boolean;
}

interface WireAccount {
  lamports: number;
  owner: string;
  data: [string, string];
}

interface WireTransaction {
  slot: number;
  blockTime?: number | null;
  transaction: [string, string];
  meta: {
    err: unknown;
    fee: number;
    innerInstructions?: { instructions: { programIdIndex: number; data: string }[] }[] | null;
    loadedAddresses?: { writable: string[]; readonly: string[] };
  } | null;
}

/** The network allows 100. The free nodes that answer fastest allow 10, and take three seconds to say so. */
const ACCOUNTS_AT_ONCE = 10;

/** Answers to the question itself, such as a transaction that fails. Any other error is the node's own. */
const ANSWERS = new Set([-32002, -32003, -32006, -32013, -32015]);
/** Parameters it does not take. About a transaction that is so for every node, about the rest it is a limit of its own. */
const INVALID_PARAMS = -32602;
const isAnswer = (method: string, { code }: SolanaRpcError) =>
  code === INVALID_PARAMS ? method === 'sendTransaction' : ANSWERS.has(code!);

const failureOf = (error: SolanaRpcError) =>
  (error.data as { err?: unknown } | null | undefined)?.err;
/** A node this far behind says so about a transaction that another one takes. */
const isBehind = (error: SolanaRpcError) => failureOf(error) === 'BlockhashNotFound';
const isKnownAlready = (error: SolanaRpcError) => failureOf(error) === 'AlreadyProcessed';

export interface SolanaRpcOptions {
  fetch?: typeof fetch;
  commitment?: Commitment;
  timeoutMs?: number;
  /** How long a node has to itself before the next one is asked too. */
  patienceMs?: number;
  /** How long the first node is left alone after it refused. */
  spareMs?: number;
}

/**
 * Nodes over JSON-RPC, with just the calls the pool needs. The first one is asked, and the next ones when it refuses
 * or stays silent; every answer that matters is checked against the pool's own hash, so any of them will do.
 */
export function solanaRpc(
  urls: string | readonly string[],
  options: SolanaRpcOptions = {},
): SolanaRpc {
  const {
    commitment = 'confirmed',
    timeoutMs = 15_000,
    patienceMs = 2_500,
    spareMs = 30_000,
  } = options;
  const nodes = typeof urls === 'string' ? [urls] : urls;
  const ask = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

  let current = 0;
  let spareUntil = 0;
  const first = () => (Date.now() < spareUntil ? current : 0);

  async function askNode<T>(url: string, method: string, params: readonly unknown[]): Promise<T> {
    let body: { result?: T; error?: { message?: string; code?: number; data?: unknown } };
    try {
      const response = await ask(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      body = (await response.json()) as typeof body;
    } catch (cause) {
      throw new SolanaNodeError(`${method}: the node did not answer`, { cause });
    }
    if (body.error) {
      throw new SolanaRpcError(body.error.message ?? method, body.error.code, body.error.data);
    }
    if (!('result' in body)) throw new SolanaNodeError(`${method}: the node gave no result`);
    return body.result;
  }

  /** `lost` hears of every node that may have taken the question without its answer getting here. */
  function call<T>(method: string, params: readonly unknown[], lost?: () => void): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = first();
      let asked = 0;
      let failed = 0;
      let behind: SolanaRpcError | undefined;
      let notTaken = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const askNext = () => {
        clearTimeout(timer);
        if (asked === nodes.length) return;
        const node = (start + asked++) % nodes.length;
        if (asked < nodes.length) {
          timer = setTimeout(() => {
            lost?.();
            askNext();
          }, patienceMs);
        }
        askNode<T>(nodes[node]!, method, params).then(
          (result) => {
            clearTimeout(timer);
            if (node !== first()) {
              current = node;
              spareUntil = node === 0 ? 0 : Date.now() + spareMs;
            }
            resolve(result);
          },
          (error: SolanaRpcError | SolanaNodeError) => {
            if (error instanceof SolanaRpcError) {
              if (isBehind(error)) behind = error;
              else if (isAnswer(method, error)) {
                clearTimeout(timer);
                return reject(error);
              } else if (error.code === INVALID_PARAMS) notTaken++;
            } else {
              lost?.();
            }
            // What not one of them takes is wrong in itself, and asking again changes nothing.
            if (++failed === nodes.length)
              reject(
                notTaken === nodes.length
                  ? error
                  : (behind ?? new SolanaNodeError(`${method}: no node answers`, { cause: error })),
              );
            else if (failed === asked) askNext();
          },
        );
      };
      askNext();
    });
  }

  const accountOf = (value: WireAccount | null, slot?: number): AccountInfo | null =>
    value && {
      lamports: BigInt(value.lamports),
      owner: fromBase58(value.owner),
      data: base64.decode(value.data[0]),
      ...(slot !== undefined && { slot: BigInt(slot) }),
    };

  return {
    call,
    slot: async () => BigInt(await call<number>('getSlot', [{ commitment }])),
    async blockhash() {
      const { value } = await call<{ value: { blockhash: string; lastValidBlockHeight: number } }>(
        'getLatestBlockhash',
        [{ commitment }],
      );
      return {
        blockhash: base58.decode(value.blockhash),
        lastValidBlockHeight: BigInt(value.lastValidBlockHeight),
      };
    },
    blockHeight: async () => BigInt(await call<number>('getBlockHeight', [{ commitment }])),
    genesisHash: () => call<string>('getGenesisHash', []),
    async balance(address) {
      const { value } = await call<{ value: number }>('getBalance', [
        toBase58(address),
        { commitment },
      ]);
      return BigInt(value);
    },
    async account(address, slice) {
      const { context, value } = await call<{
        context?: { slot: number };
        value: WireAccount | null;
      }>('getAccountInfo', [
        toBase58(address),
        { commitment, encoding: 'base64', ...(slice && { dataSlice: slice }) },
      ]);
      return accountOf(value, context?.slot);
    },
    async accounts(addresses) {
      // At the same time, so that the parts are of the same block or nearly so.
      const starts = Array.from(
        { length: Math.ceil(addresses.length / ACCOUNTS_AT_ONCE) },
        (_, i) => i * ACCOUNTS_AT_ONCE,
      );
      const parts = await Promise.all(
        starts.map(async (start) => {
          const { value } = await call<{ value: (WireAccount | null)[] }>('getMultipleAccounts', [
            addresses.slice(start, start + ACCOUNTS_AT_ONCE).map(toBase58),
            { commitment, encoding: 'base64' },
          ]);
          return value.map((account) => accountOf(account));
        }),
      );
      return parts.flat();
    },
    rent: async (bytes) => BigInt(await call<number>('getMinimumBalanceForRentExemption', [bytes])),
    async tokenBalances(owner, tokenProgram) {
      const { value } = await call<{
        value: {
          account: {
            data: { parsed: { info: { mint: string; tokenAmount: { amount: string } } } };
          };
        }[];
      }>('getTokenAccountsByOwner', [
        toBase58(owner),
        { programId: toBase58(tokenProgram) },
        { commitment, encoding: 'jsonParsed' },
      ]);
      const balances = new Map<SolanaAddress, bigint>();
      for (const { account } of value) {
        const { mint, tokenAmount } = account.data.parsed.info;
        const key = fromBase58(mint);
        balances.set(key, (balances.get(key) ?? 0n) + BigInt(tokenAmount.amount));
      }
      return balances;
    },
    signatures: (address, { until, before, limit = 1_000 } = {}) =>
      call<SignatureInfo[]>('getSignaturesForAddress', [
        toBase58(address),
        { commitment, limit, ...(until && { until }), ...(before && { before }) },
      ]),
    async transaction(signature) {
      const found = await call<WireTransaction | null>('getTransaction', [
        signature,
        // Asked without this number, a node refuses to show the large transactions the pool lives on.
        { commitment, encoding: 'base64', maxSupportedTransactionVersion: 1 },
      ]);
      if (!found?.meta) return null;
      const { writable = [], readonly = [] } = found.meta.loadedAddresses ?? {};
      const transaction = base64.decode(found.transaction[0]);
      const keys = [...accountKeys(transaction), ...[...writable, ...readonly].map(fromBase58)];
      return {
        slot: found.slot,
        blockTime: found.blockTime ?? null,
        err: found.meta.err,
        fee: BigInt(found.meta.fee),
        signers: signersOf(transaction),
        inner: (found.meta.innerInstructions ?? []).flatMap(({ instructions }) =>
          instructions.map(({ programIdIndex, data }) => ({
            program: keys[programIdIndex]!,
            // Decoded when somebody looks: most calls in a transaction are of no interest here.
            get data() {
              return fromLongBase58(data);
            },
          })),
        ),
      };
    },
    async send(transaction) {
      let maybeSent = false;
      try {
        return await call<string>(
          'sendTransaction',
          [base64.encode(transaction), { encoding: 'base64', preflightCommitment: commitment }],
          () => (maybeSent = true),
        );
      } catch (error) {
        if (!maybeSent || !(error instanceof SolanaRpcError)) throw error;
        if (isKnownAlready(error)) return base58.encode(firstSignature(transaction));
        if (isBehind(error))
          throw new SolanaNodeError('sendTransaction: the answer was lost', { cause: error });
        throw error;
      }
    },
    async statuses(signatures) {
      const { value } = await call<{ value: (SignatureStatus | null)[] }>('getSignatureStatuses', [
        [...signatures],
        { searchTransactionHistory: true },
      ]);
      return value;
    },
    onSpare: () => first() !== 0,
  };
}
