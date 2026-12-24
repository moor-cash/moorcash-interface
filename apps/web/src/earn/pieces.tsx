import type { ReactNode } from 'react';

import {
  AltArrowDownLinear,
  ArrowLeftLinear,
  CloseLinear,
  SquareArrowRightUpLinear,
} from '../components/icons';
import type { EarnVault } from '../lib/earnVaults';
import { explorerAddress } from '../lib/format';
import { useFocusIn } from './useFocusIn';

/** The dialog's top row: Back where there is a view to return to, a title, Close. */
export function Head({
  title,
  aside,
  onBack,
  onClose,
}: {
  title?: string;
  aside?: ReactNode;
  onBack?: (() => void) | undefined;
  onClose: () => void;
}) {
  const heading = useFocusIn<HTMLHeadingElement>();
  return (
    <header className="earnd__head">
      {onBack && (
        <button type="button" className="earnd__icon" aria-label="Back" onClick={onBack}>
          <ArrowLeftLinear size={20} aria-hidden="true" />
        </button>
      )}
      {title && (
        <h2 ref={heading} tabIndex={-1} className="earnd__headline">
          {title}
        </h2>
      )}
      <div className="earnd__tools">
        {aside}
        <button type="button" className="earnd__icon" aria-label="Close" onClick={onClose}>
          <CloseLinear size={20} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

export type RowItem = { key: string; label: ReactNode; value: ReactNode };

export function Rows({ items }: { items: (RowItem | false | null)[] }) {
  return (
    <dl className="earnd__rows">
      {items.map(
        (row) =>
          row && (
            <div key={row.key}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

/** A line across the dialog with the toggle in its middle. */
export function MoreToggle({
  open,
  controls,
  onToggle,
}: {
  open: boolean;
  controls: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="earnd__more"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
    >
      <span>
        {open ? 'Show less' : 'Show more'}
        <AltArrowDownLinear size={16} aria-hidden="true" />
      </span>
    </button>
  );
}

export function VaultLink({ vault }: { vault: EarnVault }) {
  const short = `${vault.address.slice(0, 6)}…${vault.address.slice(-4)}`;
  const href = explorerAddress(vault.chain, vault.address);
  if (!href) return short;
  return (
    <a
      className="earnd__link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${vault.name} contract ${short} (opens in a new tab)`}
    >
      {short}
      <SquareArrowRightUpLinear size={16} aria-hidden="true" />
    </a>
  );
}
