import { RollingNumber } from '../components/RollingNumber';

/**
 * A chain figure whose digits roll to each new value, with its unit after it. Screen readers and find-in-page get one
 * plain copy of the whole figure; the rolling digits are drawn beside it.
 */
export function Figure({
  value,
  unit,
  unitClassName,
  said,
}: {
  value: string;
  unit?: string | undefined;
  /** Lets a tile set the unit smaller and lighter so the digits carry the weight. */
  unitClassName?: string;
  /** What a screen reader says instead, where the drawn figure is shorthand: "3 of 4" for 3/4. */
  said?: string | undefined;
}) {
  // A bare figure is already one readable copy plus its drawn digits.
  if (!unit && !said) return <RollingNumber className="rl-fig" value={value} />;
  return (
    <span className="rl-fig">
      <span className="sr-only">{said ?? `${value} ${unit}`}</span>
      <span aria-hidden="true">
        <RollingNumber value={value} />
        {unit && <span className={unitClassName}> {unit}</span>}
      </span>
    </span>
  );
}
