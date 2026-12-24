import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';

import { FeeIncrease } from '../components/FeeIncrease';
import { AltArrowDownLinear } from '../components/icons';
import { Term } from '../components/InfoTip';
import { TokenIcon } from '../components/Logos';
import { Reveal, SlideViews } from '../components/Presence';
import { daysToEarn, rateOver, type VaultFacts } from '../lib/earn';
import type { EarnVault } from '../lib/earnVaults';
import { localToken, relayerFeeFacts, useLocalAction } from '../lib/localAction';
import {
  allText,
  amountLength,
  chainOf,
  decimalsOf,
  FEE,
  feePct,
  floorTo,
  fmt,
  paid as feePaid,
  poolAction,
  shareText,
  shortAmount,
  toInput,
  tokenInfo,
  usd,
  usdOf,
  usdText,
  type Symbol,
} from '../lib/market';
import { usePhone } from '../lib/motion';
import { usePoolLive } from '../lib/pool';
import { useMask, useSession } from '../lib/session';
import { minOutFor, swapRelayFees } from '../lib/split';
import { fromUnits } from '../lib/units';
import { planProblem, type PlanProblem } from '../private/feeNoteShort';
import type { LocalPool, LocalSwapParams, LocalSwapPlan, SwapStep } from '../private/localPool';
import { resultAmount, useInlineRun } from '../swap/inlineRun';
import { ActionButton, FeeCell, WalletWarning } from '../swap/parts';
import { drawRelay, relayerPart, useFeePricing, useRelay, walletChoice } from '../swap/privacy';
import { relayerRow, useDepositFirst, useDepositForFees } from '../swap/rows';
import { TIPS } from '../swap/tips';
import { baseUnits, QUOTE_REFRESH_MS, useLocalQuote } from '../swap/useLocalQuote';
import { EarnResult, type Receipt } from './EarnResult';
import { Head, MoreToggle, Rows, VaultLink } from './pieces';
import { bigUsd, daysText, rateText } from './text';
import { useFocusIn } from './useFocusIn';

export type EarnMode = 'deposit' | 'withdraw';

const STEPS = ['amount', 'review', 'done'] as const;
type Step = (typeof STEPS)[number];

/** What someone will receive: rounded down, with every place of a small amount, so a fee never vanishes in it. */
const exactly = (n: number) => fmt(floorTo(n, n < 100 ? 6 : 2), 6);

const SHARES: [string, number][] = [
  ['25%', 0.25],
  ['50%', 0.5],
  ['75%', 0.75],
  ['Max', 1],
];

/**
 * Puts money from the private balance into the vault or takes it back, each a Private Swap whose route is the vault's
 * own call: first the amount, then a look at what it costs and brings, and once it is through, what came of it. A
 * withdrawal is typed in the vault's asset, the figure people think in, and turned into shares here.
 */
