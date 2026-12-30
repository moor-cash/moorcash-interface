import type { ReactNode } from 'react';

import { useLastBalance } from './lastBalance';

/** What the private balance held when it was last read, in a card that waits for the new reading. */
export function LastSeen({ then, otherwise }: { then?: string; otherwise?: ReactNode }) {
  const last = useLastBalance();
  if (!last) return otherwise;
  return (
    <p className="rate__note" role="status">
      {last}. Updating…{then && ` ${then}`}
    </p>
  );
}
