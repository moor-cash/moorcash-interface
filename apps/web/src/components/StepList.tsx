import { useLayoutEffect, useRef } from 'react';
import { Reveal } from './Presence';
import { RunMark } from './RunMark';
import type { Step, StepsState } from './steps';

/**
 * The compact list under an action button: a spinner on the step in progress, a ticked ring on every finished one,
 * and a cross on the step that failed. It opens smoothly with the first row and closes when the rows are cleared.
 * It never grows past three rows: older rows slide up out of a fixed window, so the card below stays put.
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
  const view = useRef<HTMLDivElement>(null);
  // Keep the newest row in sight; earlier ones scroll up under the top fade.
  useLayoutEffect(() => {
    const el = view.current;
    if (!el?.scrollTo) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
    el.scrollTo({ top: el.scrollHeight, behavior: still ? 'auto' : 'smooth' });
  }, [steps.length, state]);
  return (
    <Reveal show={steps.length > 0} className={className ? `steplist ${className}` : 'steplist'}>
      <div className="steplist__view" ref={view} data-more={steps.length > 3 || undefined}>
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
      </div>
    </Reveal>
  );
}