export function EarnForm({
  vault,
  facts,
  mode,
  busyRef,
  onBack,
  onClose,
}: {
  vault: EarnVault;
  facts: VaultFacts | null;
  mode: EarnMode;
  /** Set while a transaction is on its way, so the dialog knows not to close by accident. */
  busyRef: RefObject<boolean>;
  /** Back to the vault: from the amount, and from the result. */
  onBack: () => void;
  onClose: () => void;
}) {
  const { chain, privateBalance, settings, walletShort } = useSession();
  const mask = useMask();
  const uid = useId();
  const local = useLocalAction();
  const live = usePoolLive();
  const native = chainOf(chain).native;
  const depositing = mode === 'deposit';
  const [{ step, dir }, setStep] = useState<{ step: Step; dir: number }>({
    step: 'amount',
    dir: 1,
  });
  const go = (next: Step) =>
    setStep((now) => ({
      step: next,
      dir: STEPS.indexOf(next) >= STEPS.indexOf(now.step) ? 1 : -1,
    }));
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [more, setMore] = useState(false);
  // Once confirmed, the sender's note closes and the steps open in its room. The view keeps the height it had, or the
  // dialog would shrink only to grow again.
  const reviewed = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState(0);
  // Opens on what they have: the coin, where the private balance holds none of the vault's own asset.
  const [paidIn, setPaidIn] = useState<Symbol>(() =>
    !privateBalance[vault.asset] && privateBalance[native] ? native : vault.asset,
  );
  const [amount, setAmount] = useState('');
  // Max stays "everything" while the share price moves on under the figure it typed.
  const [all, setAll] = useState(false);
  const typeAmount = (v: string) => {
    setAmount(v);
    setAll(false);
  };
  const run = useInlineRun();
  const phone = usePhone();
  const running = run.phase === 'running';
  useEffect(() => {
    busyRef.current = running;
    return () => {
      busyRef.current = false;
    };
  }, [busyRef, running]);
  // Locked, or on another network, there is no balance to show here; the vault's own view says how to open it.
  const gone = !local.pool && !running;
  useEffect(() => {
    if (gone) onBack();
  }, [gone, onBack]);

  const from = depositing ? paidIn : vault.symbol;
  const to = depositing ? vault.symbol : vault.asset;
  const shown = depositing ? paidIn : vault.asset;
  const sharePrice = facts?.now.price ?? null;
  const shares = privateBalance[vault.symbol] ?? 0;
  const deposited = sharePrice === null ? 0 : floorTo(shares * sharePrice, 6);
  const balance = depositing ? (privateBalance[paidIn] ?? 0) : deposited;
  const value = parseFloat(amount) || 0;
  const over = !all && value > balance;
  // All of a deposit means every share, so no dust stays behind.
  const sold = depositing
    ? amount
    : all || (value > 0 && value >= deposited)
      ? allText(shares)
      : sharePrice
        ? toInput(value / sharePrice, 18)
        : '';

  const relay = useRelay();
  const relayFee = relay.relay === 'network' ? relay.fee : 0;
  const pricing = useFeePricing(relayFee, from);
  const {
    quote: fresh,
    previous,
    failed,
    loading,
    silent,
    refresh,
  } = useLocalQuote(from, to, over ? '' : sold, relayFee);
  const idle = run.phase === 'idle';
  useEffect(() => {
    if (!idle || loading || !(value > 0)) return;
    const id = window.setTimeout(refresh, QUOTE_REFRESH_MS);
    return () => window.clearTimeout(id);
  }, [idle, loading, value, refresh]);
  const quote = fresh ?? previous;
  const stale = !fresh && !!previous;

  const minOut = quote ? minOutFor(quote.amountOut, settings.slippage) : 0n;
  const params: LocalSwapParams = {
    from: localToken(from),
    to: localToken(to),
    amount: sold,
    minOut,
    recipients: [],
  };
  let plan: LocalSwapPlan | null = null;
  let planned: PlanProblem | null = null;
  if (local.pool && quote && value > 0 && !over) {
    try {
      plan = local.pool.planSwap(params, relayFee);
    } catch (e) {
      planned = planProblem(e, 'Can’t use this amount');
    }
  }
  const transactions = plan ? plan.merges + 1 : 1;
  const ownFee = plan?.ownFee ?? null;
  const relayerFees = relayerPart(relay, transactions - (ownFee ? (plan?.merges ?? 0) : 0));
  const mergeFees = ownFee
    ? relayerPart(relay, 0, { fee: ownFee, token: from, plannedFee: relayFee })
    : null;
  const relayFees = plan?.inRoute ? 0 : swapRelayFees(relayFee, transactions);
  const depositFirst = useDepositFirst()(paidIn);
  const depositForFees = useDepositForFees()(relayFees);

  const liquidity = facts?.lending?.liquidity ?? null;
  const short = !depositing && !over && liquidity !== null && value > liquidity;

  // The amount view asks only whether the amount can be used; prices and fees are the review's.
  let pickLabel = 'Review';
  let pickRun: (() => void) | null = () => go('review');
  if (depositing && (balance === 0 || over)) {
    pickLabel = `Add ${paidIn} to your private balance`;
    pickRun = depositFirst || null;
  } else if (over) {
    pickLabel = 'More than you deposited';
    pickRun = null;
  } else if (!value) {
    pickLabel = 'Enter an amount';
    pickRun = null;
  } else if (short) {
    pickLabel = 'More than the vault can pay now';
    pickRun = null;
  }
  const pick = poolAction(live, pickLabel, !pickRun);

  const retry = failed === 'quote-failed' ? refresh : null;
  let label = depositing ? 'Confirm deposit' : 'Confirm withdrawal';
  let disabled = true;
  if (over) label = depositing ? `Not enough private ${paidIn}` : 'More than you deposited';
  else if (loading && !quote) label = silent ? 'Waiting for the network…' : 'Getting a quote…';
  else if (retry) {
    label = 'Couldn’t read the vault. Try again';
    disabled = false;
  } else if (failed) label = failed;
  else if (!quote) label = 'The fee is more than the amount';
  else if (pricing) label = 'Getting the relayer fee…';
  else if (planned) {
    label = planned.label;
    disabled = !(planned.deposit && depositForFees);
  } else if (from === native && value + relayFees > balance + 1e-12)
    label = `Leave ${fmt(relayFees, 6)} ${native} for relayer fees`;
  else if (relayFees > (privateBalance[native] ?? 0) + 1e-12)
    label = `Not enough private ${native} for the relayer fees`;
  else disabled = false;

  const rate = facts && rateOver(facts, 7);
  // What the vault will hold for this deposit: the quote once there is one, until then the amount itself. The amount
  // view never shows a figure of the amount before.
  const priced = step === 'amount' ? fresh : quote;
  const landing =
    priced && sharePrice !== null ? priced.out * sharePrice : paidIn === vault.asset ? value : null;
  const landingUsd = landing === null ? usdOf(value, paidIn) : usdOf(landing, vault.asset);
  const yearly = rate === null || landingUsd === null ? '—' : `+${usd(landingUsd * rate)}`;
  // Each fee once going in and once coming out.
  const sentUsd = usdOf(value, shown);
  const relayerUsd = relayFee > 0 ? usdOf(relayerFees.amount, relayerFees.token) : 0;
  const feeShare = sentUsd && relayerUsd !== null ? FEE.privateSwap + relayerUsd / sentUsd : null;
  const payback = rate && feeShare !== null ? daysToEarn(feeShare * 2, rate) : null;
  const moorFee = { amount: value * FEE.privateSwap, token: shown };
  const after = depositing ? deposited + (landing ?? 0) : all ? 0 : Math.max(deposited - value, 0);

  const confirm = () => {
    if (!fresh || !plan) return;
    setHeld(reviewed.current?.offsetHeight ?? 0);
    const drawn = drawRelay(relay);
    const total = transactions;
    const verb = depositing ? 'Deposit' : 'Withdraw';
    const fee = relayerPart(drawn, total);
    let through: Receipt | null = null;
    run.start(
      async (progress) => {
        let group = '';
        const onStep = (step: SwapStep) => {
          group = step.phase === 'merge' || total === 1 ? '' : verb;
        };
        const note = (text: string) => progress(group ? `${group}: ${text}` : text);
        let hash = '';
        let relayer: string | null = null;
        const swap = async (pool: LocalPool) => {
          const done = await pool.swap(params, note, local.relayFor(drawn), onStep);
          hash = done.txHash;
          relayer = done.relayer;
          return done;
        };
        await local.run(swap, {
          engine: (pool) => pool.swaps()[0]?.id,
          facts: {
            moorFee: feePaid(Number(sold) * FEE.privateSwap, from),
            ...relayerFeeFacts(drawn, fee),
          },
        });
        // The scan reaches a withdrawal about a minute later; until then the quote is the best figure there is.
        const mine = local.pool?.swaps().find((s) => s.hash === hash);
        through = {
          deposit: depositing,
          amount: depositing ? value : (mine?.amountOut ?? fresh.out),
          token: shown,
          left: after,
          rate: rateText(rate),
          yearly,
          moorFee,
          relayerFee: drawn.relay === 'network' ? fee : null,
          relayer,
          hash,
        };
        if (depositing) return `Deposited ${resultAmount(value)} ${paidIn} to Earn.`;
        return mine
          ? `Withdrew ${shortAmount(mine.amountOut)} ${vault.asset} from Earn.`
          : `Withdrew about ${shortAmount(fresh.out)} ${vault.asset} from Earn.`;
      },
      {
        // On a phone the toast would lie over the figures it announces.
        showsResult: phone,
        onDone: () => {
          setReceipt(through);
          typeAmount('');
          go('done');
        },
      },
    );
  };

  // Max takes a private balance to its last unit; the smaller shares round down.
  const takeShare = (share: number) => {
    const spendable = depositing
      ? (local.pool?.spendable('swap', localToken(paidIn), relayFee) ?? balance)
      : deposited;
    const usable = Math.min(spendable, balance);
    setAmount(
      share === 1 && usable >= balance
        ? allText(usable)
        : shareText(usable * share, decimalsOf(shown)),
    );
    setAll(!depositing && share === 1);
  };

  const pickAmount = (
    <AmountView
      title={depositing ? 'Deposit to Earn' : 'Withdraw from Earn'}
      shown={shown}
      amount={amount}
      value={value}
      onAmount={typeAmount}
      onShare={takeShare}
      problem={
        short ? `The vault can pay ${bigUsd(liquidity, vault.asset)} now. Try less, or wait.` : ''
      }
      source={
        <Source
          tokens={depositing ? [vault.asset, native] : [vault.asset]}
          value={shown}
          note={(s) =>
            depositing
              ? `${mask(shortAmount(privateBalance[s] ?? 0))} ${s} in your private balance`
              : `${mask(shortAmount(deposited))} ${s} deposited`
          }
          onPick={(s) => {
            setPaidIn(s);
            typeAmount('');
          }}
        />
      }
      rate={`${rateText(rate)} APY`}
      yearly={depositing && value > 0 && !over ? yearly : null}
      action={{ ...pick, run: pickRun ?? (() => undefined) }}
      onBack={onBack}
      onClose={onClose}
    />
  );

  const review = (
    <div ref={reviewed} className="earnd__view" style={held ? { minHeight: held } : undefined}>
      <Head
        title={depositing ? 'Confirm deposit' : 'Confirm withdrawal'}
        onBack={
          running
            ? undefined
            : () => {
                run.reset();
                setHeld(0);
                go('amount');
              }
        }
        onClose={onClose}
      />
      <div className="earnd__sum">
        <p className="earnd__total">{usdText(usdOf(value, shown))}</p>
        <p className="earnd__of">
          <TokenIcon symbol={shown} size={24} />
          {fmt(value, Math.max(decimalsOf(shown), 6))} {shown}
        </p>
      </div>
      <div className={stale ? 'earnd__fold is-stale' : 'earnd__fold'}>
        <Rows
          items={[
            depositing && {
              key: 'rate',
              label: (
                <Term tip="What the vault paid over the last 7 days, as a yearly rate. It moves with what borrowers pay.">
                  Rate
                </Term>
              ),
              value: <span className="earnd__apy">{rateText(rate)} APY</span>,
            },
            depositing && {
              key: 'yearly',
              label: (
                <Term tip="At the rate above and today’s price, before Moor’s fees. The rate can change at any time.">
                  Projected earnings
                </Term>
              ),
              value: (
                <>
                  <span className="earnd__gain">{yearly}</span> /year
                </>
              ),
            },
            !depositing && {
              key: 'get',
              label: 'You get',
              value: quote ? `${exactly(quote.out)} ${vault.asset}` : '—',
            },
            {
              key: 'moor',
              label: `Moor fee (${feePct(FEE.privateSwap)})`,
              value: <FeeCell {...moorFee} />,
            },
            quote
              ? relayerRow(relay, relayerFees)
              : { key: 'relayer', label: 'Relayer fee', value: '—' },
            !!quote &&
              !!mergeFees && {
                key: 'merge',
                label: (
                  <Term
                    tip={`Your balance is in ${plan?.notes} notes, so they are combined first.`}
                  >
                    Combining notes
                  </Term>
                ),
                value: <FeeCell {...mergeFees} />,
              },
            depositing &&
              payback !== null && {
                key: 'payback',
                label: (
                  <Term tip="Moor takes 0.20% when you deposit and again when you withdraw, and a relayer takes its fee each time it sends for you. This is how long the interest takes to cover them, at the rate of the last 7 days.">
                    Fees earned back in
                  </Term>
                ),
                value: `About ${daysText(payback)}`,
              },
          ]}
        />
        <MoreToggle
          open={more}
          controls={`${uid}-more`}
          onToggle={() => {
            setMore((v) => !v);
            setHeld(0);
          }}
        />
        <div id={`${uid}-more`}>
          <Reveal show={more}>
            <Rows
              items={[
                { key: 'vault', label: 'Vault', value: <VaultLink vault={vault} /> },
                {
                  key: 'balance',
                  label: 'Your deposit',
                  value: mask(`${shortAmount(deposited)} → ${shortAmount(after)} ${vault.asset}`),
                },
                !depositing && {
                  key: 'min',
                  label: 'Minimum received',
                  value: `${exactly(fromUnits(minOut, baseUnits(chain, to)))} ${vault.asset}`,
                },
                depositing &&
                  paidIn !== vault.asset &&
                  !!quote?.route && {
                    key: 'route',
                    label: <Term tip={TIPS.route}>Route</Term>,
                    value: quote.route,
                  },
                transactions > 1 && { key: 'txs', label: 'Transactions', value: transactions },
              ]}
            />
          </Reveal>
        </div>
      </div>
      <div className="earnd__go">
        <WalletWarning text={quote && idle ? walletChoice(relay, walletShort)?.warning : null} />
        <ActionButton
          label={label}
          disabled={disabled}
          primary={!disabled}
          busy={stale && !disabled}
          run={run}
          onClick={retry || (planned?.deposit && depositForFees) || confirm}
        />
        {local.feeAsk && (
          <FeeIncrease
            native={native}
            previousFee={local.feeAsk.previousFee}
            newFee={local.feeAsk.newFee}
            relayer={local.feeAsk.relayer}
            onContinue={() => local.feeAsk?.answer(true)}
            onCancel={() => local.feeAsk?.answer(false)}
          />
        )}
        <Reveal show={!!planned?.note && !pricing && !running}>
          <p className="rate__note rate__note--warn" role="status">
            {planned?.note}
          </p>
        </Reveal>
      </div>
    </div>
  );

  return (
    <SlideViews k={step} dir={dir}>
      {step === 'done' && receipt ? (
        <EarnResult vault={vault} receipt={receipt} onVault={onBack} onClose={onClose} />
      ) : step === 'amount' ? (
        pickAmount
      ) : (
        review
      )}
    </SlideViews>
  );
}

