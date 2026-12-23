import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FEE,
  NO_ROUTE,
  TOO_LARGE,
  chainOf,
  feePct,
  decimalsOf,
  floorTo,
  fmt,
  paid as feePaid,
  poolAction,
  stableFor,
  toInput,
  tokensFor,
  tokenInfo,
  usdOf,
  type ChainId,
  type Symbol,
} from '../lib/market';
import { plainSymbol } from '../lib/tokens';
import { usePoolLive } from '../lib/pool';
import { useSession } from '../lib/session';
import { useChainReset } from '../lib/useChainReset';
import { fromUnits, toUnits } from '../lib/units';
import { planProblem, type PlanProblem } from '../private/feeNoteShort';
import {
  localToken,
  moorAddressCheck,
  moorPrefix,
  relayerFeeFacts,
  useLocalAction,
} from '../lib/localAction';
import { Well } from '../components/Well';
import { carriedPick } from '../components/tokenCarry';
import { Unavailable } from '../components/Unavailable';
import { Reveal } from '../components/Presence';
import { Term } from '../components/InfoTip';
import { FeeIncrease } from '../components/FeeIncrease';
import {
  ActionButton,
  Details,
  FeeCell,
  FlipButton,
  RateFlip,
  TradeSummary,
  WalletWarning,
} from './parts';
import { resultAmount, useInlineRun } from './inlineRun';
import { relayerRow, useDepositFirst, useDepositForFees, visibleRow } from './rows';
import { TIPS } from './tips';
import { minOutFor, splitProblem, swapRelayFees } from '../lib/split';
import {
  drawRelay,
  feeSummary,
  feeNote,
  relayerPart,
  senderNote,
  useFeePricing,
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
import { TokenAmount } from '../components/figures/TokenAmount';
import { NETWORKS } from '../lib/onchain';

/** How often an idle quote refreshes, matching the old countdown's minute. */
const QUOTE_REFRESH_MS = 60_000;

type RetryFrom = (progress: (note: string) => void) => Promise<Done>;

/** A token's base-unit decimals on a chain; market.ts decimals are display places. Native coins have 18. */
const baseUnits = (chain: ChainId, s: Symbol) =>
  NETWORKS[chain].tokens[s]?.decimals ?? tokenInfo(s).custom?.decimals ?? 18;

/** The router's price for what is typed, read again when the pair or amount changes or the ring runs out. */
function useLocalQuote(from: Symbol, to: Symbol, amount: string, relayFee: number) {
  const { pool } = useLocalAction();
  const { chain } = useSession();
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    pair: string;
    quote: LocalQuote | null;
    failed: string | null;
  } | null>(null);
  const pair = `${chain}:${from}>${to}`;
  const key = `${pair}:${amount}:${relayFee}:${tick}`;
  const value = parseFloat(amount) || 0;
  useEffect(() => {
    if (!pool || !value) return;
    let live = true;
    const timer = window.setTimeout(() => {
      pool
        .quoteSwap(localToken(from), localToken(to), amount, relayFee)
        .then((quote) => {
          if (live) setResult({ key, pair, quote, failed: null });
        })
        .catch((e: unknown) => {
          const known = e instanceof Error && (e.message === NO_ROUTE || e.message === TOO_LARGE);
          if (live)
            setResult({ key, pair, quote: null, failed: known ? e.message : 'quote-failed' });
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [pool, from, to, amount, relayFee, value, key, pair]);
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
    failed: current?.failed ?? null,
    loading,
    refresh,
  };
}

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
  const { chain, privateBalance, settings, walletShort, syncLocal } = useSession();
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
  // Every swap runs right here: its progress shows on the button, its result there and in a toast.
  const run = useInlineRun();
  // Set once a swap went through but some follow-up sends did not: the button then pays only those.
  const retry = useRef<RetryFrom | null>(null);
  const [unpaid, setUnpaid] = useState(0);
  useChainReset((c) => {
    const stable = stableFor(c);
    const picked = carriedPick(c, 'Buy token');
    setFrom(stable);
    setTo(picked && picked !== stable ? picked : chainOf(c).native);
    setToPicked(!!picked && picked !== stable);
    setAmount('');
    setSendOn(false);
    setRecipients([{ address: '', amount: '' }]);
    retry.current = null;
    setUnpaid(0);
  });
  const liveRelay = useRelay();
  const relayFee = liveRelay.relay === 'network' ? liveRelay.fee : 0;
  // Only sends that follow the swap pay their fee in the token bought.
  const pricing = useFeePricing(relayFee, ...(toPicked && sendOn ? [from, to] : [from]));
  const {
    quote: fresh,
    previous,
    failed,
    loading,
    refresh,
  } = useLocalQuote(from, to, toPicked ? amount : '', relayFee);
  // The quote refreshes quietly on a timer while the form is idle; no countdown is drawn beside the amount.
  const idle = run.phase === 'idle';
  useEffect(() => {
    // A quote still on its way is left to land: on a slow RPC a refresh would throw it away and start over forever.
    if (!idle || loading || !toPicked || !(parseFloat(amount) > 0)) return;
    const id = window.setTimeout(refresh, QUOTE_REFRESH_MS);
    return () => window.clearTimeout(id);
  }, [idle, loading, toPicked, amount, refresh]);
  // What the form prices against: the fresh quote, or the last one while the next is on its way. Only a fresh quote
  // can be confirmed; `stale` holds the button until it lands.
  const quote = fresh ?? previous;
  const stale = !fresh && !!previous;

  const value = parseFloat(amount) || 0;
  const balance = privateBalance[from] ?? 0;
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

  const unitsOf = (s: Symbol) => baseUnits(chain, s);
  const filled = sendOn ? recipients.filter((r) => r.address.trim() || r.amount) : [];
  const toAddresses = filled.reduce((s, r) => s + toUnits(r.amount, unitsOf(to)), 0n);
  const minOut = quote ? minOutFor(quote.amountOut, settings.slippage) : 0n;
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
  let plan: LocalSwapPlan | null = null;
  let planned: PlanProblem | null = null;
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
      planned = planProblem(e, 'Can’t swap this amount');
    }
  }
  // Every transaction pays its relayer: merges first, the swap, then one follow-up send per three extra addresses.
  const transactions = plan ? plan.merges + 1 + plan.followUpSends : 1;
  // The route pays its own relayer in ETH; merges before it pay in the token sold.
  const ownFee = plan?.ownFee ?? null;
  const relayerFees = relayerPart(liveRelay, transactions - (ownFee ? (plan?.merges ?? 0) : 0));
  const mergeFees = ownFee
    ? relayerPart(liveRelay, 0, { fee: ownFee, token: from, plannedFee: relayFee })
    : null;
  // What a private note of the native coin still has to pay.
  const relayFees = plan?.inRoute ? 0 : swapRelayFees(relayFee, transactions);
  const depositFirst = useDepositFirst()(from);
  const depositForFees = useDepositForFees()(relayFees);

  // Sent from the wallet, the label says so: pressing it is the consent to the link shown above it.
  let label = liveRelay.relay === 'network' ? 'Swap privately' : 'Swap from my wallet';
  let disabled = true;
  if (!toPicked) label = 'Select a token';
  else if (!value) label = 'Enter an amount';
  else if (value > balance) {
    label = `Deposit ${plainSymbol(from)} first`;
    disabled = !depositFirst;
  } else if (loading && !quote) label = 'Getting a quote…';
  else if (failed) label = failed === 'quote-failed' ? 'Couldn’t get a price. Try again' : failed;
  else if (!quote) label = 'The fee is more than the amount';
  else if (problem === 'no-address') label = 'Add a Moor address';
  else if (problem === 'bad-address') label = 'Check the Moor addresses';
  else if (problem === 'no-amount') label = 'Enter an amount for each address';
  else if (problem === 'over-minimum')
    label = `More than the swap’s minimum of ${fmt(floor, decimalsOf(to))} ${plainSymbol(to)}`;
  else if (problem === 'lone-takes-all')
    label = 'Keep a little of the output yourself, or add another address';
  else if (minOut > quote.amountOut)
    label = `More than the swap returns (${fmt(quote.out, decimalsOf(to))} ${plainSymbol(to)})`;
  else if (pricing) label = 'Getting the relayer fee…';
  else if (planned) {
    label = planned.label;
    disabled = !(planned.deposit && depositForFees);
  } else if (from === native && value + relayFees > balance + 1e-12)
    label = `Leave ${fmt(relayFees, 6)} ${native} for relayer fees`;
  else if (relayFees > (privateBalance[native] ?? 0) + 1e-12)
    label = `Not enough private ${native} for the relayer fees`;
  else disabled = false;
  if (unpaid > 0) {
    label = `Pay the ${unpaid} remaining`;
    disabled = false;
  }

  const action = poolAction(live, label, disabled);
  const shortBalance = toPicked && value > balance && unpaid === 0;
  const needsFeeNote = !!planned?.deposit && unpaid === 0;
  const feeLine = feeNote(liveRelay, { moorRate: FEE.privateSwap });
  const fromWallet = walletChoice(liveRelay, walletShort);
  const extraSends = plan?.followUpSends ?? 0;
  const transactionsTip = [
    plan?.merges &&
      `Your balance is in ${plan.notes} notes, so ${plan.merges === 1 ? 'one transaction combines them' : `${plan.merges} transactions combine them`} first.`,
    extraSends > 0 &&
      `${extraSends === 1 ? 'One private send' : `${extraSends} private sends`} after the swap pay the other addresses.`,
    liveRelay.relay === 'network' && 'Each one pays its own relayer fee.',
  ]
    .filter(Boolean)
    .join(' ');

  // The error class lives in the dev-only engine module, so it is recognised by shape rather than imported.
  const unpaidFollowUps = (e: unknown): never => {
    const left = e as { retry?: RetryFrom; unpaid?: number; pending?: boolean; message?: string };
    if (typeof left.retry === 'function' && typeof left.unpaid === 'number') {
      retry.current = left.retry;
      setUnpaid(left.unpaid);
      void syncLocal();
      const next = left.pending
        ? 'Try again in a minute: Moor checks the chain first and pays only who is still unpaid.'
        : 'The swap won’t run twice, and nobody already paid is paid again.';
      throw new Error(`${left.message} ${next}`, { cause: e });
    }
    throw e;
  };
  const clearForm = () => {
    setAmount('');
    setSendOn(false);
    setRecipients([{ address: '', amount: '' }]);
  };

  const payRemaining = (again: RetryFrom) => {
    const count = unpaid;
    run.start(
      async (progress) => {
        await local.run(() => again(progress), null).catch(unpaidFollowUps);
        retry.current = null;
        setUnpaid(0);
        return count === 1 ? 'Paid the last address.' : `Paid the ${count} remaining addresses.`;
      },
      { onDone: clearForm },
    );
  };

  const open = () => {
    if (retry.current) return payRemaining(retry.current);
    if (!fresh || !plan) return;
    const drawn = drawRelay(liveRelay);
    const total = transactions;
    const paid = filled.length;
    const toOthers = sent;
    const [sold, bought] = [from, to];
    run.start(
      async (progress) => {
        // With merges or follow-up sends, every note groups under the transaction it belongs to, one row each.
        let group = '';
        const onStep = (step: SwapStep) => {
          group =
            step.phase === 'merge'
              ? ''
              : step.phase === 'swap'
                ? total > 1
                  ? 'Swapping'
                  : ''
                : `Paying more addresses (${step.index} of ${step.total})`;
        };
        const note = (text: string) => progress(group ? `${group}: ${text}` : text);
        const before = local.pool?.swaps()[0]?.id;
        await local
          .run((pool) => pool.swap(params, note, local.relayFor(drawn), onStep), {
            engine: (pool) => pool.swaps()[0]?.id,
            facts: {
              moorFee: feePaid(value * FEE.privateSwap, sold),
              ...relayerFeeFacts(drawn, relayerPart(drawn, total)),
            },
          })
          .catch(unpaidFollowUps);
        const latest = local.pool?.swaps()[0];
        // The scan can be behind the chain; the newest swap it knows is then an earlier one.
        if (!latest || latest.id === before)
          return `Swapped ${resultAmount(value)} ${sold} for ${bought}.`;
        const entered = `${resultAmount(latest.entered)} ${sold}`;
        if (paid === 0)
          return `Swapped ${entered} for ${resultAmount(latest.amountOut)} ${bought}.`;
        // What the router really paid, less every address, follow-ups included.
        const kept = Math.max(latest.amountOut - toOthers, 0);
        return `Swapped ${entered}, paid ${paid} Moor address${paid > 1 ? 'es' : ''} and kept ${resultAmount(kept)} ${bought}.`;
      },
      { onDone: clearForm },
    );
  };

  return (
    <>
      <Well
        label="Sell"
        held="private"
        token={from}
        onToken={pick('from')}
        amount={amount}
        onAmount={(v) => {
          setAmount(v);
          run.reset();
        }}
        usdValue={usdOf(value, from)}
        balance={balance}
        spendable={local.pool?.spendable('swap', from, relayFee) ?? balance}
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
        held="private"
        token={to}
        onToken={pick('to')}
        emptyToken={!toPicked}
        quickPicks={tokensFor(chain)
          .map((t) => t.symbol)
          .filter((sym) => sym !== from)
          .slice(0, 5)}
        amount={quote ? fmt(quote.out, decimalsOf(to)) : ''}
        usdValue={usdOf(quote?.out ?? 0, to)}
        pending={stale}
        quoting={loading && !quote}
        roll={-6}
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
              <TokenAmount amount={sent} token={to} places={decimalsOf(to)} /> of at least{' '}
              {fmt(floor, decimalsOf(to))} {plainSymbol(to)}
            </>
          ) : (
            <TokenAmount amount={sent} token={to} places={decimalsOf(to)} />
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
              relayerFees,
              ...(mergeFees ? [mergeFees] : []),
            ],
            {
              pending: !!liveRelay.noPool,
              upTo: liveRelay.auto && !liveRelay.order && liveRelay.feeFrom < relayFee,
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
                      {fmt(floor, decimalsOf(to))} {plainSymbol(to)}
                    </>
                  ),
                },
                {
                  key: 'moor',
                  label: `Moor fee (${feePct(FEE.privateSwap)})`,
                  value: <FeeCell amount={value * FEE.privateSwap} token={from} />,
                },
                !!quote.route && {
                  key: 'route',
                  label: <Term tip={TIPS.route}>Route</Term>,
                  value: quote.route,
                },
                relayerRow(liveRelay, relayerFees),
                !!mergeFees &&
                  mergeFees.amount > 0 && {
                    key: 'merge-fees',
                    label: <Term tip={TIPS.mergeFees}>Combining your balance</Term>,
                    value: (
                      <FeeCell
                        amount={mergeFees.amount}
                        token={mergeFees.token}
                        {...(mergeFees.from === undefined ? {} : { from: mergeFees.from })}
                      />
                    ),
                  },
                transactions > 1 && {
                  key: 'txs',
                  label: <Term tip={transactionsTip}>Transactions</Term>,
                  value: transactions,
                },
                !!plan?.mixesLabels && {
                  key: 'mix',
                  label: <Term tip={TIPS.mixedDeposits}>Deposit history</Term>,
                  value: 'More than one deposit',
                },
                filled.length > 0
                  ? visibleRow(
                      'Public',
                      `The pair, the amount in, what the router returned and the minimum are public. Which Moor addresses are paid, and each one’s share, stay private.${extraSends > 0 ? ' The private sends after the swap show as transactions, without who they pay or how much.' : ''}${senderNote(liveRelay.relay)}`,
                    )
                  : visibleRow(
                      'Public',
                      liveRelay.relay === 'network'
                        ? 'The pair, the amounts and the route are public. A relayer sends it, so who swapped stays private.'
                        : 'The pair, the amounts, the route and your wallet as the sender are public.',
                    ),
              ]}
            />
          )}
        </TradeSummary>
      </Reveal>
      {/* No relayer can take it: this changes who shows as the sender, so it stays in view above the button. */}
      <WalletWarning text={quote && run.phase === 'idle' ? fromWallet?.warning : null} />

      <ActionButton
        label={action.label}
        disabled={action.disabled}
        primary={!action.disabled}
        busy={stale && !action.disabled && !shortBalance && !needsFeeNote && unpaid === 0}
        run={run}
        onClick={(shortBalance && depositFirst) || (needsFeeNote && depositForFees) || open}
      />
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
      <Reveal show={!!planned?.note && !pricing && run.phase !== 'running'} gap={6}>
        <p className="rate__note rate__note--warn" role="status">
          {planned?.note}
        </p>
      </Reveal>
      <Reveal show={!live && value > 0} gap={6}>
        <p className="rate__note">{feeLine}</p>
      </Reveal>
    </>
  );
}
