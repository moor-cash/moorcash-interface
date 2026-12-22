import { RollingNumber } from '../components/RollingNumber';

/**
 * A chain figure whose digits roll to each new value, with its unit after it. Screen readers and find-in-page get one
 * plain copy of the whole figure; the rolling digits are drawn beside it.
 */
export function Figure({
  value,
  unit,
  unitClassName,
}: {
  value: string;
  unit?: string | undefined;
  /** Lets a tile set the unit smaller and lighter so the digits carry the weight. */
  unitClassName?: string;
}) {
  // A bare figure is already one readable copy plus its drawn digits.
  if (!unit) return <RollingNumber className="rl-fig" value={value} />;
  return (
    <span className="rl-fig">
      <span className="sr-only">{unit ? `${value} ${unit}` : value}</span>
      <span aria-hidden="true">
        <RollingNumber value={value} />
        {unit && <span className={unitClassName}> {unit}</span>}
      </span>
    </span>
  );
}
