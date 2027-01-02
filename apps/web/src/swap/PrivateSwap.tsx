import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FEE,
  baseUnits,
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
  usdOf,
  type Symbol,
  shortAmount,
} from '../lib/market';
import { crosses } from '../lib/crossingChains';
import type { Across, TokenThere } from '../components/TokenSelect';
import { plainSymbol } from '../lib/tokens';
import type { BridgeToken } from '../lib/bridge';
import { usePoolLive } from '../lib/pool';
import { OlderPayments } from './OlderPayments';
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
  useProvingFiles,
} from '../lib/localAction';
import { usePayingWallet } from '../components/PayingWallet';
import { Well } from '../components/Well';
import type { OnSolana } from '../components/SolanaToken';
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
import { clearSent, useInlineRun } from './inlineRun';
import { relayerRow, useDepositFirst, useDepositForFees, useShort, visibleRow } from './rows';
import { TIPS } from './tips';
import { QUOTE_REFRESH_MS, useLocalQuote } from './useLocalQuote';
import { minOutFor, splitProblem } from '../lib/split';
import {
  drawRelay,
  feeSummary,
  feeNote,
  relayerPart,
  swapFeePaid,
  swapFeeParts,
  senderNote,
  useFeePricing,
  useRelay,
  missingFeeNote,
} from './privacy';
import { Fanout, type Payee, type Recipient } from './PrivatePanel';
import { CrossingSwap } from './CrossingSwap';
import { SolanaSwap } from './SolanaSwap';
import { UnderWay } from './UnderWay';
import { OpenOrders } from './OpenOrders';
import { useOpenOrders } from './useOpenOrders';
import { UnpaidSwaps } from './UnpaidSwaps';
import { addresses, paidText } from './unpaidText';
import { keepSwap, keptSwap } from './keptSwap';
import { usernamesOn } from '../lib/usernames';
import type {
  FollowUpsUnpaidError,
  LocalSwapParams,
  LocalSwapPlan,
  SwapStep,
} from '../private/localPool';
import { TokenAmount } from '../components/figures/TokenAmount';

type Pool = NonNullable<ReturnType<typeof useSession>['localPool']>;
type SolanaOrders = NonNullable<Pool['toSolana']>;
type RetryFrom = FollowUpsUnpaidError['retry'];

/** The error's class comes with the engine, which loads later, so it is known by its shape. */
const unpaidIn = (e: unknown) => {
  const left = e as FollowUpsUnpaidError;
  return typeof left.retry === 'function' && typeof left.unpaid === 'number' ? left : null;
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
        text="This pool has no swap router yet. Deposit, Send and Withdraw work."
      />
    );
  }
  if (localPool?.crossing) return <SwapHereOrAcross />;
  const toSolana = localPool?.toSolana;
  return toSolana ? <SwapHereOrToSolana engine={toSolana} /> : <PrivateSwapForm />;
}

/** The token bought decides the form: one of this network is swapped in its pool, any other crosses over. */
function SwapHereOrAcross() {
  const { chain } = useSession();
  const [there, setThere] = useState<TokenThere | null>(() => keptSwap(chain)?.across ?? null);
  // Selling on the network a token is bought on makes it an ordinary swap there, which starts with that token.
  const [buys, setBuys] = useState<Symbol | null>(null);
  useChainReset((c) => {
    setBuys(there?.chain === c ? there.symbol : null);
    setThere(keptSwap(c)?.across ?? (there?.chain === c ? null : there));
  });
  const orders = useOpenOrders();
  const across = useMemo<Across>(
    () => ({ value: there, reaches: crosses, onPick: setThere }),
    [there],
  );
  return (
    <>
      <OpenOrders {...orders} />
      <UnderWay />
      {there ? (
        <CrossingSwap to={there} across={across} onLeave={() => setThere(null)} />
      ) : (
        <PrivateSwapForm across={across} buys={buys} />
      )}
    </>
  );
}

/** The token bought decides where it goes: one of this network into the private balance, one on Solana to a wallet there. */
function SwapHereOrToSolana({ engine }: { engine: SolanaOrders }) {
  const { chain } = useSession();
  const [token, setToken] = useState<BridgeToken | null>(() => keptSwap(chain)?.onSolana ?? null);
  useChainReset(() => setToken(null));
  const orders = useOpenOrders();
  const onSolana = useMemo<OnSolana>(
    () => ({ value: token, lookUp: (mint) => engine.tokenAt(mint), onPick: setToken }),
    [token, engine],
  );
  return (
    <>
      <OpenOrders {...orders} />
      {token ? (
        <>
          <UnpaidSwaps />
          <SolanaSwap
            token={token}
            onSolana={onSolana}
            onLeave={() => setToken(null)}
            refresh={orders.refresh}
          />
        </>
      ) : (
        <PrivateSwapForm onSolana={onSolana} />
      )}
    </>
  );
}