/** The amount, large and in the middle: its shortcuts under it while empty, its dollar value once typed. */
function AmountView({
  title,
  shown,
  amount,
  value,
  onAmount,
  onShare,
  problem,
  source,
  rate,
  yearly,
  action,
  onBack,
  onClose,
}: {
  title: string;
  shown: Symbol;
  amount: string;
  value: number;
  onAmount: (v: string) => void;
  onShare: (share: number) => void;
  /** Why the amount cannot be used, when the button alone does not say enough. */
  problem: string;
  source: ReactNode;
  rate: string;
  /** Interest in a year; null leaves it out. */
  yearly: string | null;
  action: { label: string; disabled: boolean; run: () => void };
  onBack: () => void;
  onClose: () => void;
}) {
  const input = useFocusIn<HTMLInputElement>(true);
  return (
    <form
      className="earnd__view"
      onSubmit={(e) => {
        e.preventDefault();
        if (!action.disabled) action.run();
      }}
    >
      <Head title={title} onBack={onBack} onClose={onClose} />
      {/* A press anywhere in the box lands in the field, the way it does in a trade's amount. */}
      <div
        className="earnd__amount"
        onPointerDown={(e) => {
          if ((e.target as Element).closest('button, input')) return;
          e.preventDefault();
          input.current?.focus();
        }}
      >
        <div className="earnd__figure" data-len={amountLength(amount)}>
          <input
            ref={input}
            name="earn-amount"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            aria-label={`Amount in ${shown}`}
            // A point is about a third of a digit wide.
            style={{ width: `${Math.max(amount.length, 1) - (amount.includes('.') ? 0.6 : 0)}ch` }}
            value={amount}
            onChange={(e) => {
              const v = e.target.value.replace(',', '.');
              if (/^\d*\.?\d*$/.test(v)) onAmount(v);
            }}
          />
          <span aria-hidden="true">{shown}</span>
        </div>
        {amount ? (
          <p className="earnd__usd">{usdText(usdOf(value, shown))}</p>
        ) : (
          <div className="earnd__shares" role="group" aria-label="Amount shortcuts">
            {SHARES.map(([text, share]) => (
              <button
                key={text}
                type="button"
                className="chip chip--sm"
                onClick={() => {
                  onShare(share);
                  input.current?.focus();
                }}
              >
                {text}
              </button>
            ))}
          </div>
        )}
        {problem && (
          <p className="earnd__problem" role="status">
            {problem}
          </p>
        )}
      </div>
      {source}
      <p className="earnd__brings">
        <span className="earnd__apy">{rate}</span>
        {yearly && (
          <span>
            <span className="earnd__gain">{yearly}</span> /year
          </span>
        )}
      </p>
      <button
        type="submit"
        className={action.disabled ? 'act' : 'act act--primary'}
        disabled={action.disabled}
      >
        {action.label}
      </button>
    </form>
  );
}

