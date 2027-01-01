import type { Address, Hex } from 'viem';

import { RELAY_API_VERSION, RelayError, endpoint, errorFrom, isRecord, isStatus } from './relayer';
import type { RelayStatus, RelayerListing } from './relayer';

/**
 * The signed last step of a swap to another chain (ADR-0072 C10), handed over before its money is there. The relayer
 * that sent the swap's first transaction sends it by itself, so nobody has to keep a page open for it. It can change
 * neither where the money goes nor how much of it, and it is paid only when the step runs.
 */
export interface WaitingStep {
  chainId: number;
  run: { contract: Address; data: Hex };
  waitsFor: {
    /** What the relayer called the swap's first transaction. */
    job: string;
    /** Set when the swap left Solana, and the same operator's relayer there gave it that name. */
    from?: number;
    /** `address(0)` is the native coin. */
    token: Address;
    amount: bigint;
  };
}

interface AskOptions {
  /** Allows plain http to localhost and 127.0.0.1, for local development. */
  allowHttp?: boolean;
  fetch?: typeof fetch;
}

const ANSWERS_WITHIN_MS = 8_000;

async function ask(
  { url }: Pick<RelayerListing, 'url'>,
  path: string,
  init: RequestInit,
  { allowHttp, fetch = globalThis.fetch.bind(globalThis) }: AskOptions,
): Promise<Record<string, unknown>> {
  const signal = AbortSignal.timeout(ANSWERS_WITHIN_MS);
  const to = endpoint(url, `/${RELAY_API_VERSION}${path}`, allowHttp);
  const response = await fetch(to, { ...init, signal }).catch(() => {
    throw new RelayError('network', 'the relayer does not answer');
  });
  const json: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw errorFrom(response.status, json);
  if (!isRecord(json)) throw new RelayError('unknown', 'the relayer answered something else');
  return json;
}

/** Leaves the step with the relayer, and returns what the relayer calls it. */
export async function leaveStep(
  relayer: Pick<RelayerListing, 'url'>,
  { chainId, run, waitsFor }: WaitingStep,
  options: AskOptions = {},
): Promise<string> {
  const amount = String(waitsFor.amount);
  const body = JSON.stringify({ chainId, run, waitsFor: { ...waitsFor, amount } });
  const headers = { 'content-type': 'application/json' };
  const json = await ask(relayer, '/relay', { method: 'POST', headers, body }, options);
  if (typeof json.id !== 'string' || json.status !== 'waiting')
    throw new RelayError('unknown', 'the relayer does not keep steps that wait');
  return json.id;
}

/** What the relayer says became of it. That the money is in is read from the chain. */
export async function stepState(
  relayer: Pick<RelayerListing, 'url'>,
  id: string,
  options: AskOptions = {},
): Promise<{ status: RelayStatus | 'waiting'; txHash?: Hex }> {
  const { status, txHash } = await ask(relayer, `/status/${encodeURIComponent(id)}`, {}, options);
  if (status !== 'waiting' && !isStatus(status))
    throw new RelayError('unknown', 'the relayer answered with an unknown status');
  return { status, ...(typeof txHash === 'string' && { txHash: txHash as Hex }) };
}