function PrivateSwapForm({
  onSolana,
  across,
  buys = null,
}: {
  onSolana?: OnSolana;
  across?: Across;
  /** The token to start buying, where nothing was left on the form. */
  buys?: Symbol | null;
}) {
  const { chain, privateBalance, settings, payerShort, syncLocal, keepPaidName } = useSession();
  const local = useLocalAction();
  const live = usePoolLive();
  const native = chainOf(chain).native;
  const resume = keptSwap(chain);
  const [from, setFrom] = useState<Symbol>(
    resume?.from ?? (buys === native ? stableFor(chain) : native),
  );
  const [to, setTo] = useState<Symbol>(resume?.to ?? buys ?? stableFor(chain));
  // The Buy side starts empty; `to` only holds a placeholder until the first pick.
  const [toPicked, setToPicked] = useState(resume?.toPicked ?? !!buys);
  const [amount, setAmount] = useState(resume?.amount ?? '');
  useEffect(() => {
    keepSwap({ chain, from, to, toPicked, amount });
  }, [chain, from, to, toPicked, amount]);
  const [sendOn, setSendOn] = useState(false);
  const [recipients, setRecipients] = useState<Recipient[]>([{ address: '', amount: '' }]);
  const [payees, setPayees] = useState<Record<string, Payee>>({});
  const onChecked = useCallback(
    (address: string, payee: Payee) => setPayees((all) => ({ ...all, [address]: payee })),
    [],
  );
  // Every swap runs right here: its progress shows on the button, its result there and in a toast.
  const run = useInlineRun();
  // Set once a swap went through but some follow-up sends did not: the button then pays only those.
  const retry = useRef<RetryFrom | null>(null);
  const [unpaid, setUnpaid] = useState(0);
  // Who that swap pays by username, remembered once each has the money.
  const owed = useRef<{ address: string; name: string }[]>([]);
  useChainReset((c) => {
    const sold = chainOf(c).native;
    const picked = carriedPick(c, 'Buy token');
    setFrom(sold);
    setTo(picked && picked !== sold ? picked : stableFor(c));
    setToPicked(!!picked && picked !== sold);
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
    waiting,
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
  useProvingFiles(local.pool, value);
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
  const unchecked = usernamesOn() && filled.some((r) => !payees[r.address.trim()]?.ok);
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
  const transactions = plan ? plan.merges + 1 + plan.followUpSends : 1;
  const relayers = swapFeeParts({ relay: liveRelay, relayFee, from, quote, plan });
  const relayFees = relayers.inNative;
  const depositFirst = useDepositFirst()(from);
  const depositForFees = useDepositForFees()(relayFees);
  const { behind, short } = useShort();

  const askAgain = failed === 'quote-failed' ? refresh : null;
  let label = liveRelay.relay === 'network' ? 'Swap privately' : 'Swap';
  let disabled = true;
  if (!toPicked) label = 'Select a token';
  else if (!value) label = 'Enter an amount';
  else if (value > balance) {
    label = short(`Deposit ${plainSymbol(from)} first`);
    disabled = !depositFirst;
  } else if (waiting) label = waiting;
  else if (askAgain) {
    label = 'Couldn’t get a price. Try again';
    disabled = false;
  } else if (failed) label = failed;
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
  else if (unchecked) label = 'Check the Moor addresses';
  else if (pricing) label = 'Getting the relayer fee…';
  else if (planned) {
    label = short(planned.label);
    disabled = !(planned.deposit && depositForFees);
  } else if (from === native && value + relayFees > balance + 1e-12)
    label = short(`Leave ${fmt(relayFees, 6)} ${native} for relayer fees`);
  else if (relayFees > (privateBalance[native] ?? 0) + 1e-12)
    label = short(`Not enough private ${native} for the relayer fees`);
  else disabled = false;
  if (unpaid > 0) {
    label = `Pay the ${unpaid} remaining`;
    disabled = false;
  }
  const sender = usePayingWallet(liveRelay.relay === 'self');
  if (sender.missing) {
    label = sender.label;
    disabled = false;
  }

  const action = poolAction(live, label, disabled);
  const shortBalance = toPicked && value > balance && unpaid === 0;
  const needsFeeNote = !!planned?.deposit && unpaid === 0;
  const feeLine = feeNote(liveRelay, { moorRate: FEE.privateSwap });
  const missingFee = missingFeeNote(liveRelay, payerShort);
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

  const unpaidFollowUps = (e: unknown): never => {
    const left = unpaidIn(e);
    if (left) {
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
    setAmount(clearSent(amount));
    setSendOn(false);
    setRecipients([{ address: '', amount: '' }]);
  };

  const payRemaining = (again: RetryFrom) => {
    const count = unpaid;
    run.start(
      async (progress) => {
        await local
          .run(async (pool) => {
            const done = await again(progress);
            owed.current.forEach((p) => keepPaidName(pool, p.address, p.name));
            return done;
          }, null)
          .catch(unpaidFollowUps);
        retry.current = null;
        owed.current = [];
        setUnpaid(0);
        return paidText(count);
      },
      { onDone: clearForm, onFail: refresh },
    );
  };

  const open = () => {
    if (retry.current) return payRemaining(retry.current);
    if (!fresh || !plan) return;
    const drawn = drawRelay(liveRelay);
    const total = transactions;
    const paid = filled.length;
    const named = filled.flatMap((r) => {
      const address = r.address.trim();
      const name = payees[address]?.name;
      return name ? [{ address, name }] : [];
    });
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
        let unfinished = 0;
        await local
          .run(
            async (pool) => {
              const keep = (who: typeof named) =>
                who.forEach((p) => keepPaidName(pool, p.address, p.name));
              try {
                const done = await pool.swap(params, note, local.relayFor(drawn), onStep);
                keep(named);
                return done;
              } catch (e) {
                const left = unpaidIn(e);
                // No press is needed for what a relayer sends: the app goes on with it (FinishUnpaid.tsx).
                if (left && drawn.relay === 'network') {
                  keep(named);
                  unfinished = left.unpaid;
                  return left.swapDone;
                }
                // The swap may have landed with some of them paid and the rest left to the retry.
                const paidNow = new Set(pool.sent().map((p) => p.to));
                keep(named.filter((p) => paidNow.has(p.address)));
                owed.current = named;
                throw e;
              }
            },
            {
              engine: (pool) => pool.swaps()[0]?.id,
              facts: {
                moorFee: feePaid(value * FEE.privateSwap, sold),
                ...relayerFeeFacts(
                  drawn,
                  quote?.relayerTakes === undefined
                    ? relayerPart(drawn, total)
                    : swapFeePaid({ relay: drawn, relayFee, from, quote, plan }),
                ),
              },
            },
          )
          .catch(unpaidFollowUps);
        const still =
          unfinished > 0
            ? ` ${addresses(unfinished)} ${unfinished === 1 ? 'is' : 'are'} still being paid.`
            : '';
        const latest = local.pool?.swaps()[0];
        // The scan can be behind the chain; the newest swap it knows is then an earlier one.
        if (!latest || latest.id === before)
          return `Swapped ${shortAmount(value)} ${sold} for about ${shortAmount(fresh.out)} ${bought}.${still}`;
        const entered = `${shortAmount(latest.entered)} ${sold}`;
        if (paid === 0 || still)
          return `Swapped ${entered} for ${shortAmount(latest.amountOut)} ${bought}.${still}`;
        // What the router really paid, less every address, follow-ups included.
        const kept = Math.max(latest.amountOut - toOthers, 0);
        return `Swapped ${entered}, paid ${paid} Moor address${paid > 1 ? 'es' : ''} and kept ${shortAmount(kept)} ${bought}.`;
      },
      { onDone: clearForm, onFail: refresh },
    );
  };

  return (
    <>
      {/* The swap just made has the main button for this. */}
      {unpaid === 0 && <UnpaidSwaps />}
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
        onSolana={onSolana}
        across={across}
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
        balance={toPicked && !sendOn ? (privateBalance[to] ?? 0) : undefined}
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
        onChecked={onChecked}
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
      <Reveal show={toPicked && value > 0 && (loading || !!quote)}>
        <TradeSummary
          loading={!quote}
          stale={stale}
          lead={quote && <RateFlip from={from} to={to} amountIn={value} amountOut={quote.out} />}
          fee={feeSummary(
            [
              { amount: value * FEE.privateSwap, token: from },
              relayers.swap,
              ...(relayers.merges ? [relayers.merges] : []),
              ...(relayers.later ? [relayers.later] : []),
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
                relayerRow(liveRelay, relayers.swap),
                !!relayers.merges && {
                  key: 'merge-fees',
                  label: <Term tip={TIPS.mergeFees}>Combining your balance</Term>,
                  value: <FeeCell {...relayers.merges} />,
                },
                !!relayers.later && {
                  key: 'later-fees',
                  label: <Term tip={TIPS.laterFees}>Private sends after it</Term>,
                  value: <FeeCell {...relayers.later} />,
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
      <WalletWarning text={quote && !sender.missing && run.phase === 'idle' ? missingFee : null} />

      <ActionButton
        label={action.label}
        disabled={action.disabled}
        primary={!action.disabled}
        busy={
          stale &&
          !sender.missing &&
          !action.disabled &&
          !shortBalance &&
          !needsFeeNote &&
          unpaid === 0
        }
        run={run}
        onClick={
          (sender.missing && sender.open) ||
          (shortBalance && depositFirst) ||
          (needsFeeNote && depositForFees) ||
          askAgain ||
          open
        }
      />
      {sender.dialog}
      {local.feeAsk && (
        <FeeIncrease
          unit={local.feeAsk.token ?? chainOf(chain).native}
          previousFee={local.feeAsk.previousFee}
          newFee={local.feeAsk.newFee}
          relayer={local.feeAsk.relayer}
          onContinue={() => local.feeAsk?.answer(true)}
          onCancel={() => local.feeAsk?.answer(false)}
        />
      )}
      <OlderPayments />
      <Reveal show={!!planned?.note && !behind && !pricing && run.phase !== 'running'}>
        <p className="rate__note rate__note--warn" role="status">
          {planned?.note}
        </p>
      </Reveal>
      <Reveal show={!live && value > 0}>
        <p className="rate__note">{feeLine}</p>
      </Reveal>
    </>
  );
}
