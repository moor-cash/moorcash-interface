import { moorPoolAbi, moorReserveAbi } from '@moor/contracts';
import { BaseError, decodeErrorResult, type Hex } from 'viem';

import { fmt } from '../lib/market';
import { fromUnits } from '../lib/units';

/** Readable messages for the contracts' custom errors; anything else shows its own name. */
export const POOL_ERRORS: Record<string, string> = {
  NullifierAlreadySpent:
    'These private funds were already spent. Your balance has been synced, so try again.',
  UnknownRoot: 'The pool moved on while this was being prepared. Try again.',
  InvalidProof: 'The pool rejected the proof. Nothing was sent.',
  DepositAboveCap: 'That is more than one deposit can be. Nothing was sent.',
  'Too little received':
    'The price moved below your minimum, so nothing was swapped. Get a fresh quote and try again.',
  slippage_too_tight:
    'The relayer wants more room for the price to move. Raise your price protection a little, or send it from your wallet.',
  swap_reverted:
    'A swap spending these funds failed with this relayer recently. Send it from your wallet, or try later.',
};

/** The pool calls its reserves, and a reserve's own errors come back through it unchanged. */
const ERROR_ABI = [...moorPoolAbi, ...moorReserveAbi];

/** What the pool refused, in words; null when the failure is not a contract error. */
export function poolError(e: unknown): string | null {
  if (!(e instanceof BaseError)) return null;
  const data = (
    e.walk((x) => typeof (x as { data?: unknown }).data === 'string') as { data?: Hex } | null
  )?.data;
  if (!data) return null;
  try {
    const { errorName, args } = decodeErrorResult({ abi: ERROR_ABI, data });
    // A plain revert string, which tokens and the router use in place of an error of their own.
    if ((errorName as string) === 'Error') {
      const reason = String(args?.[0] ?? '');
      return POOL_ERRORS[reason] ?? (reason || 'The pool refused it. Nothing was sent.');
    }
    return POOL_ERRORS[errorName] ?? `The pool refused it (${errorName}). Nothing was sent.`;
  } catch {
    return null;
  }
}

/** Why an amount cannot go in as one deposit; null when it fits. */
export function depositLimit(amount: bigint, cap: bigint, decimals: number, symbol: string) {
  if (amount <= cap) return null;
  return `One deposit can be up to ${fmt(fromUnits(cap, decimals))} ${symbol}. Enter a smaller amount.`;
}
