import { Fragment } from 'react';
import { m } from 'motion/react';
import { Check } from '@phosphor-icons/react';

import { SPRING } from '../../lib/motion';
import { Swap } from '../Presence';
import type { TxPhase } from './useTx';

export type StepPhase = TxPhase | 'pending';
export type Step = { label: string; phase: StepPhase };

function StepMark({ phase, n }: { phase: StepPhase; n: number }) {
  return (
    <span className="vstepper__mark" data-phase={phase}>
      <Swap
        k={phase === 'done' ? 'done' : phase === 'wallet' || phase === 'sending' ? 'busy' : 'n'}
        y={0}
        scale={0.6}
      >
        {phase === 'done' ? (
          <Check size={12} weight="bold" aria-hidden="true" />
        ) : phase === 'wallet' || phase === 'sending' ? (
          <span className="spin spin--xs" aria-hidden="true" />
        ) : (
          <span>{n}</span>
        )}
      </Swap>
    </span>
  );
}

/** Numbered steps of a multi-transaction action (allow, then act); the line between fills as each one lands. */
export function Stepper({ steps }: { steps: Step[] }) {
  return (
    <ol className="vstepper">
      {steps.map((s, i) => (
        <Fragment key={s.label}>
          {i > 0 && (
            <li className="vstepper__line" aria-hidden="true">
              <m.span
                initial={false}
                animate={{ scaleX: steps[i - 1]?.phase === 'done' ? 1 : 0 }}
                transition={SPRING.soft}
              />
            </li>
          )}
          <li data-phase={s.phase}>
            <StepMark phase={s.phase} n={i + 1} />
            {s.label}
          </li>
        </Fragment>
      ))}
    </ol>
  );
}
