import { STATUS_URL, useMoorStatus, type MoorState } from '../lib/moorStatus';
import { Link } from './Link';

const STATE_WORDS: Record<MoorState, string> = {
  up: ': all systems operational',
  backup: ': working, partly on backup',
  down: ': something is down',
  unknown: '',
};

/** Bars lit in each state, the way a phone shows its signal. */
const LIT: Record<MoorState, number> = { up: 3, backup: 2, down: 1, unknown: 0 };

function SignalBars({ state }: { state: MoorState }) {
  return (
    <svg className="signal" data-state={state} width={16} height={16} aria-hidden="true">
      {[5, 9, 13].map((height, i) => (
        <rect
          key={height}
          className={i < LIT[state] ? 'signal__lit' : undefined}
          x={1 + i * 5}
          y={15 - height}
          width={4}
          height={height}
          rx={1.25}
        />
      ))}
    </svg>
  );
}

/** Opens the status page, and shows what it says now. */
export function NetworkLink() {
  const state = useMoorStatus();
  return (
    <Link href={STATUS_URL}>
      <SignalBars state={state} />
      Network
      <span className="sr-only">{STATE_WORDS[state]} (opens in a new tab)</span>
    </Link>
  );
}
