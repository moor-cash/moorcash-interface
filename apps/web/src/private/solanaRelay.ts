import {
  fromBase58,
  isSignature,
  solanaAddress,
  toBase58,
  type RouteAccount,
  type SolanaAddress,
} from '@moor/shielded/solana';
import type { Hex } from 'viem';

/** What a relayer asks, in the units of the token it is paid in. */
export type SolanaFee = {
  transaction: bigint;
  /** On top, when the recipient's account for the token has to be made first. */
  tokenAccount: bigint;
};

export type SolanaTerms = {
  relayer: SolanaAddress;
  /** By token; the zero address is SOL. */
  fees: ReadonlyMap<SolanaAddress, SolanaFee>;
};

export type SolanaJob = {
  id: string;
  status: 'sending' | 'landed' | 'failed';
  signature?: string;
  /** The program's own error number, when the pool refused it. */
  reason?: string;
};

export type SolanaEnvelope = { address: SolanaAddress; writer: SolanaAddress };

/** The relayer turned a transaction down before it sent anything. What it writes besides is never shown. */
export class SolanaRelayError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** The program's own error number, when the pool refused. */
    readonly reason?: string,
  ) {
    super(message);
  }
}

const CODE = /^[a-z_]{1,40}$/;
const REASON = /^\d{1,10}$/;

const TIMEOUT_MS = 10_000;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const amount = (v: unknown): bigint => {
  if (typeof v !== 'string' || !/^\d{1,20}$/.test(v)) throw new Error('not an amount');
  return BigInt(v);
};

/** Strict: a relayer that answers with anything else is not used. */
export function parseTerms(answer: unknown, pool: SolanaAddress, chainId: number): SolanaTerms {
  if (!isObject(answer) || answer.version !== 1 || answer.chainId !== chainId)
    throw new Error('The relayer serves another network.');
  if (fromBase58(String(answer.pool)) !== pool) throw new Error('The relayer serves another pool.');
  if (!isObject(answer.fees)) throw new Error('The relayer names no fees.');
  const fees = new Map(
    Object.entries(answer.fees).map(([mint, fee]) => {
      if (!isObject(fee)) throw new Error('not a fee');
      return [
        solanaAddress(fromBase58(mint)),
        { transaction: amount(fee.transaction), tokenAccount: amount(fee.tokenAccount) },
      ] as const;
    }),
  );
  return { relayer: fromBase58(String(answer.relayer)), fees };
}

/** Talks to one relayer of the pool on Solana. It is told nothing but the transaction itself. */
export function solanaRelay(url: string, pool: SolanaAddress, chainId: number) {
  async function ask(path: string, body?: unknown): Promise<unknown> {
    const answer = await fetch(`${url}/v1/solana${path}`, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(body !== undefined && {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
    const said: unknown = await answer.json().catch(() => null);
    if (answer.ok) return said;
    const { code, reason } = isObject(said) && isObject(said.error) ? said.error : {};
    // Something in between can answer for a relayer that took the transaction and is still sending it.
    if (typeof code !== 'string' || !CODE.test(code))
      throw new Error(`the relayer gave no answer (${answer.status})`);
    throw new SolanaRelayError(
      code,
      `the relayer refused: ${code}`,
      typeof reason === 'string' && REASON.test(reason) ? reason : undefined,
    );
  }

  const job = (answer: unknown): SolanaJob => {
    if (!isObject(answer) || typeof answer.id !== 'string' || !/^[0-9a-f]{32}$/.test(answer.id))
      throw new Error('the relayer gave no job');
    const { id, status, signature, error } = answer;
    if (status !== 'sending' && status !== 'landed' && status !== 'failed')
      throw new Error('the relayer says nothing of the job');
    const { reason } = isObject(error) ? error : {};
    return {
      ...{ id, status },
      ...(isSignature(signature) && { signature }),
      ...(typeof reason === 'string' && REASON.test(reason) && { reason }),
    };
  };

  return {
    terms: async () => parseTerms(await ask(''), pool, chainId),
    /** Writes a deposit where the wallet's own small transaction can point at it. */
    prepareDeposit: async (payload: Hex): Promise<SolanaEnvelope> => {
      const answer = await ask('/deposit', { payload });
      if (!isObject(answer)) throw new SolanaRelayError('unavailable', 'no envelope');
      return {
        address: fromBase58(String(answer.envelope)),
        writer: fromBase58(String(answer.writer)),
      };
    },
    send: async (payload: Hex, route: readonly RouteAccount[] = []) =>
      job(
        await ask('/relay', {
          payload,
          accounts: route.map(({ address, writable }) => ({
            address: toBase58(address),
            writable,
          })),
        }),
      ),
    job: async (id: string) => job(await ask(`/jobs/${id}`)),
  };
}

export type SolanaRelay = ReturnType<typeof solanaRelay>;