/** Which token pays. With one to choose from it only says so. */
function Source({
  tokens,
  value,
  note,
  onPick,
}: {
  tokens: Symbol[];
  value: Symbol;
  note: (s: Symbol) => string;
  onPick: (s: Symbol) => void;
}) {
  const [open, setOpen] = useState(false);
  const face = (s: Symbol) => (
    <>
      <TokenIcon symbol={s} size={32} />
      <span className="earnd__token">
        <span>{tokenInfo(s).name}</span>
        <small>{note(s)}</small>
      </span>
    </>
  );
  if (tokens.length === 1) return <div className="earnd__source">{face(value)}</div>;
  return (
    <div className="earnd__source earnd__source--pick">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Pay with ${value}, ${note(value)}. Change`}
        onClick={() => setOpen((v) => !v)}
      >
        {face(value)}
        <AltArrowDownLinear className="earnd__chev" size={20} aria-hidden="true" />
      </button>
      <Reveal show={open}>
        {tokens
          .filter((s) => s !== value)
          .map((s) => (
            <button
              key={s}
              type="button"
              aria-label={`Pay with ${s}, ${note(s)}`}
              onClick={() => {
                onPick(s);
                setOpen(false);
              }}
            >
              {face(s)}
            </button>
          ))}
      </Reveal>
    </div>
  );
}
