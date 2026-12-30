import { Reveal } from '../components/Presence';
import { useSession } from '../lib/session';

/** What a private balance says of itself while the older part of the pool is still being looked through for it. */
export const CHECKING_OLDER = 'Checking older payments. Your balance can still go up.';

/** Under a form that spends from the private balance: why something held for long may not be in it yet. */
export function OlderPayments() {
  const { readingOlder = [], chain } = useSession();
  return (
    <Reveal show={readingOlder.includes(chain)}>
      <p className="rate__note" role="status">
        {CHECKING_OLDER}
      </p>
    </Reveal>
  );
}
