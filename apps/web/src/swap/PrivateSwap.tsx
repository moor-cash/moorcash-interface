import { CheckLinear, RefreshLinear } from '../components/icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FEE,
  chainOf,
  feePct,
  decimalsOf,
  floorTo,
  fmt,
  poolAction,
  stableFor,
  toInput,
  tokensFor,
  usdOf,
  type Symbol,
} from '../lib/market';
import { usePoolLive } from '../lib/pool';
import { useSession } from '../lib/session';
import { useChainReset } from '../lib/useChainReset';
import { fromUnits, toUnits } from '../lib/units';
import { localToken, moorAddressCheck, moorPrefix, useLocalAction } from '../lib/localAction';
import { Well } from '../components/Well';
import { carriedPick } from '../components/tokenCarry';
import { Review } from '../components/Review';
import { Unavailable } from '../components/Unavailable';
import { QuoteRing } from '../components/QuoteRing';
import { Pop, Reveal } from '../components/Presence';
import { Term } from '../components/InfoTip';
import { FeeIncrease } from '../components/FeeIncrease';
import { ActionButton, Details, FeeCell, FlipButton, RateFlip, TradeSummary } from './parts';
import { relayerRow, useDepositFirst, visibleRow } from './rows';
import { minOutFor, splitProblem, swapRelayFees } from '../lib/split';
import {
  drawRelay,
  feeSummary,
  fallbackNote,
  feeNote,
  mixedSourcesRow,
  relayRow,
  senderNote,
  type Relay,
  useRelay,
  walletChoice,
} from './privacy';
import { Fanout, type Recipient } from './PrivatePanel';
import type {
  Done,
  LocalQuote,
  LocalSwapParams,
  LocalSwapPlan,
  SwapStep,
} from '../private/localPool';

/** Base units of the pool tokens; market.ts decimals are display places. */
const UNITS: Partial<Record<Symbol, number>> = { ETH: 18, USDC: 6, DAI: 18, USDG: 6 };
const unitsOf = (s: Symbol) => UNITS[s] ?? 18;
const short = (a: string) => `${a.trim().slice(0, 9)}…${a.trim().slice(-4)}`;

