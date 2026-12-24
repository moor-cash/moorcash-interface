import { useRef, type ReactNode } from 'react';
import { HoldSize, useFollowSize } from '../lib/motion';

/**
 * Follows its content's height on a spring instead of jumping, so switching tabs or opening an option grows the
 * card smoothly. A change that arrives mid-move bends the motion toward the new height without a restart. Content
 * is clipped only while the height is moving, so focus rings and the flip button's ring are never cut off at rest.
 */
export function AutoHeight({
  children,
  className,
  off = false,
}: {
  children: ReactNode;
  className?: string;
  /** Render the content as it is, for frames that size themselves (a phone sheet). */
  off?: boolean;
}) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const hold = useFollowSize(outer, inner, 'height', off);

  if (off) return children;
  return (
    // Views on their way out are laid over the next one, and only a box they are placed in can clip them.
    <div ref={outer} className={className} style={{ position: 'relative' }}>
      <div ref={inner} className="autoh__inner">
        <HoldSize.Provider value={hold}>{children}</HoldSize.Provider>
      </div>
    </div>
  );
}
