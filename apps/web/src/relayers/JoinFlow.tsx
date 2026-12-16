import { useId, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { ArrowLeft, ArrowRight, Check } from '@phosphor-icons/react';

import { AutoHeight } from '../components/AutoHeight';
import { Stepper, type StepPhase } from '../components/chain/Stepper';
import { useTx } from '../components/chain/useTx';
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
import { Card, ErrorLine, TxButton } from '../components/chain/parts';
import { stepVariants } from '../lib/motion';

const NOT_SET = 'Set when the registry is deployed';

function Rules({ live }: { live: LiveRegistry | null }) {
  if (!live)
    return (
      <Card title="Rules" className="rl-rules">
        <dl className="vlock__rows rl-rules__rows">
          <div>
            <dt>Minimum stake</dt>
            <dd className="rl-rules__unset">{NOT_SET}</dd>
          </div>
          <div>
            <dt>Unstake wait</dt>
            <dd className="rl-rules__unset">{NOT_SET}</dd>
          </div>
          <div>
            <dt>Burn per relay</dt>
            <dd className="rl-rules__unset">{NOT_SET}</dd>
          </div>
          <div>
            <dt>Slashing</dt>
            <dd>None. Stake is never slashed.</dd>
          </div>
        </dl>
        <p className="vlock__foot">
          Once the registry is deployed, these are read from it and fixed in the contract. Only a
          passed Governance vote, after its timelock, can upgrade it.{' '}
          <Link className="vlink" href={VOTE_PATH}>
            Vote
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
          <dt>Minimum stake</dt>
          <dd>
            {amountText(rules.minStake, decimals)} {symbol}
          </dd>
        </div>
        <div>
          <dt>Unstake wait</dt>
          <dd>{durationText(rules.unstakeDelay)}</dd>
        </div>
        <div>
          <dt>Burn per relay</dt>
          <dd>
            {rules.burnBps !== null
              ? `${bpsText(rules.burnBps)}% of each relayer fee, taken from your stake`
              : 'None configured'}
          </dd>
        </div>
        <div>
          <dt>Slashing</dt>
          <dd>None. Stake is never slashed.</dd>
        </div>
      </dl>
      <p className="vlock__foot">
        These rules are fixed in the contract. Only a passed Governance vote, after its timelock,
        can upgrade it.{' '}
        <Link className="vlink" href={VOTE_PATH}>
          Vote
        </Link>
      </p>
    </Card>
  );
}

function Before({ burn }: { burn: boolean }) {
  return (
    <Card title="Before you register" className="rl-before">
      <ul className="vdlg__notes">
        <li>
          Run the relayer software on a server you control. The reference relayer and its API are in
          their own repository.
        </li>
        <li>
          Serve your fee list at your URL plus <code>/fees</code> over https, readable from any site
          (<code>Access-Control-Allow-Origin: *</code>).
        </li>
        <li>
          Register from the wallet your relayer sends from.
          {burn && ' The burn comes out of the stake of whoever sends through the relay router.'}
        </li>
        <li>You&apos;re responsible for following the law that applies to you.</li>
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
  const allowPhase: StepPhase = !needsAllow
    ? 'done'
    : approve.phase === 'idle'
      ? 'pending'
      : approve.phase;
  const regPhase: StepPhase = reg.phase === 'idle' ? 'pending' : reg.phase;
  const shown = amountText(amount, decimals, 6);

  const submit = () => {
    if (!actions) return;
    if (needsAllow) {
      void approve
        .run(async (s) => {
          await actions.approve(amount, s);
          return true;
        })
        .then((ok) => ok && setAllowed(amount));
      return;
    }
    void reg
      .run(async (s) => {
        await actions.register(url, amount, s);
        return true;
      })
      .then((ok) => ok && onDone(amount));
  };

  return (
    <div className="rl-join__form">
      <Card title="Your URL">
        <UrlField value={url} onChange={setUrl} check={check} disabled={busy} />
      </Card>
      <Reveal show={check.ready}>
        <m.div variants={stepVariants} custom={1} initial="initial" animate="animate">
          <Card title="Stake">
            <label className="vfield" htmlFor={`${id}-amt`}>
              <span className="vfield__label">Amount</span>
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
            </label>
            <p className={hint.block ? 'verr' : 'rl-hint'} role={hint.block ? 'alert' : undefined}>
              {hint.text}
            </p>
            {account.wallet < rules.minStake && !hint.block && (
              <p className="rl-hint">
                Your wallet holds less than the minimum. You can register with less and add stake
                later.
              </p>
            )}
          </Card>
        </m.div>
      </Reveal>
      <Reveal show={check.ready && !hint.block}>
        <m.div variants={stepVariants} custom={1} initial="initial" animate="animate">
          <Card title="Register">
            <div className="rl-join__register">
              {amount > 0n && (
                <Stepper
                  steps={[
                    { label: `Allow ${symbol}`, phase: allowPhase },
                    { label: 'Register', phase: regPhase },
                  ]}
                />
              )}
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
                sending={needsAllow ? 'Allowing…' : 'Registering…'}
                done={needsAllow ? 'Allowed' : 'Registered'}
                disabled={!actions || !check.ready || hint.block}
                onClick={submit}
              />
              <ErrorLine text={approve.error || reg.error} />
              {amount > 0n && (
                <p className="vdlg__note">
                  Two wallet confirmations when you stake: one to allow the registry to take{' '}
                  {symbol}, one to register.
                </p>
              )}
            </div>
          </Card>
        </m.div>
      </Reveal>
    </div>
  );
}

const PREVIEW_DECIMALS = 18;
const NOT_SENT =
  "The relayer registry isn't deployed yet, so there's nothing to register with. Nothing was sent. The URL check above works today, so you can get your server ready.";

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
    <div className="rl-join__form">
      <Card title="Your URL">
        <UrlField value={url} onChange={setUrl} check={check} />
      </Card>
      <Card title="Stake">
        <label className="vfield" htmlFor={`${id}-amt`}>
          <span className="vfield__label">Amount</span>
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
          <span className="vfield__hint">
            The stake token and the minimum are set when the registry is deployed.
          </span>
        </label>
      </Card>
      <Card title="Register">
        <div className="rl-join__register">
          <Stepper
            steps={[
              { label: 'Allow the stake token', phase: 'pending' },
              { label: 'Register', phase: 'pending' },
            ]}
          />
          <button
            type="button"
            className="act act--sm act--accent vbtn vbtn--wide"
            onClick={() => setTried(true)}
          >
            {amount > 0n ? 'Allow and register' : 'Register'}
          </button>
          <DemoNote show={tried} text={NOT_SENT} />
          <p className="vdlg__note">
            Once it&apos;s live, staking takes two wallet confirmations: one to allow the registry
            to take the token, one to register. Connect the wallet your relayer sends from; it
            becomes the registered address.
          </p>
        </div>
      </Card>
    </div>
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
          <Check size={22} weight="bold" aria-hidden="true" />
        </span>
        <p className="rl-done__title">You&apos;re registered.</p>
        <p>
          {done.staked >= live.rules.minStake
            ? 'Your stake meets the minimum, so the app offers you once your fee list answers.'
            : `You're listed but not offered until your stake reaches ${amountText(live.rules.minStake, decimals)} ${symbol}.`}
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
        <p>Connect the wallet your relayer sends from. It becomes the registered address.</p>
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
          <ArrowRight size={16} aria-hidden="true" />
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
        <ArrowLeft size={16} aria-hidden="true" />
        All relayers
      </Link>
      {!live && <StatusLine />}
      <h1 className="vhead__title">Run a relayer</h1>
      <p className="rl-join__lead">
        A relayer takes proofs from people&apos;s browsers, sends them to the chain and pays the
        gas. It earns the fee each user agrees to, in the chain&apos;s native coin. Moor runs none
        and takes no share of the fee.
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
