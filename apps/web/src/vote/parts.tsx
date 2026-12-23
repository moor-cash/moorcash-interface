import { ShieldWarningBold } from '../components/icons';

import { Term } from '../components/InfoTip';
import { termLabel } from '../components/termLabel';
import { Mark } from '../components/Mark';
import { Reveal } from '../components/Presence';
import { RollingNumber } from '../components/RollingNumber';
import { bpsText, durationText, STARTING_PARAMETERS, type Parameters } from '../lib/governance';
import type { NotYet } from './useNotYet';
import { TIPS } from './tips';

/**
 * The risk every vote carries, said plainly. `timelock` is read from the contract once it is live; before that the
 * contract's starting value applies.
 */
export function RiskNote({ timelock }: { timelock: number | null }) {
  const wait = durationText(timelock ?? STARTING_PARAMETERS.timelockDelay);
  return (
    <aside className="vrisk tint--amber" aria-label="Risk">
      <Mark tone="warn" chip={24} icon={ShieldWarningBold} className="vrisk__icon" />
      <p>
        A passed vote can replace the Pool and Reserve code, even with code that takes funds. Each
        passed proposal waits {wait} before it runs, so you can withdraw first.
      </p>
    </aside>
  );
}

/** The voting rules in force: read from Governance, or its starting values before it is deployed. */
export function RulesCard({
  parameters: p,
  executionWindow,
  fromChain,
}: {
  parameters: Parameters;
  executionWindow: number;
  fromChain: boolean;
}) {
  const rows = [
    ['To propose', `${bpsText(p.proposalThresholdBps)}% of supply locked`],
    ['Quorum', `${bpsText(p.quorumBps)}% of supply`, TIPS.quorum],
    ['Voting', durationText(p.votingPeriod)],
    ['Wait after passing', durationText(p.timelockDelay)],
    ['Window to run it', durationText(executionWindow)],
  ] as const;
  return (
    <section className="vcard vrulecard" aria-labelledby="vrulecard-title">
      <h2 id="vrulecard-title" className="vcard__title">
        The rules
      </h2>
      <dl className="vlock__rows">
        {rows.map(([k, v, tip]: readonly [string, string, string?]) => (
          <div key={k}>
            <dt>
              {tip ? (
                <Term tip={tip} label={termLabel(k)}>
                  {k}
                </Term>
              ) : (
                k
              )}
            </dt>
            <dd className="num">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="vlock__foot">
        {fromChain ? 'Read from Governance.' : 'Starting values.'} Only a vote can change them.
      </p>
    </section>
  );
}

/** An amount whose digits roll to each new tally, with the unit held still beside it. */
export function Figure({ value, unit }: { value: string; unit?: string }) {
  return (
    <span className="vfig">
      <RollingNumber value={value} />
      {unit && <span className="vfig__unit">{unit}</span>}
    </span>
  );
}

export function NotYetNote({ notYet, children }: { notYet: NotYet; children: string }) {
  return (
    <Reveal show={notYet.shown}>
      <p id={notYet.id} className="vnotyet" role="status">
        {children}
      </p>
    </Reveal>
  );
}
