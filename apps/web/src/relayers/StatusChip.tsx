import { Swap } from '../components/Presence';
import { STATUS_LABEL, type ChipStatus } from './rules';

/** Reuses the vote chip tones: green for working, amber for a wait, neutral when there is nothing to vouch for. */
const TONE: Record<ChipStatus, string> = {
  active: 'active',
  below: 'none',
  leaving: 'timelocked',
  ready: 'executable',
  online: 'active',
  stopped: 'timelocked',
  silent: 'none',
};

/** A relayer's status; the tone eases between colours and the label crossfades when it changes. */
export function RelayerChip({ status }: { status: ChipStatus }) {
  return (
    <span className="vchip" data-tone={TONE[status]}>
      <Swap k={status} y={3}>
        {STATUS_LABEL[status]}
      </Swap>
    </span>
  );
}

/** A caution next to the status: "Not https", "Skipped on this device". */
export function FlagChip({ children }: { children: string }) {
  return (
    <span className="vchip rl-flag" data-tone="flag">
      {children}
    </span>
  );
}

/** Marks a relayer Moor runs. Neutral on purpose: it informs the choice, it does not recommend. */
export function MoorChip() {
  return (
    <span className="vchip" data-tone="moor">
      Run by Moor
    </span>
  );
}

/** Marks anything illustrative, wherever it appears. */
export function ExampleChip() {
  return (
    <span className="vchip rl-example-chip" data-tone="example">
      Example
    </span>
  );
}
