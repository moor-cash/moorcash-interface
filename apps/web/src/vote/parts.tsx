import { ArrowRightLinear, ShieldWarningBold } from '../components/icons';

import { Addr } from '../components/chain/parts';
import { Term } from '../components/InfoTip';
import { termLabel } from '../components/termLabel';
import { Link } from '../components/Link';
import { Mark } from '../components/Mark';
import { Reveal } from '../components/Presence';
import { bpsText, durationText, STARTING_PARAMETERS, type Parameters } from '../lib/governance';
import type { PendingGov } from './pending';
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
        A passed vote can replace the Pool and Vault code, even with code that takes funds. Each
        passed proposal waits {wait} before it runs, so you can withdraw first.
      </p>
    </aside>
  );
}

/** Why nothing can be sent yet, in one line above the page. */
export function PendingLine({ pending }: { pending: PendingGov }) {
  return (
    <div className="vstatus" role="status">
      <Mark tone="info" chip={24} className="vstatus__icon" />
      <p className="vstatus__text">
        {pending.config ? (
          <>
            Governance is deployed at{' '}
            <Addr address={pending.config.address} chain={pending.config.chain} />. Voting opens
            once the Moor token is set in it.
          </>
        ) : (
          'Voting opens once Governance is deployed with the Moor token. Until then nobody, the team included, can upgrade anything.'
        )}
      </p>
      <Link className="vlink vlink--sm vstatus__link" href="/docs/governance">
        How voting works
        <ArrowRightLinear size={16} aria-hidden="true" />
      </Link>
    </div>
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

export function NotYetNote({ notYet, children }: { notYet: NotYet; children: string }) {
  return (
    <Reveal show={notYet.shown}>
      <p id={notYet.id} className="vnotyet" role="status">
        {children}
      </p>
    </Reveal>
  );
}
