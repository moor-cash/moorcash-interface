import { m } from 'motion/react';
import { CheckLinear } from '../components/icons';

import { Swap } from '../components/Presence';
import {
  amountText,
  dateText,
  durationText,
  explorerTx,
  type LiveGov,
  type ProposalData,
  type ProposalState,
} from '../lib/governance';
import { SPRING } from '../lib/motion';
import { Countdown } from '../components/chain/Countdown';

type Step = {
  title: string;
  note: string;
  /** Start and end, in seconds, of the stage the progress line fills over. */
  span: [number, number] | null;
  link?: { href: string; label: string } | null;
};

/** Which step is under way: 1 is Proposed, 4 the execute window; past the last step everything reads as done. */
function currentStep(state: ProposalState): number {
  if (state === 'active') return 1;
  if (state === 'timelocked') return 2;
  if (state === 'executable') return 3;
  return 4;
}

/**
 * Proposed, voting, timelock, execute window. Every date and duration is read from the proposal itself (voteEnd,
 * executableAt) and the contract's execution window, never assumed.
 */
export function StageTimeline({
  live,
  proposal: p,
  state,
  now,
}: {
  live: LiveGov;
  proposal: ProposalData;
  state: ProposalState;
  now: number;
}) {
  const voting = p.createdAt !== null ? p.voteEnd - p.createdAt : null;
  const timelock = p.executableAt - p.voteEnd;
  const closes = p.executableAt + live.executionWindow;
  const defeated = state === 'defeated';
  const reason =
    p.forVotes < p.quorum
      ? `fewer than ${amountText(p.quorum, live.token.decimals)} votes for`
      : 'not more for than against';
  const tx = p.executedTx ? explorerTx(live.config.chain, p.executedTx) : null;

  const steps: Step[] = [
    { title: 'Proposed', note: p.createdAt !== null ? dateText(p.createdAt) : '', span: null },
    {
      title: voting !== null ? `Voting · ${durationText(voting)}` : 'Voting',
      note: defeated ? `Defeated: ${reason}` : `Ends ${dateText(p.voteEnd)}`,
      span: p.createdAt !== null ? [p.createdAt, p.voteEnd] : null,
    },
    ...(defeated
      ? []
      : [
          {
            title: `Timelock · ${durationText(timelock)}`,
            note: `Ends ${dateText(p.executableAt)}`,
            span: [p.voteEnd, p.executableAt] as [number, number],
          },
          {
            title: `Execute window · ${durationText(live.executionWindow)}`,
            note:
              state === 'executed'
                ? 'Executed'
                : state === 'expired'
                  ? 'Expired'
                  : state === 'superseded'
                    ? 'Replaced by a newer proposal'
                    : `Closes ${dateText(closes)}`,
            span: [p.executableAt, closes] as [number, number],
            link: tx ? { href: tx, label: 'View transaction' } : null,
          },
        ]),
  ];
  const current = defeated ? steps.length : currentStep(state);

  return (
    <ol className="vtime" aria-label="Stages">
      {steps.map((s, i) => {
        const done = i < current;
        const here = i === current;
        const fill =
          here && s.span
            ? Math.min(1, Math.max(0, (now - s.span[0]) / (s.span[1] - s.span[0])))
            : done
              ? 1
              : 0;
        return (
          <li
            key={s.title}
            className="vtime__step"
            data-state={done ? 'done' : here ? 'current' : 'next'}
            aria-current={here ? 'step' : undefined}
          >
            <span className="vtime__mark" aria-hidden="true">
              {done && <CheckLinear size={16} strokeWidth={2} />}
            </span>
            {i < steps.length - 1 && (
              <span className="vtime__line" aria-hidden="true">
                <m.span
                  className="vtime__fill"
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: i < current ? 1 : here ? fill : 0 }}
                  transition={SPRING.soft}
                />
              </span>
            )}
            <div className="vtime__body">
              <p className="vtime__title">{s.title}</p>
              <p className="vtime__note">
                <Swap k={s.note}>{s.note}</Swap>
              </p>
              {here && s.span && (
                <p className="vtime__count">
                  <Countdown to={s.span[1]} prefix="" suffix="left" />
                </p>
              )}
              {s.link && (
                <a
                  className="vlink vlink--sm"
                  href={s.link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {s.link.label}
                </a>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
