export type RunState = 'idle' | 'running' | 'done' | 'failed';

/**
 * One mark for an action's state: a turning arc while it runs, which closes into a ring as a check draws in when it is
 * done, or a cross when it failed. Idle is a faint empty ring. It draws in currentColor, so the button or row sets the
 * tone. Keep the same element mounted from running to done, or the morph has nothing to start from.
 */
export function RunMark({
  state,
  size = 20,
  className,
}: {
  state: RunState;
  /** Whole pixels, so the ring sits on the pixel grid. */
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className ? `runmark ${className}` : 'runmark'}
      data-state={state}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <g className="runmark__spin">
        <circle className="runmark__arc" cx="12" cy="12" r="10" pathLength={100} />
      </g>
      <path className="runmark__check" d="M7.75 12.25l2.85 2.85 5.65-6" pathLength={1} />
      <path className="runmark__cross" d="M9.25 9.25l5.5 5.5m0-5.5l-5.5 5.5" pathLength={1} />
    </svg>
  );
}
