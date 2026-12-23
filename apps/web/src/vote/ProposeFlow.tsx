import { useId, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { AddLinear, ArrowLeftLinear, TrashBinMinimalisticBold } from '../components/icons';
import { getAddress, type Address, type Hex } from 'viem';

import { AutoHeight } from '../components/AutoHeight';
import { Link } from '../components/Link';
import { PresenceBoundary, Reveal, SlideThumb, Swap } from '../components/Presence';
import { VOTE_PATH } from '../content/pages';
import { EVM_ADDRESS_HINT, evmAddressProblem, shortHex } from '../lib/address';
import {
  amountText,
  bpsText,
  decodeCall,
  durationText,
  encodeRules,
  encodeUpgrade,
  joinDescription,
  parseRule,
  pctText,
  RULE_BOUNDS,
  RULE_LABEL,
  ruleValue,
  sameRules,
  stateAt,
  type AccountGov,
  type LiveGov,
  type Parameters,
  type RuleField,
} from '../lib/governance';
import { SPRING, stepVariants } from '../lib/motion';
import { navigate } from '../lib/router';
import { CallCard } from './CallCard';
import { LockHost, type LockRequest } from './LockDialog';
import { useTx } from './useTx';
import { CHECK_HOLD_MS } from '../components/chain/useTx';
import { proposalThreshold, type CodeCheck, type GovActions } from './useGovernance';
import { ErrorLine, TxButton, TxSteps } from '../components/chain/parts';
import { useNow } from '../components/chain/useNow';
import { NotYetNote } from './parts';
import { ProposalText } from './ProposalText';
import { utcDateTimeText } from './time';
import { useNotYet } from './useNotYet';

const TITLE_MAX = 120;
const STEPS = ['Changes', 'Describe', 'Review'] as const;
const FIELDS = Object.keys(RULE_BOUNDS) as RuleField[];

type Change = {
  id: number;
  kind: 'upgrade' | 'rules';
  target: string;
  implementation: string;
  /** Set after the address is checked onchain (on blur): '' when fine, or the problem to show. */
  implProblem: string | null;
  setup: string;
  rules: Record<RuleField, string>;
};

type Mode = 'calls' | 'text';
const MODE_LABEL: Record<Mode, string> = { calls: 'Change contracts', text: 'Text only' };

const isHexData = (s: string) => /^0x([0-9a-fA-F]{2})*$/.test(s.trim());

function freshChange(id: number, live: LiveGov): Change {
  return {
    id,
    // With no known contract an upgrade has nothing to point at, so the draft opens on the rules.
    kind: live.targets.length > 0 ? 'upgrade' : 'rules',
    target: live.targets[0]?.address ?? '',
    implementation: '',
    implProblem: null,
    setup: '',
    rules: Object.fromEntries(
      FIELDS.map((f) => [f, String(ruleValue(live.parameters, f))]),
    ) as Record<RuleField, string>,
  };
}

function rulesOf(c: Change): Parameters | null {
  const out = {} as Parameters;
  for (const f of FIELDS) {
    const r = parseRule(f, c.rules[f]);
    if (r.value === null) return null;
    out[f] = r.value;
  }
  return out;
}

/** The change as a call, or null while it is incomplete or invalid. */
function encode(c: Change, live: LiveGov): { target: Address; data: Hex } | null {
  if (c.kind === 'rules') {
    const p = rulesOf(c);
    if (!p || sameRules(p, live.parameters)) return null;
    return { target: live.config.address, data: encodeRules(p) };
  }
  const target = live.targets.find((t) => t.address === c.target);
  if (!target || evmAddressProblem(c.implementation.trim()) || c.implProblem !== '') return null;
  if (c.setup.trim() && (!isHexData(c.setup) || target.beacon)) return null;
  const setup = c.setup.trim() && c.setup.trim() !== '0x' ? (c.setup.trim() as Hex) : null;
  return {
    target: target.address,
    data: encodeUpgrade(target, getAddress(c.implementation.trim()), setup),
  };
}

function ChangeEditor({
  change: c,
  index,
  live,
  codeCheck,
  onChange,
  onRemove,
}: {
  change: Change;
  index: number;
  live: LiveGov;
  codeCheck: CodeCheck;
  onChange: (patch: Partial<Change>) => void;
  onRemove: (() => void) | null;
}) {
  const id = useId();
  const [setupOpen, setSetupOpen] = useState(!!c.setup);
  const target = live.targets.find((t) => t.address === c.target) ?? null;
  const formatProblem = c.implementation.trim() ? evmAddressProblem(c.implementation.trim()) : null;
  const parsed = rulesOf(c);
  const unchanged = c.kind === 'rules' && parsed !== null && sameRules(parsed, live.parameters);

  const checkImplementation = async () => {
    const a = c.implementation.trim();
    if (!a || evmAddressProblem(a)) return;
    if (target?.implementation && target.implementation.toLowerCase() === a.toLowerCase()) {
      onChange({ implProblem: 'That’s already the current code' });
      return;
    }
    const code = await codeCheck(getAddress(a)).catch(() => null);
    onChange({
      implProblem:
        code === false
          ? 'No contract at this address'
          : code === null
            ? 'Couldn’t check this address. Try again.'
            : '',
    });
  };

  return (
    <li className="vcard vchange">
      <div className="vchange__head">
        <p className="vcall__count">Change {index + 1}</p>
        {onRemove && (
          <button
            type="button"
            className="vdlg__close"
            aria-label={`Remove change ${index + 1}`}
            onClick={onRemove}
          >
            <TrashBinMinimalisticBold size={16} className="ic-glyph ic--red" aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="vseg vseg--two" role="radiogroup" aria-label={`Change ${index + 1} type`}>
        {(['upgrade', 'rules'] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={c.kind === k}
            className="vseg__opt"
            onClick={() => onChange({ kind: k })}
          >
            {c.kind === k && <SlideThumb className="vseg__thumb" group={`change-kind-${c.id}`} />}
            <span className="vseg__label">
              {k === 'upgrade' ? 'Upgrade contract' : 'Voting rules'}
            </span>
          </button>
        ))}
      </div>
      <AutoHeight>
        <Swap k={c.kind} as="div" y={4}>
          {c.kind === 'upgrade' ? (
            <div className="vform">
              <fieldset className="vfield">
                <legend className="vfield__label">Contract</legend>
                {live.targets.length === 0 ? (
                  <span className="vfield__hint">
                    This app knows no Moor contract on this chain yet, so only the voting rules can
                    change here.
                  </span>
                ) : (
                  <div className="vpick">
                    {live.targets.map((t) => (
                      <label key={t.address} className="vpick__opt">
                        <input
                          type="radio"
                          className="sr-only"
                          name={`${id}-target`}
                          value={t.address}
                          checked={c.target === t.address}
                          onChange={() => onChange({ target: t.address, implProblem: null })}
                        />
                        {c.target === t.address && (
                          <SlideThumb className="vpick__thumb" group={`change-target-${c.id}`} />
                        )}
                        <span className="vpick__name">{t.label}</span>
                        <span className="vpick__meta">
                          {shortHex(t.address)} · code{' '}
                          {t.implementation ? shortHex(t.implementation) : 'unknown'}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
              {live.targets.length > 0 && (
                <label className="vfield" htmlFor={`${id}-impl`}>
                  <span className="vfield__label">New implementation address</span>
                  <span
                    className="vfield__box"
                    data-bad={!!formatProblem || !!c.implProblem || undefined}
                  >
                    <input
                      id={`${id}-impl`}
                      spellCheck={false}
                      autoComplete="off"
                      placeholder="0x…"
                      value={c.implementation}
                      onChange={(e) =>
                        onChange({ implementation: e.target.value, implProblem: null })
                      }
                      onBlur={() => void checkImplementation()}
                    />
                  </span>
                  <Reveal show={!!formatProblem || !!c.implProblem}>
                    <span className="verr">
                      {formatProblem ? EVM_ADDRESS_HINT[formatProblem] : c.implProblem}
                    </span>
                  </Reveal>
                </label>
              )}
              {target && !target.beacon && (
                <div className="vform__more">
                  <button
                    type="button"
                    className="vlinkbtn"
                    aria-expanded={setupOpen}
                    onClick={() => setSetupOpen(!setupOpen)}
                  >
                    Setup call (optional)
                  </button>
                  <Reveal show={setupOpen}>
                    <label className="vfield" htmlFor={`${id}-setup`}>
                      <span className="vfield__label">
                        Calldata run right after the upgrade, as hex
                      </span>
                      <textarea
                        id={`${id}-setup`}
                        className="vfield__area vfield__area--mono"
                        spellCheck={false}
                        rows={3}
                        placeholder="0x"
                        value={c.setup}
                        onChange={(e) => onChange({ setup: e.target.value })}
                      />
                      <Reveal show={!!c.setup.trim() && !isHexData(c.setup)}>
                        <span className="verr">
                          Hex data starts with 0x and has an even number of digits.
                        </span>
                      </Reveal>
                    </label>
                  </Reveal>
                </div>
              )}
            </div>
          ) : (
            <div className="vform vform--rules">
              {FIELDS.map((f) => {
                const { unit } = RULE_BOUNDS[f];
                const problem = parseRule(f, c.rules[f]).problem;
                return (
                  <label key={f} className="vfield" htmlFor={`${id}-${f}`}>
                    <span className="vfield__label">
                      {`${RULE_LABEL[f]} (${unit === '%' ? '%' : 'days'})`}
                    </span>
                    <span className="vfield__box" data-bad={!!problem || undefined}>
                      <input
                        id={`${id}-${f}`}
                        inputMode="decimal"
                        autoComplete="off"
                        value={c.rules[f]}
                        onChange={(e) => onChange({ rules: { ...c.rules, [f]: e.target.value } })}
                      />
                    </span>
                    <span className="vfield__hint">
                      Now{' '}
                      {unit === '%'
                        ? `${bpsText(live.parameters[f])}%`
                        : durationText(live.parameters[f])}
                      .
                    </span>
                    <Reveal show={!!problem}>
                      <span className="verr">{problem}</span>
                    </Reveal>
                  </label>
                );
              })}
              <Reveal show={unchanged}>
                <p className="vfield__hint vform__note">
                  These match the rules in force. Change at least one value.
                </p>
              </Reveal>
            </div>
          )}
        </Swap>
      </AutoHeight>
    </li>
  );
}

function Stepper({ step }: { step: number }) {
  return (
    <ol className="vprog" aria-label="Steps">
      {STEPS.map((s, i) => (
        <li
          key={s}
          className="vprog__step"
          data-state={i < step ? 'done' : i === step ? 'current' : 'next'}
          aria-current={i === step ? 'step' : undefined}
        >
          <span className="vprog__dot">{i + 1}</span>
          <span className="vprog__label">{s}</span>
          {i < STEPS.length - 1 && (
            <span className="vprog__line" aria-hidden="true">
              <m.span
                initial={false}
                animate={{ scaleX: i < step ? 1 : 0 }}
                transition={SPRING.soft}
              />
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Make a proposal in three steps: the changes, a title and reason, then a review exactly as voters will see it. */
export function ProposeFlow({
  live,
  account,
  connected,
  actions,
  codeCheck,
  onConnect,
  draft = false,
}: {
  live: LiveGov;
  account: AccountGov | null;
  connected: boolean;
  actions: GovActions | null;
  codeCheck: CodeCheck;
  onConnect: () => void;
  /** Voting isn't open: every step works, but the last one explains why the proposal can't be sent yet. */
  draft?: boolean;
}) {
  const id = useId();
  const notYet = useNotYet();
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [mode, setMode] = useState<Mode>('calls');
  const textOnly = mode === 'text';
  const [changes, setChanges] = useState<Change[]>(() => [freshChange(1, live)]);
  const [title, setTitle] = useState('');
  const [why, setWhy] = useState('');
  const [lockReq, setLockReq] = useState<LockRequest | null>(null);
  const [lockOpen, setLockOpen] = useState(false);
  const submit = useTx();

  const encoded = changes.map((c) => encode(c, live));
  const changesReady = textOnly || encoded.every((e) => e !== null);
  const describeReady =
    title.trim().length > 0 && title.trim().length <= TITLE_MAX && why.trim().length > 0;
  const threshold = proposalThreshold(live);
  const { symbol, decimals, totalSupply } = live.token;
  const locked = account?.locked ?? 0n;
  const met = locked >= threshold && locked > 0n;
  const now = useNow();
  // The contract takes one open proposal per account.
  const openOne = account
    ? live.proposals.find(
        (p) =>
          p.proposer.toLowerCase() === account.address.toLowerCase() &&
          stateAt(p, now, live.executionWindow) === 'active',
      )
    : undefined;

  const go = (next: number) => {
    setDir(next > step ? 1 : -1);
    setStep(next);
  };
  const patch = (cid: number, p: Partial<Change>) =>
    setChanges((list) => list.map((c) => (c.id === cid ? { ...c, ...p } : c)));
  const atLimit = changes.length >= live.maxActions;

  const send = async () => {
    if (!actions) return;
    const calls = textOnly ? [] : encoded.filter((e): e is NonNullable<typeof e> => e !== null);
    const newId = await submit.run((s) =>
      actions.propose(
        calls.map((c) => c.target),
        calls.map((c) => c.data),
        joinDescription(title, why),
        s,
      ),
    );
    if (newId === undefined) return;
    await new Promise((done) => window.setTimeout(done, CHECK_HOLD_MS));
    navigate(`${VOTE_PATH}/${newId}`);
  };

  return (
    <div className="vpropose">
      <Link className="vback" href={VOTE_PATH}>
        <ArrowLeftLinear size={16} aria-hidden="true" />
        All proposals
      </Link>
      <h1 className="vhead__title">New proposal</h1>
      <Stepper step={step} />
      <AutoHeight>
        <AnimatePresence mode="popLayout" initial={false} custom={dir}>
          <m.div
            key={step}
            custom={dir}
            variants={stepVariants}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            <PresenceBoundary>
              {step === 0 && (
                <div className="vpropose__step">
                  <div className="vseg vseg--two" role="radiogroup" aria-label="Proposal type">
                    {(['calls', 'text'] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        role="radio"
                        aria-checked={mode === k}
                        className="vseg__opt"
                        onClick={() => setMode(k)}
                      >
                        {mode === k && <SlideThumb className="vseg__thumb" group="propose-mode" />}
                        <span className="vseg__label">{MODE_LABEL[k]}</span>
                      </button>
                    ))}
                  </div>
                  <AutoHeight>
                    <Swap k={mode} as="div" y={4}>
                      {textOnly ? (
                        <p className="vfield__hint">
                          Holders vote on your title and text. No contract is called.
                        </p>
                      ) : (
                        <div className="vpropose__calls">
                          <ul className="vchanges">
                            {changes.map((c, i) => (
                              <ChangeEditor
                                key={c.id}
                                change={c}
                                index={i}
                                live={live}
                                codeCheck={codeCheck}
                                onChange={(p) => patch(c.id, p)}
                                onRemove={
                                  changes.length > 1
                                    ? () => setChanges((l) => l.filter((x) => x.id !== c.id))
                                    : null
                                }
                              />
                            ))}
                          </ul>
                          <button
                            type="button"
                            className="act act--sm act--quiet vbtn"
                            disabled={atLimit}
                            onClick={() =>
                              setChanges((l) => [...l, freshChange((l.at(-1)?.id ?? 0) + 1, live)])
                            }
                          >
                            <AddLinear size={16} aria-hidden="true" />
                            <Swap k={String(atLimit)}>
                              {atLimit
                                ? `${live.maxActions} changes is the limit`
                                : 'Add another change'}
                            </Swap>
                          </button>
                        </div>
                      )}
                    </Swap>
                  </AutoHeight>
                  <div className="vpropose__nav">
                    <Reveal show={!changesReady} className="vpropose__why">
                      <p id={`${id}-why-not`}>Finish the change above to go on.</p>
                    </Reveal>
                    <button
                      type="button"
                      className="act act--sm act--accent vbtn"
                      disabled={!changesReady}
                      aria-describedby={changesReady ? undefined : `${id}-why-not`}
                      onClick={() => go(1)}
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
              {step === 1 && (
                <div className="vpropose__step vform">
                  <label className="vfield" htmlFor={`${id}-title`}>
                    <span className="vfield__label">
                      Title
                      <span
                        className="vfield__count"
                        data-over={title.trim().length > TITLE_MAX || undefined}
                      >
                        {title.trim().length}/{TITLE_MAX}
                      </span>
                    </span>
                    <span className="vfield__box">
                      <input
                        id={`${id}-title`}
                        value={title}
                        maxLength={TITLE_MAX + 20}
                        onChange={(e) => setTitle(e.target.value.replace(/\n/g, ' '))}
                      />
                    </span>
                  </label>
                  <label className="vfield" htmlFor={`${id}-why`}>
                    <span className="vfield__label">{textOnly ? 'Text' : 'Why'}</span>
                    <textarea
                      id={`${id}-why`}
                      className="vfield__area"
                      rows={8}
                      placeholder={
                        textOnly
                          ? 'What should holders agree on, and why?'
                          : 'What does this change, why, and where can people check the new code?'
                      }
                      value={why}
                      onChange={(e) => setWhy(e.target.value)}
                    />
                  </label>
                  <div className="vpropose__nav">
                    <button
                      type="button"
                      className="act act--sm act--quiet vbtn"
                      onClick={() => go(0)}
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      className="act act--sm act--accent vbtn"
                      disabled={!describeReady}
                      onClick={() => go(2)}
                    >
                      Review
                    </button>
                  </div>
                </div>
              )}
              {step === 2 && (
                <div className="vpropose__step">
                  <h2 className="vsection__title">{title.trim()}</h2>
                  <ProposalText text={why} />
                  {textOnly ? (
                    <section className="vcard vnochange" aria-label="What this changes">
                      <p className="vcard__title">No onchain changes</p>
                      <p className="vdesc__empty">
                        Passing it records the result. Nothing onchain changes, and no one is bound
                        to act on it.
                      </p>
                    </section>
                  ) : (
                    <div className="vcalls">
                      {encoded.map(
                        (e, i) =>
                          e && (
                            <CallCard
                              key={i}
                              index={i}
                              total={encoded.length}
                              live={live}
                              call={decodeCall(e.target, e.data, {
                                governance: live.config.address,
                                known: live.targets,
                              })}
                            />
                          ),
                      )}
                    </div>
                  )}
                  <div className="vneed" data-ok={(met && !openOne) || undefined}>
                    {draft ? (
                      <p>
                        This is how voters would see your proposal. It can’t be sent until voting
                        opens; then anyone with {bpsText(live.parameters.proposalThresholdBps)}% of
                        the supply locked can submit it.
                      </p>
                    ) : !connected ? (
                      <p>Connect a wallet to see whether you have enough locked to propose.</p>
                    ) : openOne ? (
                      <p>
                        Your proposal {openOne.id.toString()} is still open for votes. You can make
                        another after {utcDateTimeText(openOne.voteEnd)}.
                      </p>
                    ) : met ? (
                      <p>
                        You have {pctText(locked, totalSupply)}% of the supply locked. Proposing
                        needs {bpsText(live.parameters.proposalThresholdBps)}%.
                      </p>
                    ) : (
                      <p>
                        You need {amountText(threshold - locked, decimals)} more {symbol} locked to
                        propose.{' '}
                        <button
                          type="button"
                          className="vlinkbtn"
                          disabled={!actions || !account}
                          onClick={() => {
                            setLockReq({ mode: 'lock', n: (lockReq?.n ?? 0) + 1 });
                            setLockOpen(true);
                          }}
                        >
                          Lock more
                        </button>
                      </p>
                    )}
                  </div>
                  <p className="vdlg__note">
                    Your locked tokens stay locked until this vote ends,{' '}
                    {durationText(live.parameters.votingPeriod)} after you submit.
                  </p>
                  <div className="vpropose__nav">
                    <button
                      type="button"
                      className="act act--sm act--quiet vbtn"
                      disabled={submit.busy}
                      onClick={() => go(1)}
                    >
                      Back
                    </button>
                    {draft ? (
                      <button
                        type="button"
                        className="act act--sm act--accent vbtn is-notyet"
                        {...notYet.button}
                      >
                        Submit proposal
                      </button>
                    ) : connected ? (
                      <TxButton
                        phase={submit.phase}
                        idle="Submit proposal"
                        done="Submitted"
                        disabled={!met || !!openOne || !actions || !changesReady || !describeReady}
                        onClick={() => void send()}
                      />
                    ) : (
                      <button
                        type="button"
                        className="act act--sm act--accent vbtn"
                        onClick={onConnect}
                      >
                        Connect a wallet
                      </button>
                    )}
                  </div>
                  <ErrorLine text={submit.error} />
                  <TxSteps txs={[submit]} />
                  <NotYetNote notYet={notYet}>
                    Nothing was sent. Proposals open once the Moor token is set in Governance.
                  </NotYetNote>
                </div>
              )}
            </PresenceBoundary>
          </m.div>
        </AnimatePresence>
      </AutoHeight>
      <LockHost
        request={lockReq}
        open={lockOpen}
        onClose={() => setLockOpen(false)}
        token={live.token}
        account={account}
        actions={actions}
      />
    </div>
  );
}
