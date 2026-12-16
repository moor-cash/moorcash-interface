import { ArrowRight, Info, ShieldWarning } from '@phosphor-icons/react';

import { Addr } from '../components/chain/parts';
import { Link } from '../components/Link';
import { Reveal } from '../components/Presence';
import { bpsText, durationText, type Parameters } from '../lib/governance';
import type { PendingGov } from './pending';
import type { NotYet } from './useNotYet';

/**
 * The risk every vote carries, said plainly. `timelock` is read from the contract once it is live; before that the
 * contract's starting value applies.
 */
export function RiskNote({ timelock }: { timelock: number | null }) {
  const wait = timelock === null ? '14 days' : durationText(timelock);
  return (
    <aside className="vrisk" aria-label="Risk">
      <ShieldWarning size={20} className="vrisk__icon" aria-hidden="true" />
      <p>
        A passed vote can replace the code of the Pool and the Vaults that hold deposits. If one
        group gathered enough votes, it could install code that takes funds. That is why every
        passed proposal waits {wait} before it can run: you can read exactly what it changes and
        withdraw first.
      </p>
    </aside>
  );
}

/** Why nothing can be sent yet, in one line above the page. */
export function PendingLine({ pending }: { pending: PendingGov }) {
  return (
    <div className="vstatus" role="status">
      <Info size={18} className="vstatus__icon" aria-hidden="true" />
      <p className="vstatus__text">
        {pending.config ? (
          <>
            Governance is deployed at{' '}
            <Addr address={pending.config.address} chain={pending.config.chain} />. Voting opens
            once the Moor token is set in it.
          </>
        ) : (
          'Voting opens once the Governance contract is deployed and the Moor token is set in it. Until then nobody, the team included, can upgrade anything.'
        )}
      </p>
      <Link className="vlink vlink--sm vstatus__link" href="/docs/governance">
        How voting works
        <ArrowRight size={14} aria-hidden="true" />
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
    ['Quorum', `${bpsText(p.quorumBps)}% of supply`],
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
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="vlock__foot">
        {fromChain
          ? 'Read from the Governance contract. Only a vote can change them.'
          : 'What Governance starts with. Only a vote can change them later.'}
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
