import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Reveal } from './Presence';
import { RunMark } from './RunMark';
import { RollingNumber } from './RollingNumber';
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
  outside = false,
}: {
  steps: readonly Step[];
  state: StepsState;
  className?: string;
  /** Show the list in its own card under the trade card (the #trade-steps slot) instead of under the button. */
  outside?: boolean;
}) {
  // Looked up on render: the slot is in the page by the time an action has steps to show.
  const slot = outside ? document.getElementById('trade-steps') : null;
  // Pacing lives in the run (swap/inlineRun.ts), which only reports done once every step has shown.
  const visible = steps;
  const settled = true;
  const shownState: StepsState = state;
  const last = visible.length - 1;
  const view = useRef<HTMLDivElement>(null);
  // Keep the newest row in sight; earlier ones scroll up under the top fade.
  useLayoutEffect(() => {
    const el = view.current;
    if (!el?.scrollTo) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
    el.scrollTo({ top: el.scrollHeight, behavior: still ? 'auto' : 'smooth' });
  }, [visible.length, shownState]);
  const list = (
    <Reveal show={visible.length > 0} className={className ? `steplist ${className}` : 'steplist'}>
      <div
        className="steplist__view"
        ref={view}
        data-more={visible.length > 3 || undefined}
        data-settled={settled && state === 'done' ? 'done' : undefined}
      >
        <ol className="steplist__rows" aria-label="Progress" aria-live="polite">
          {visible.map((s, i) => {
            const rowState = i < last || shownState === 'done' ? 'done' : shownState;
            return (
              <li key={i} className="steplist__row" data-state={rowState}>
                <span className="steplist__in">
                  <RunMark state={rowState} size={16} />
                  <span className="steplist__text">
                    <span className="steplist__line">
                      <span className="steplist__label">{s.label}</span>
                      {s.count && (
                        <span
                          className="steplist__count"
                          aria-label={`${s.count.at} of ${s.count.of}`}
                        >
                          <RollingNumber
                            value={`${rowState === 'done' ? s.count.of : s.count.at}/${s.count.of}`}
                          />
                        </span>
                      )}
                    </span>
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
  return outside && slot ? createPortal(list, slot) : list;
}
