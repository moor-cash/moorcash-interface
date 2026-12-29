import { NotPossibleError } from './refusals';

/**
 * Asked right before every wallet request. A proof takes seconds, and by then the person may have locked the balance or
 * connected another wallet; the one that was there at the press is the one the form named.
 */
export function stillPaying(
  picked: string,
  { closed, payer }: { closed: boolean; payer: string | undefined },
): void {
  if (closed) throw new NotPossibleError('This private balance was closed, so nothing was sent.');
  if (payer?.toLowerCase() !== picked.toLowerCase())
    throw new NotPossibleError('The wallet that pays changed. Check the form and try again.');
}
