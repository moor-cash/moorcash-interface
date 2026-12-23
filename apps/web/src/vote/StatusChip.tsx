import { Swap } from '../components/Presence';
import type { ProposalState } from '../lib/governance';

const STATE_LABEL: Record<ProposalState, string> = {
  none: 'Unknown',
  active: 'Active',
  timelocked: 'Passed, in timelock',
  executable: 'Ready to execute',
  executed: 'Executed',
  defeated: 'Defeated',
  expired: 'Expired',
  superseded: 'Replaced by a newer proposal',
};

/** The proposal's state; the tone eases between colours and the label crossfades when the state moves on. */
export function StatusChip({ state }: { state: ProposalState }) {
  return (
    <span className="vchip" data-tone={state}>
      {state === 'active' && <span className="vchip__dot" aria-hidden="true" />}
      <Swap k={state} y={3}>
        {STATE_LABEL[state]}
      </Swap>
    </span>
  );
}
