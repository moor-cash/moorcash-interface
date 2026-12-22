import { useId, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { ArrowLeftLinear, CheckLinear } from '../components/icons';

import { AutoHeight } from '../components/AutoHeight';
import { Stepper } from '../components/chain/Stepper';
import { approvalStages, CHECK_HOLD_MS, useTx } from '../components/chain/useTx';
import { Link } from '../components/Link';
import { Reveal } from '../components/Presence';
import { RELAYERS_PATH, VOTE_PATH } from '../content/pages';
import { amountText, bpsText, durationText } from '../lib/format';
import { hostOf, type LiveRegistry, type RelayerAccount } from '../lib/relayers';
import { REGISTRY_FAILED } from '../lib/relayersTx';
import { navigate } from '../lib/router';
import { toUnits } from '../lib/units';
import { cleanAmount, plainAmount, stakeHint } from './rules';
import { DemoNote } from './DemoNote';
import { useUrlCheck } from './hooks';
import { StatusLine } from './PreLaunch';
import { UrlField } from './UrlField';
import type { FeeProbe, RelayerActions } from './useRelayers';
import { Card, ErrorLine, TxButton, TxSteps } from '../components/chain/parts';
import { Term } from '../components/InfoTip';
import { termLabel } from '../components/termLabel';
import { TIPS } from './tips';
import { stepVariants } from '../lib/motion';

const NOT_SET = 'Not set yet';

function RuleTerm({ children, tip }: { children: string; tip?: string }) {
  return (
    <dt>
      {tip ? (
        <Term tip={tip} label={termLabel(children)}>
          {children}
        </Term>
      ) : (
        children
      )}
    </dt>
  );
}

function Rules({ live }: { live: LiveRegistry | null }) {
  if (!live)
    return (
      <Card title="Rules" className="rl-rules">
        <dl className="vlock__rows rl-rules__rows">
          <div>
            <RuleTerm>Minimum stake</RuleTerm>
            <dd className="rl-rules__unset">{NOT_SET}</dd>
          </div>
          <div>
            <RuleTerm tip={TIPS.unstake}>Unstake wait</RuleTerm>
            <dd className="rl-rules__unset">{NOT_SET}</dd>
          </div>
          <div>
            <RuleTerm>Burn per relay</RuleTerm>
            <dd className="rl-rules__unset">{NOT_SET}</dd>
          </div>
          <div>
            <RuleTerm>Slashing</RuleTerm>
            <dd>None. Stake is never slashed.</dd>
          </div>
        </dl>
        <p className="vlock__foot">
          Set at deployment. Only a passed Governance vote can change them, after its timelock.{' '}
          <Link className="vlink" href={VOTE_PATH}>
            Open Governance
          </Link>
        </p>
      </Card>
    );
  const { rules } = live;
  const { symbol, decimals } = rules.token;
  return (
    <Card title="Rules, read from the registry" className="rl-rules">
      <dl className="vlock__rows rl-rules__rows">
        <div>
          <RuleTerm>Minimum stake</RuleTerm>
          <dd>
            {amountText(rules.minStake, decimals)} {symbol}
          </dd>
        </div>
        <div>
          <RuleTerm tip={TIPS.unstake}>Unstake wait</RuleTerm>
          <dd>{durationText(rules.unstakeDelay)}</dd>
        </div>
        <div>
          <RuleTerm>Burn per relay</RuleTerm>
          <dd>
            {rules.burnBps !== null
              ? `${bpsText(rules.burnBps)}% of each relayer fee, from your stake`
              : 'None configured'}
          </dd>
        </div>
        <div>
          <RuleTerm>Slashing</RuleTerm>
          <dd>None. Stake is never slashed.</dd>
        </div>
      </dl>
      <p className="vlock__foot">
        Only a passed Governance vote can change these, after its timelock.{' '}
        <Link className="vlink" href={VOTE_PATH}>
          Open Governance
        </Link>
      </p>
    </Card>
  );
}

const AGENT_GUIDE_URL =
  'https://github.com/moor-cash/moorcash-relayer/blob/main/docs/operations.md';

function Before({ burn }: { burn: boolean }) {
  return (
    <Card title="Before you register" className="rl-before">
      <ul className="vdlg__notes">
        <li>
          Install the Relayer Agent on a server you control, following the{' '}
          <Link className="vlink" href={AGENT_GUIDE_URL}>
            setup guide
          </Link>
          . It runs the relayer, restarts it when it stops, and alerts you when gas money or stake
          runs low.
        </li>
        <li>
          Give it a public https address. The agent publishes your fee list there, at{' '}
          <code>/fees</code>.
        </li>
        <li>
          Register from the wallet your agent sends from.
          {burn && ' The burn comes out of the stake of whoever sends through the relay router.'}
        </li>
        <li>You’re responsible for following the law that applies to you.</li>
      </ul>
    </Card>
  );
}

function Form({
  live,
  account,
  actions,
  probe,
  onDone,
}: {
  live: LiveRegistry;
  account: RelayerAccount;
  actions: RelayerActions | null;
  probe: FeeProbe;
  onDone: (staked: bigint) => void;
}) {
  const id = useId();
  const { rules } = live;
  const { symbol, decimals } = rules.token;
  const [url, setUrl] = useState('');
  const [text, setText] = useState(() => plainAmount(rules.minStake, decimals));
  const [allowed, setAllowed] = useState(account.allowance);
  const check = useUrlCheck({
    url,
    others: live.relayers,
    me: account.address,
    allowLocalHttp: live.config.chain === 'local',
    probe,
  });
  const approve = useTx(REGISTRY_FAILED);
  const reg = useTx(REGISTRY_FAILED);
  const amount = toUnits(text || '0', decimals);
  const hint = stakeHint(amount, rules.minStake, account.wallet, rules.token);
  const needsAllow = amount > 0n && amount > allowed;
  const busy = approve.busy || reg.busy;
  const shown = amountText(amount, decimals, 6);

  const submit = () => {
    if (!actions) return;
    if (needsAllow) {
      void approve
        .run(async (s) => {
          await actions.approve(amount, s);
          return true;
        }, approvalStages(symbol))
        .then((ok) => ok && window.setTimeout(() => setAllowed(amount), CHECK_HOLD_MS));
      return;
    }
    void reg
      .run(async (s) => {
        await actions.register(url, amount, s);
        return true;
      })
      .then((ok) => ok && window.setTimeout(() => onDone(amount), CHECK_HOLD_MS));
  };

  return (
    <Card title="Register" className="rl-join__form">
      <UrlField value={url} onChange={setUrl} check={check} disabled={busy} />
      <Reveal show={check.ready}>
        <m.div variants={stepVariants} custom={1} initial="initial" animate="animate">
          <div className="rl-join__register">
            <div className="vfield">
              <label className="vfield__label" htmlFor={`${id}-amt`}>
                Amount
              </label>
              <span className="vfield__box" data-bad={hint.block || undefined}>
                <input
                  id={`${id}-amt`}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0"
                  value={text}
                  disabled={busy}
                  onChange={(e) => setText(cleanAmount(e.target.value, decimals))}
                />
                <span className="vfield__unit">{symbol}</span>
                <button
                  type="button"
                  className="vfield__max"
                  disabled={busy || account.wallet === 0n}
                  onClick={() => setText(plainAmount(account.wallet, decimals))}
                >
                  Max
                </button>
              </span>
              <span className="vfield__hint">
                In your wallet: {amountText(account.wallet, decimals)} {symbol}
              </span>
            </div>
            <p className={hint.block ? 'verr' : 'rl-hint'} role={hint.block ? 'alert' : undefined}>
              {hint.text}
            </p>
            {account.wallet < rules.minStake && !hint.block && (
              <p className="rl-hint">
                Your wallet holds less than the minimum. You can register with less and add stake
                later.
              </p>
            )}
          </div>
        </m.div>
      </Reveal>
      <Reveal show={check.ready && !hint.block}>
        <m.div variants={stepVariants} custom={1} initial="initial" animate="animate">
          <div className="rl-join__register">
            <TxButton
              wide
              phase={needsAllow ? approve.phase : reg.phase}
              idle={
                needsAllow
                  ? `Allow ${shown} ${symbol}`
                  : check.probe.kind === 'fail'
                    ? 'Register anyway'
                    : 'Register'
              }
              done={needsAllow ? 'Allowed' : 'Registered'}
              disabled={!actions || !check.ready || hint.block}
              onClick={submit}
            />
            <ErrorLine text={approve.error || reg.error} />
            <TxSteps txs={[approve, reg]} />
          </div>
        </m.div>
      </Reveal>
    </Card>
  );
}

const PREVIEW_DECIMALS = 18;
const NOT_SENT =
  'Nothing was sent: the registry isn’t deployed yet. The URL check above already works.';

/**
 * Before the registry exists: the same URL, stake and register steps, with the URL checks running for real. Nothing
 * can be sent, so the last step says so when pressed instead of hiding the form.
 */
function PreviewForm({ probe }: { probe: FeeProbe }) {
  const id = useId();
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [tried, setTried] = useState(false);
  const check = useUrlCheck({ url, others: [], me: null, allowLocalHttp: false, probe });
  const amount = toUnits(text || '0', PREVIEW_DECIMALS);

  return (
    <Card title="Register" className="rl-join__form">
      <UrlField value={url} onChange={setUrl} check={check} />
      <div className="vfield">
        <label className="vfield__label" htmlFor={`${id}-amt`}>
          Amount
        </label>
        <span className="vfield__box">
          <input
            id={`${id}-amt`}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={text}
            onChange={(e) => setText(cleanAmount(e.target.value, PREVIEW_DECIMALS))}
          />
          <span className="vfield__unit">Stake token</span>
        </span>
      </div>
      <div className="rl-join__register">
        <Stepper
          steps={[
            { label: 'Allow the stake token', phase: 'pending' },
            { label: 'Register', phase: 'pending' },
          ]}
        />
        <button
          type="button"
          className="act act--sm act--accent vbtn vbtn--wide is-notyet"
          aria-disabled="true"
          onClick={() => setTried(true)}
        >
          {amount > 0n ? 'Allow and register' : 'Register'}
        </button>
        <DemoNote show={tried} text={NOT_SENT} />
      </div>
    </Card>
  );
}

/** /relayers/join: the rules from the chain, then URL, stake and register on one page. */
export function JoinFlow({
  live,
  account,
  connected,
  actions,
  onConnect,
  probe,
}: {
  /** Null before the registry is deployed: the whole flow shows, and the last step explains why it can't send. */
  live: LiveRegistry | null;
  account: RelayerAccount | null;
  connected: boolean;
  actions: RelayerActions | null;
  onConnect: () => void;
  probe: FeeProbe;
}) {
  const [done, setDone] = useState<{ staked: bigint } | null>(null);
  let key: string;
  let body;
  if (!live) {
    key = 'preview';
    body = <PreviewForm probe={probe} />;
  } else if (done && account) {
    const { symbol, decimals } = live.rules.token;
    key = 'done';
    body = (
      <div className="vcard rl-done">
        <span className="rl-done__mark">
          <CheckLinear size={24} strokeWidth={2} />
        </span>
        <p className="rl-done__title">You’re registered.</p>
        <p>
          {done.staked >= live.rules.minStake
            ? 'Your stake meets the minimum, so the app offers you once your fee list answers.'
            : `You’re listed but not offered until your stake reaches ${amountText(live.rules.minStake, decimals)} ${symbol}.`}
        </p>
        <button
          type="button"
          className="act act--sm act--accent vbtn"
          onClick={() => navigate(`${RELAYERS_PATH}/${account.address}`)}
        >
          Open your relayer page
        </button>
      </div>
    );
  } else if (!connected) {
    key = 'connect';
    body = (
      <div className="vcard rl-connect">
        <p>Connect the wallet your agent sends from. It becomes the registered address.</p>
        <button type="button" className="act act--sm act--accent vbtn" onClick={onConnect}>
          Connect wallet
        </button>
      </div>
    );
  } else if (!account) {
    key = 'reading';
    body = (
      <div className="vcard rl-connect" aria-busy="true">
        <span className="vghost vghost--title" />
        <span className="vghost vghost--meta" />
      </div>
    );
  } else if (account.registered) {
    key = 'registered';
    body = (
      <div className="vcard rl-connect">
        <p>This wallet is already registered as {hostOf(account.url) ?? account.url}.</p>
        <Link className="vlink" href={`${RELAYERS_PATH}/${account.address}`}>
          Manage it
        </Link>
      </div>
    );
  } else {
    key = 'form';
    body = (
      <Form
        live={live}
        account={account}
        actions={actions}
        probe={probe}
        onDone={(staked) => setDone({ staked })}
      />
    );
  }

  return (
    <div className="rl-join">
      <Link className="vback" href={RELAYERS_PATH}>
        <ArrowLeftLinear size={16} aria-hidden="true" />
        All relayers
      </Link>
      {!live && <StatusLine />}
      <h1 className="vhead__title">Run a Relayer Agent</h1>
      <p className="rl-join__lead">
        A Relayer Agent sends people’s private transactions, pays the gas and earns the fee each one
        agrees to. It works unattended, and anyone can run one. Moor will run one too, under the
        same rules and with no head start.
      </p>
      <Before burn={!!live?.rules.router} />
      <Rules live={live} />
      <AutoHeight>
        <AnimatePresence mode="wait" initial={false}>
          <m.div
            key={key}
            variants={stepVariants}
            custom={1}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            {body}
          </m.div>
        </AnimatePresence>
      </AutoHeight>
    </div>
  );
}
