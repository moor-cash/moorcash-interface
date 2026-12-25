import { useId, type ReactNode } from 'react';
import { SlideThumb } from './Presence';

/** A short row of choices where one is always on. The fill glides to the next pick; arrow keys move it, as in any radio group. */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  fill = false,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: ReactNode }[];
  onChange: (next: T) => void;
  /** Spans the panel, each choice as wide as its words need. */
  fill?: boolean;
}) {
  const name = useId();
  return (
    <div className="dseg" data-fill={fill || undefined} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value} className="dseg__opt">
          {o.value === value && <SlideThumb className="dseg__thumb" group={name} />}
          <input
            type="radio"
            className="sr-only"
            name={name}
            checked={o.value === value}
            onChange={() => onChange(o.value)}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}