/** The router's price for what is typed, read again when the pair or amount changes or the ring runs out. */
function useLocalQuote(from: Symbol, to: Symbol, amount: string) {
  const { pool } = useLocalAction();
  const { chain } = useSession();
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    pair: string;
    quote: LocalQuote | null;
    failed: boolean;
  } | null>(null);
  const pair = `${chain}:${from}>${to}`;
  const key = `${pair}:${amount}:${tick}`;
  const value = parseFloat(amount) || 0;
  useEffect(() => {
    if (!pool || !value) return;
    let live = true;
    const timer = window.setTimeout(() => {
      pool
        .quoteSwap(localToken(from), localToken(to), amount)
        .then((quote) => {
          if (live) setResult({ key, pair, quote, failed: false });
        })
        .catch(() => {
          if (live) setResult({ key, pair, quote: null, failed: true });
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [pool, from, to, amount, value, key, pair]);
  const current = result?.key === key ? result : null;
  // No pool, no router: nothing is on its way, so the Buy side stays empty instead of spinning.
  const loading = !!pool && value > 0 && !current;
  // Stable, so the refresh ring's timer is not restarted by every keystroke's render.
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return {
    quote: current?.quote ?? null,
    // While the next quote loads, the last one for the same pair stays on screen, faded. Blanking it would empty the
    // Buy side and fold the details away on every keystroke, then open them again a moment later.
    previous: loading && result?.pair === pair ? result.quote : null,
    failed: !!current?.failed,
    loading,
    refresh,
  };
}

type Frozen = {
  quote: LocalQuote;
  minOut: bigint;
  plan: LocalSwapPlan;
  recipients: Recipient[];
  relay: Relay;
  params: LocalSwapParams;
};

/**
 * Private Swap against the pool: the quote comes from the router the pool swaps through (on the dev-only local chain,
 * its TEST-ONLY fixed-price router), the proof spends this account's notes, and addresses that do not fit in the
 * proof are paid by follow-up private sends right after it.
 */
export function PrivateSwap() {
  const { localPool } = useSession();
  if (usePoolLive() && !localPool?.canSwap) {
    return (
      <Unavailable
        kind="private"
        title="No private swaps here yet"
        text="This pool has no swap router yet. Send and Withdraw work, and the wallet panel moves funds in."
      />
    );
  }
  return <PrivateSwapForm />;
}

/** The pair and amount on screen, kept while another tab is open so coming back finds the swap as it was left. */
let kept: { chain: string; from: Symbol; to: Symbol; toPicked: boolean; amount: string } | null =
  null;

function PrivateSwapForm() {
  const { chain, privateBalance, settings, notify } = useSession();
  const local = useLocalAction();
  const live = usePoolLive();
  const native = chainOf(chain).native;
  const resume = kept?.chain === chain ? kept : null;
  const [from, setFrom] = useState<Symbol>(resume?.from ?? stableFor(chain));
  const [to, setTo] = useState<Symbol>(resume?.to ?? native);
  // The Buy side starts empty; `to` only holds a placeholder until the first pick.
  const [toPicked, setToPicked] = useState(resume?.toPicked ?? false);
  const [amount, setAmount] = useState(resume?.amount ?? '');
  useEffect(() => {
    kept = { chain, from, to, toPicked, amount };
  }, [chain, from, to, toPicked, amount]);
  const [sendOn, setSendOn] = useState(false);
  const [recipients, setRecipients] = useState<Recipient[]>([{ address: '', amount: '' }]);
  const [frozen, setFrozen] = useState<Frozen | null>(null);
  // A relayed swap runs right here: its progress shows on the button and its result in a toast.
  const [running, setRunning] = useState('');
  const [runError, setRunError] = useState('');
  useChainReset((c) => {
    const stable = stableFor(c);
    const picked = carriedPick(c, 'Buy token');
    setFrom(stable);
    setTo(picked && picked !== stable ? picked : chainOf(c).native);
    setToPicked(!!picked && picked !== stable);
    setAmount('');
    setSendOn(false);
    setRecipients([{ address: '', amount: '' }]);
    setFrozen(null);
  });
  const liveRelay = useRelay();
  const {
    quote: fresh,
    previous,
    failed,
    loading,
    refresh,
  } = useLocalQuote(from, to, toPicked ? amount : '');
  // What the form prices against: the fresh quote, or the last one while the next is on its way. Only a fresh quote
  // can be confirmed; `stale` holds the button until it lands.
  const quote = fresh ?? previous;
  const stale = !fresh && !!previous;

  const value = parseFloat(amount) || 0;
  const balance = privateBalance[from];
  const clearAmounts = () => setRecipients((list) => list.map((r) => ({ ...r, amount: '' })));
  const pick = (side: 'from' | 'to') => (s: Symbol) => {
    if (side === 'from') {
      if (toPicked && s === to) {
        setTo(from);
        clearAmounts();
      }
      setFrom(s);
    } else {
      if (s === from) setFrom(to);
      if (s !== to) clearAmounts();
      setTo(s);
      setToPicked(true);
    }
  };

  const filled = sendOn ? recipients.filter((r) => r.address.trim() || r.amount) : [];
  const toAddresses = filled.reduce((s, r) => s + toUnits(r.amount, unitsOf(to)), 0n);
  const minOut = quote
    ? minOutFor(quote.amountOut, settings.slippage, toAddresses, filled.length)
    : 0n;
  const floor = fromUnits(minOut, unitsOf(to));
  const sent = fromUnits(toAddresses, unitsOf(to));
  const params: LocalSwapParams = {
    from: localToken(from),
    to: localToken(to),
    amount,
    minOut,
    recipients: filled.map((r) => ({ to: r.address, amount: r.amount })),
  };

  const problem = sendOn
    ? splitProblem(
        filled.map((r) => ({ address: r.address, amount: toUnits(r.amount, unitsOf(to)) })),
        minOut,
        moorAddressCheck(chain),
      )
    : null;
  const addressesOk = problem === null;
  const relayFee = liveRelay.relay === 'network' ? liveRelay.fee : 0;
  let plan: LocalSwapPlan | null = null;
  let planError = '';
  if (
    local.pool &&
    quote &&
    value > 0 &&
    value <= balance &&
    addressesOk &&
    minOut <= quote.amountOut
  ) {
    try {
      plan = local.pool.planSwap(params, relayFee);
    } catch (e) {
      planError = e instanceof Error ? e.message : 'Moor could not plan this swap.';
    }
  }
  // Every transaction pays its relayer: merges first, the swap, then one follow-up send per three extra addresses.
  const transactions = plan ? plan.merges + 1 + plan.followUpSends : 1;
  const relayFees = swapRelayFees(relayFee, transactions);
  const depositFirst = useDepositFirst()(from);

  let label = liveRelay.relay === 'network' && !sendOn ? 'Swap privately' : 'Review private swap';
  let disabled = true;
  if (!toPicked) label = 'Select a token';
  else if (!value) label = 'Enter an amount';
  else if (value > balance) {
    label = `Deposit ${from} first`;
    disabled = !depositFirst;
  } else if (loading && !quote) label = 'Getting a quote…';
  else if (failed) label = 'Couldn’t reach the test router';
  else if (!quote) label = 'The fee is more than the amount';
  else if (problem === 'no-address') label = 'Add a Moor address';
  else if (problem === 'bad-address') label = 'Check the Moor addresses';
  else if (problem === 'no-amount') label = 'Enter an amount for each address';
  else if (problem === 'over-minimum')
    label = `More than the swap’s minimum of ${fmt(floor, decimalsOf(to))} ${to}`;
  else if (problem === 'lone-takes-all')
    label = 'Keep a little of the output yourself, or add another address';
  else if (minOut > quote.amountOut)
    label = `More than the swap returns (${fmt(quote.out, decimalsOf(to))} ${to})`;
  else if (planError)
    // The button carries a short label; a longer reason goes in the note under it, so the button never overflows.
    label = planError.startsWith('The relayer fee is paid from one separate')
      ? 'Use a little less ETH'
      : planError.length > 40
        ? 'Can’t swap this amount'
        : planError;
  else if (from === native && value + relayFees > balance + 1e-12)
    label = `Leave ${fmt(relayFees, 6)} ${native} for relayer fees`;
  else if (relayFees > privateBalance[native] + 1e-12)
    label = `Not enough private ${native} for the relayer fees`;
  else disabled = false;

  const action = poolAction(live, label, disabled);
  const shortBalance = toPicked && value > balance;
  const feeLine = feeNote(liveRelay, { moorRate: FEE.privateSwap });
  const fallback = fallbackNote(liveRelay);
  const extraSends = plan?.followUpSends ?? 0;

  // Inline only for a plain relayed swap: its details are already on screen under the button. A swap sent from the
  // wallet, or one that pays Moor addresses, still opens the review, which asks for a clear yes.
  const inline = liveRelay.relay === 'network' && filled.length === 0;
  const open = () => {
    if (!fresh || !quote || !plan || running) return;
    const drawn = drawRelay(liveRelay);
    if (!inline || drawn.relay !== 'network') {
      setFrozen({ quote, minOut, plan, recipients: filled, relay: drawn, params });
      return;
    }
    setRunError('');
    setRunning('Proving…');
    const entered = value;
    local
      .run((pool) => pool.swap(params, setRunning, local.relayFor(drawn)), null)
      .then(() => {
        const latest = local.pool?.swaps()[0];
        notify(
          `Swapped ${fmt(entered, decimalsOf(from))} ${from} for ${fmt(latest?.amountOut ?? quote.out, decimalsOf(to))} ${to}`,
        );
        setAmount('');
      })
      .catch((e: unknown) =>
        setRunError(e instanceof Error && e.message ? e.message : 'The swap did not go through.'),
      )
      .finally(() => setRunning(''));
  };

  return (
    <>
      <Well
        label="Sell"
        token={from}
        onToken={pick('from')}
        amount={amount}
        onAmount={setAmount}
        usdValue={usdOf(value, from)}
        balance={balance}
        spendable={from === native && relayFee > 0 ? Math.max(balance - relayFee, 0) : balance}
      />
      <FlipButton
        onClick={() => {
          // With nothing on the Buy side yet, the Sell token moves there and Sell takes another one.
          setFrom(toPicked ? to : from === native ? stableFor(chain) : native);
          setTo(from);
          setToPicked(true);
          // What Buy showed becomes the new Sell amount, so flipping keeps the trade's size.
          setAmount(
            toPicked && quote ? toInput(floorTo(quote.out, decimalsOf(to)), decimalsOf(to)) : '',
          );
          clearAmounts();
        }}
      />
      <Well
        label="Buy"
        token={to}
        onToken={pick('to')}
        emptyToken={!toPicked}
        quickPicks={tokensFor(chain)
          .map((t) => t.symbol)
          .filter((sym) => sym !== from)
          .slice(0, 4)}
        amount={quote ? fmt(quote.out, decimalsOf(to)) : ''}
        usdValue={usdOf(quote?.out ?? 0, to)}
        pending={stale}
        roll={-6}
        aside={
          <Pop show={loading || !!quote} className="well__aside">
            {loading ? (
              <span className="well__spin" role="img" aria-label="Getting a quote">
                <RefreshLinear size={16} />
              </span>
            ) : (
              <QuoteRing active={!frozen} onRefresh={refresh} />
            )}
          </Pop>
        }
      />

      <Fanout
        on={sendOn}
        onToggle={setSendOn}
        to={to}
        recipients={recipients}
        setRecipients={setRecipients}
        placeholder={`${moorPrefix(chain)}…`}
        isValid={moorAddressCheck(chain)}
        sum={
          quote ? (
            <>
              {fmt(sent, decimalsOf(to))} of at least {fmt(floor, decimalsOf(to))} {to}
            </>
          ) : (
            <>
              {fmt(sent, decimalsOf(to))} {to}
            </>
          )
        }
        note={
          plan &&
          filled.length > 0 &&
          (plan.followUps > 0
            ? `${plan.inProof} paid inside the swap, ${plan.followUps} by ${extraSends === 1 ? 'one private send' : `${extraSends} private sends`} right after it.`
            : plan.inProof === 1
              ? 'Paid inside the swap itself.'
              : `${plan.inProof === 2 ? 'Both' : `All ${plan.inProof}`} paid inside the swap itself.`)
        }
      />

      {/* The review folded into one line: rate and total fee, with every figure and what is public a press away. */}
      <Reveal show={toPicked && value > 0 && (loading || !!quote)} gap={6}>
        <TradeSummary
          loading={!quote}
          stale={stale}
          lead={quote && <RateFlip from={from} to={to} amountIn={value} amountOut={quote.out} />}
          fee={feeSummary(
            [
              { amount: value * FEE.privateSwap, token: from },
              { amount: relayFees, token: native },
            ],
            {
              pending: !!liveRelay.noPool,
              upTo:
                liveRelay.auto && !liveRelay.order && liveRelay.feeFrom * transactions < relayFees,
            },
          )}
        >
          {quote && (
            <Details
              stale={stale}
              rows={[
                {
                  key: 'min',
                  label: (
                    <Term tip="The least you get. If the price moves past your price protection before the swap runs, nothing swaps and nothing is spent.">
                      Minimum received
                    </Term>
                  ),
                  value: (
                    <>
                      {fmt(floor, decimalsOf(to))} {to}
                    </>
                  ),
                },
                {
                  key: 'moor',
                  label: `Moor fee (${feePct(FEE.privateSwap)})`,
                  value: <FeeCell amount={value * FEE.privateSwap} token={from} />,
                },
                relayerRow(
                  liveRelay,
                  relayFees,
                  liveRelay.auto && !liveRelay.order ? liveRelay.feeFrom * transactions : undefined,
                ),
                visibleRow(
                  liveRelay.relay === 'network'
                    ? 'Pair, amounts, route'
                    : 'Pair, amounts, your wallet',
                  liveRelay.relay === 'network'
                    ? 'The pair, the amounts and the route are public. A relayer sends it, so who swapped stays private.'
                    : 'The pair, the amounts, the route and your wallet as the sender are public.',
                ),
              ]}
            />
          )}
        </TradeSummary>
      </Reveal>
      {/* No relayer can take it: this changes who shows as the sender, so it stays in view. */}
      <Reveal show={!!quote && !!fallback} gap={6}>
        <p className="rate__note">{fallback}</p>
      </Reveal>

      <ActionButton
        label={running || action.label}
        disabled={action.disabled || !!running}
        primary={!action.disabled}
        busy={stale && !action.disabled && !shortBalance}
        onClick={shortBalance ? (depositFirst ?? open) : open}
      />
      <Reveal show={!!runError} gap={6}>
        <p className="rate__note rate__note--warn" role="alert">
          {runError}
        </p>
      </Reveal>
      {local.feeAsk && (
        <FeeIncrease
          native={chainOf(chain).native}
          previousFee={local.feeAsk.previousFee}
          newFee={local.feeAsk.newFee}
          relayer={local.feeAsk.relayer}
          onContinue={() => local.feeAsk?.answer(true)}
          onCancel={() => local.feeAsk?.answer(false)}
        />
      )}
      <Reveal show={!!planError && label !== planError} gap={6}>
        <p className="rate__note rate__note--warn" role="status">
          {planError}
        </p>
      </Reveal>
      <Reveal show={!live && value > 0} gap={6}>
        <p className="rate__note">{feeLine}</p>
      </Reveal>

      {frozen && (
        <LocalSwapReview
          frozen={frozen}
          from={from}
          to={to}
          value={value}
          onFinished={() => {
            setAmount('');
            setSendOn(false);
            setRecipients([{ address: '', amount: '' }]);
          }}
          onClose={() => setFrozen(null)}
        />
      )}
    </>
  );
}

type RetryFrom = (progress: (note: string) => void) => Promise<Done>;

function LocalSwapReview({
  frozen,
  from,
  to,
  value,
  onFinished,
  onClose,
}: {
  frozen: Frozen;
  from: Symbol;
  to: Symbol;
  value: number;
  onFinished: () => void;
  onClose: () => void;
}) {
  const { syncLocal, walletShort } = useSession();
  const local = useLocalAction();
  const { quote, minOut, plan, recipients, relay, params } = frozen;
  const [step, setStep] = useState<SwapStep | null>(null);
  // Set once the swap went through but follow-up sends did not: "Try again" then pays only those.
  const retry = useRef<RetryFrom | null>(null);
  const [unpaid, setUnpaid] = useState(0);
  const dTo = decimalsOf(to);
  const floor = fromUnits(minOut, unitsOf(to));
  const sent = recipients.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);
  const transactions = plan.merges + 1 + plan.followUpSends;
  const fanout = recipients.length > 0;
  const feeLine =
    feeNote(relay, { moorRate: FEE.privateSwap }) +
    (relay.relay === 'network' && transactions > 1
      ? ` ${transactions} transactions, one relayer fee each.`
      : '');

  const swap = (progress: (note: string) => void) =>
    local.run((pool) => pool.swap(params, progress, local.relayFor(relay), setStep), null);
  const confirm = (progress: (note: string) => void) => {
    const again = retry.current;
    if (again)
      return local
        .run(() => again(progress), null)
        .then(() => {
          retry.current = null;
          setUnpaid(0);
        })
        .catch(unpaidFollowUps);
    return swap(progress).catch(unpaidFollowUps);
  };
  // The error class lives in the dev-only engine module, so it is recognised by shape rather than imported.
  const unpaidFollowUps = (e: unknown): never => {
    const left = e as { retry?: RetryFrom; unpaid?: number; pending?: boolean; message?: string };
    if (typeof left.retry === 'function' && typeof left.unpaid === 'number') {
      retry.current = left.retry;
      setUnpaid(left.unpaid);
      void syncLocal();
      const next = left.pending
        ? 'Try again in a minute: Moor checks the chain first and pays only who is still unpaid.'
        : `Try again to pay ${left.unpaid > 1 ? 'them' : 'it'}; the swap will not run twice, and nobody already paid is paid again.`;
      throw new Error(`${left.message} ${next}`, { cause: e });
    }
    throw e;
  };

  // What the router really paid, less every address, follow-ups included; the record's `kept` counts only the proof.
  const latest = local.pool?.swaps()[0];
  const kept = latest ? Math.max(latest.amountOut - sent, 0) : 0;
  const doneText =
    (latest
      ? fanout
        ? `Swapped ${fmt(latest.entered, decimalsOf(from))} ${from}, paid ${recipients.length} Moor address${recipients.length > 1 ? 'es' : ''} and kept ${fmt(kept, dTo)} ${to}.`
        : `Swapped ${fmt(latest.entered, decimalsOf(from))} ${from} for ${fmt(kept, dTo)} ${to} in your private balance.`
      : 'Swap done.') + local.proofNote;

  const stepsTotal = transactions;
  const at = !step
    ? 0
    : step.phase === 'merge'
      ? step.index
      : step.phase === 'swap'
        ? plan.merges + 1
        : plan.merges + 1 + step.index;
  const stepNames = [
    ...Array.from(
      { length: plan.merges },
      (_, i) => `Combine notes${plan.merges > 1 ? ` (${i + 1} of ${plan.merges})` : ''}`,
    ),
    'Swap',
    ...Array.from({ length: plan.followUpSends }, (_, i) => {
      const paid = Math.min(3, plan.followUps - 3 * i);
      return `Private send to ${paid} more address${paid > 1 ? 'es' : ''}`;
    }),
  ];

  return (
    <>
      <Review
        title="Review private swap"
        rows={[
          { label: 'You pay', value: `${fmt(value, decimalsOf(from))} ${from}`, strong: true },
          {
            label: fanout ? 'Swap returns' : 'You receive',
            value: `${fmt(quote.out, dTo)} ${to}`,
            strong: true,
          },
          {
            label: 'Minimum, or nothing swaps',
            value: `${fmt(floor, dTo)} ${to}`,
          },
          ...recipients.map((r, i) => ({
            label: `Address ${i + 1}`,
            value: (
              <>
                <span className="mono">{short(r.address)}</span> {fmt(parseFloat(r.amount), dTo)}{' '}
                {to}
              </>
            ),
          })),
          ...(fanout
            ? [
                {
                  label: 'Stays in your private balance',
                  value: `${fmt(Math.max(quote.out - sent, 0), dTo)} ${to}`,
                },
              ]
            : []),
          ...(plan.followUpSends > 0
            ? [
                {
                  label: 'After the swap',
                  value: `${plan.followUpSends === 1 ? 'One private send pays' : `${plan.followUpSends} private sends pay`} the other ${plan.followUps === 1 ? 'address' : `${plan.followUps} addresses`}`,
                },
              ]
            : []),
          ...(plan.merges > 0
            ? [
                {
                  label: 'Before the swap',
                  value: `Combine ${plan.notes} notes: ${plan.merges} extra transaction${plan.merges > 1 ? 's' : ''}`,
                },
              ]
            : []),
          ...mixedSourcesRow(plan.mixesLabels),
          relayRow(relay),
        ]}
        after={stepsTotal > 1 && <SwapSteps names={stepNames} at={at} />}
        privacy={{
          kind: 'private',
          text:
            (fanout
              ? `Public onchain: the pair, the amount in, what the router returned, the minimum and anything above it. The minimum is what the addresses paid inside the swap and you get together. Which addresses are paid, and each one’s share, stay private.${plan.followUpSends > 0 ? ' The private sends after it show as transactions, without who they pay or how much.' : ''}`
              : 'The pair, the amounts and the route are public.' +
                (relay.relay === 'self' ? '' : ' Who swapped stays private.')) +
            senderNote(relay.relay),
        }}
        footnote={feeLine}
        gasUnits={1_100_000 * transactions}
        relayed={relay.relay === 'network'}
        fromWallet={walletChoice(relay, walletShort)}
        confirmLabel={unpaid ? `Pay the ${unpaid} remaining` : 'Confirm private swap'}
        doneText={doneText}
        onConfirm={confirm}
        onFinished={onFinished}
        onClose={onClose}
      />
      {/* A failed relayer hands over to the next; one that charges more asks first. */}
      {local.feeAsk && (
        <FeeIncrease
          native={relay.native}
          previousFee={local.feeAsk.previousFee}
          newFee={local.feeAsk.newFee}
          relayer={local.feeAsk.relayer}
          onContinue={() => local.feeAsk?.answer(true)}
          onCancel={() => local.feeAsk?.answer(false)}
        />
      )}
    </>
  );
}

/** One line per transaction while it runs, so a swap with follow-up sends shows how far it got. */
function SwapSteps({ names, at }: { names: string[]; at: number }) {
  return (
    <ol className="steps" aria-label="Transactions">
      {names.map((name, i) => {
        const state = at === 0 ? 'todo' : i + 1 < at ? 'done' : i + 1 === at ? 'now' : 'todo';
        return (
          <li
            key={i}
            className="steps__item"
            data-state={state}
            aria-current={state === 'now' ? 'step' : undefined}
          >
            <span className="steps__mark" aria-hidden="true">
              {state === 'done' && (
                <CheckLinear className="steps__check" size={16} strokeWidth={2} />
              )}
            </span>
            <span>{name}</span>
          </li>
        );
      })}
    </ol>
  );
}
