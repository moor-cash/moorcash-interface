import { base58, base64 } from '@scure/base';

import type { SolanaAddress } from './address';
import { fromBase58, toBase58 } from './address';
import { accountKeys } from './message';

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

/** The node did not answer, or not with anything usable: worth asking again, or asking another. */
export class SolanaNodeError extends Error {
  override name = 'SolanaNodeError';
}

export interface AccountInfo {
  lamports: bigint;
  owner: SolanaAddress;
  data: Uint8Array;
}

export interface SignatureInfo {
  signature: string;
  slot: number;
  err: unknown;
  blockTime?: number | null;
}

export interface InnerInstruction {
  program: SolanaAddress;
  data: Uint8Array;
}

export interface TransactionInfo {
  slot: number;
  blockTime?: number | null;
  err: unknown;
  fee: bigint;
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

const ACCOUNTS_AT_ONCE = 100;

/** A node over JSON-RPC, with just the calls the pool needs. */
export function solanaRpc(
  url: string,
  options: { fetch?: typeof fetch; commitment?: Commitment; timeoutMs?: number } = {},
): SolanaRpc {
  const { commitment = 'confirmed', timeoutMs = 15_000 } = options;
  const ask = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

  async function call<T>(method: string, params: readonly unknown[]): Promise<T> {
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

  const accountOf = (value: WireAccount | null): AccountInfo | null =>
    value && {
      lamports: BigInt(value.lamports),
      owner: fromBase58(value.owner),
      data: base64.decode(value.data[0]),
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
      const { value } = await call<{ value: WireAccount | null }>('getAccountInfo', [
        toBase58(address),
        { commitment, encoding: 'base64', ...(slice && { dataSlice: slice }) },
      ]);
      return accountOf(value);
    },
    async accounts(addresses) {
      const parts: (AccountInfo | null)[][] = [];
      for (let i = 0; i < addresses.length; i += ACCOUNTS_AT_ONCE) {
        const { value } = await call<{ value: (WireAccount | null)[] }>('getMultipleAccounts', [
          addresses.slice(i, i + ACCOUNTS_AT_ONCE).map(toBase58),
          { commitment, encoding: 'base64' },
        ]);
        parts.push(value.map(accountOf));
      }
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
      const keys = [
        ...accountKeys(base64.decode(found.transaction[0])),
        ...[...writable, ...readonly].map(fromBase58),
      ];
      return {
        slot: found.slot,
        blockTime: found.blockTime ?? null,
        err: found.meta.err,
        fee: BigInt(found.meta.fee),
        inner: (found.meta.innerInstructions ?? []).flatMap(({ instructions }) =>
          instructions.map(({ programIdIndex, data }) => ({
            program: keys[programIdIndex]!,
            data: base58.decode(data),
          })),
        ),
      };
    },
    send: (transaction) =>
      call<string>('sendTransaction', [
        base64.encode(transaction),
        { encoding: 'base64', preflightCommitment: commitment },
      ]),
    async statuses(signatures) {
      const { value } = await call<{ value: (SignatureStatus | null)[] }>('getSignatureStatuses', [
        [...signatures],
        { searchTransactionHistory: true },
      ]);
      return value;
    },
  };
}
