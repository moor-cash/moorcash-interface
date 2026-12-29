import { POOL_ERRORS } from './poolErrors';

/** What the pool's program refuses a transaction for, by its error number (solana/SPEC.md), in the user's words. */
export const SOLANA_ERRORS: Readonly<Record<number, string>> = {
  54: 'This took too long to send, so the pool turned it away. Try again.',
  55: POOL_ERRORS.UnknownRoot!,
  65: POOL_ERRORS.InvalidProof!,
  66: POOL_ERRORS.InvalidProof!,
  67: POOL_ERRORS.NullifierAlreadySpent!,
  // The relayer does the tree's work between payments, so there is room again within seconds.
  68: 'The pool is busy for a moment. Try again.',
  98: POOL_ERRORS['Too little received']!,
  100: 'The pool is busy for a moment. Try again.',
};
