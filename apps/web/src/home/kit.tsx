import type { ReactNode } from 'react';

/** The section opener: an outcome-led line whose second half sits in the quiet tone. */
export function SectionTitle({
  id,
  lead,
  tail,
  children,
}: {
  id: string;
  lead: string;
  tail: string;
  children?: ReactNode;
}) {
  return (
    <header className="tw:mb-10 tw:max-w-[46rem] tw:md:mb-14">
      <h2
        id={id}
        className="tw:text-h2 tw:font-medium tw:tracking-[-0.03em] tw:text-fg tw:md:text-h2-lg"
      >
        {lead} <span className="tw:text-mute">{tail}</span>
      </h2>
      {children}
    </header>
  );
}
