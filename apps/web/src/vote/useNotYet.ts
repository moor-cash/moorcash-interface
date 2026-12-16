import { useId, useState } from 'react';

/**
 * An action that can't run yet. Its button stays pressable so the reason appears where the person was looking,
 * instead of a dead button that explains nothing.
 */
export function useNotYet() {
  const id = useId();
  const [shown, setShown] = useState(false);
  return {
    shown,
    id,
    button: {
      'aria-disabled': true,
      'aria-describedby': shown ? id : undefined,
      onClick: () => setShown(true),
    },
  } as const;
}

export type NotYet = ReturnType<typeof useNotYet>;
