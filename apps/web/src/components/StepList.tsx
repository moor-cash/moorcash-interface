import { Reveal } from './Presence';
import { RunMark } from './RunMark';
import type { Step, StepsState } from './steps';

/**
 * The compact list under an action button: a spinner on the step in progress, a ticked ring on every finished one,
 * and a cross on the step that failed. It opens smoothly with the first row and closes when the rows are cleared.
 */
export function StepList({
  steps,
  state,
  className,
}: {
  steps: readonly Step[];
  state: StepsState;
  className?: string;
}) {
  const last = steps.length - 1;
  return (
    <Reveal show={steps.length > 0} className={className ? `steplist ${className}` : 'steplist'}>
      <ol className="steplist__rows" aria-label="Progress" aria-live="polite">
        {steps.map((s, i) => {
          const rowState = i < last || state === 'done' ? 'done' : state;
          return (
            <li key={i} className="steplist__row" data-state={rowState}>
              <span className="steplist__in">
                <RunMark state={rowState} size={16} />
                <span className="steplist__text">
                  {s.label}
                  {rowState === 'running' && s.detail && (
                    <small className="steplist__detail">{s.detail}</small>
                  )}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
    </Reveal>
  );
}
