import { BaseError } from 'viem';

/** Thrown with the wallet's own 4001 code, so the review sheet shows its usual "you rejected" message. */
export class RejectedError extends Error {
  code = 4001;
}

/** A refusal already worded for the user. */
export class NotPossibleError extends Error {
  override name = 'NotPossibleError';
}

/** Solana wallets share no code for a no, so what they say decides. */
export const solanaRefusal = (e: unknown) =>
  isRejection(e) || /reject|declin|cancel/i.test(String(e))
    ? new RejectedError('Rejected in the wallet.')
    : e;

export const isRejection = (e: unknown) =>
  e instanceof BaseError
    ? !!e.walk((x) => (x as { code?: number }).code === 4001)
    : (e as { code?: number })?.code === 4001;
