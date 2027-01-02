import { useEffect, useState } from 'react';

import { FeeIncrease } from '../components/FeeIncrease';
import { InfoTip, Term } from '../components/InfoTip';
import { usePayingWallet } from '../components/PayingWallet';
import { Reveal } from '../components/Presence';
import type { Across, TokenThere } from '../components/TokenSelect';
import { Well } from '../components/Well';
import { TokenAmount } from '../components/figures/TokenAmount';
import { shortHex } from '../lib/address';
import { BIG_LOSS } from '../lib/bridge';
import { askToStay } from '../lib/busy';
import { localToken, relayerFeeFacts, useLocalAction, useProvingFiles } from '../lib/localAction';
import {
  chainOf,
  decimalsOf,
  FEE,
  feePct,
  floorTo,
  fmt,
  paid,
  poolAction,
  PRIVATE_BALANCE,
  shortAmount,
  stableFor,
  toInput,
  usd,
  usdOf,
  movedAmount,
  type Symbol,
} from '../lib/market';
import { usePoolLive } from '../lib/pool';
import { useSession, type NewActivity } from '../lib/session';
import { useSolanaWallet } from '../lib/solanaWallet';
import { plainSymbol } from '../lib/tokens';
import { fromUnits } from '../lib/units';
import { useChainReset } from '../lib/useChainReset';
import { walletWriting } from '../lib/walletAddress';
import type { CrossingDone, CrossingLeaving, CrossingQuote } from '../private/crossings';
import { planProblem, type PlanProblem } from '../private/feeNoteShort';
import type { LocalPlan } from '../private/localPool';
import { NotPossibleError } from '../private/refusals';
import { clearSent, useInlineRun } from './inlineRun';
import { keepSwap, keptSwap } from './keptSwap';
import { ActionButton, Details, FeeCell, FlipButton, TradeSummary, WalletWarning } from './parts';
import {
  drawRelay,
  feeSummary,
  relayerPart,
  useFeePricing,
  useRelay,
  walletChoice,
} from './privacy';
import { AddressWell } from './PrivatePanel';
import { useCrossingAhead } from './proofAhead';
import { useRecipient } from './recipient';
import { useDepositFirst, useDepositForFees, useShort } from './rows';
import { TIPS } from './tips';
import { QUOTE_REFRESH_MS, useQuote } from './useLocalQuote';

const BRIDGE: Record<CrossingQuote['agreed']['bridge'], string> = {
  relay: 'Relay',
  mayan: 'Mayan',
  debridge: 'deBridge',
  lifi: 'LI.FI',
};

type Plan = Pick<LocalPlan, 'merges' | 'ownFee'> & { problem: PlanProblem | null };
const NO_PLAN: Plan = { merges: 0, ownFee: null, problem: null };

const arrival = (seconds: number) =>
  seconds < 60 ? 'In under a minute' : `In about ${Math.ceil(seconds / 60)} min`;
const dollars = (n: number) => (n < 0.01 ? '<$0.01' : usd(n));

/** Sells from the private balance here for a token on another network, which ends up in the private balance there. */
export function CrossingSwap({
  to,
  across,
  onLeave,
}: {
  to: TokenThere;
  across: Across;
  /** A token of this network was picked instead: the ordinary form takes over from what is kept here. */
  onLeave: () => void;
}) {
  const session = useSession();
  const { chain, privateBalance, settings, payerShort, openPools, crossings, evmAddress } = session;
  const local = useLocalAction();
  const { pool } = local;
  const live = usePoolLive();
  const native = chainOf(chain).native;
  const there = chainOf(to.chain).name;
  const resume = keptSwap(chain);
  const [from, setFrom] = useState<Symbol>(resume?.from ?? native);
  const [amount, setAmount] = useState(resume?.amount ?? '');
  const [isAway, setAway] = useState(false);
  const [address, setAddress] = useState('');
  useEffect(() => {
    const before = keptSwap(chain);
    const pair = before && before.to !== from ? before : { to: stableFor(chain), toPicked: false };
    keepSwap({ chain, from, amount, to: pair.to, toPicked: pair.toPicked, across: to });
  }, [chain, from, amount, to]);
  const buyHere = (s: Symbol) => {
    const other = from === native ? stableFor(chain) : native;
    keepSwap({ chain, from: s === from ? other : from, amount, to: s, toPicked: true });
    onLeave();
  };
  const run = useInlineRun();
  const { reset } = run;
  useEffect(reset, [to, reset]);
  useChainReset((c) => {
    const kept = keptSwap(c);
    setFrom(kept?.from ?? chainOf(c).native);
    setAmount(kept?.amount ?? '');
    setAway(false);
    setAddress('');
    run.reset();
  });
  const relay = useRelay();
  const relayFee = relay.relay === 'network' ? relay.fee : 0;
  const pricing = useFeePricing(relayFee, from);
  const value = parseFloat(amount) || 0;
  useProvingFiles(pool, value);
  const swaps = crossings?.swaps.isOpen(to.chain) ? crossings.swaps : null;
  const taken = () => swaps!.written(to.chain, localToken(to.symbol));
  const leaving = (): CrossingLeaving => ({
    ...{ from: chain, to: to.chain, token: localToken(from), take: taken().take },
    amount: pool!.spends(localToken(from), amount),
  });
  const wish = () => ({
    ...leaving(),
    ...{ takeDecimals: taken().decimals, slippage: settings.slippage },
  });
  const {
    quote: fresh,
    previous,
    failed,
    loading,
    waiting,
    refresh: askPrice,
  } = useQuote<CrossingQuote & { sold: number }>(
    swaps,
    `${chain}:${from}>${to.chain}:${to.symbol}:${isAway}`,
    `${amount}:${relayFee}:${settings.slippage}`,
    value,
    swaps &&
      pool &&
      (async (onFirst) => {
        const priced = await swaps.quote(
          // Who gets it does not change the price, only that it stays out of the private balance there.
          { ...wish(), ...(isAway && { receiver: '0x' as const }) },
          pool.relayFeeUnits(relayFee),
          (first) => onFirst({ ...first, sold: value }),
        );
        return priced && { ...priced, sold: value };
      }),
    (e) => e.name === 'NotPossibleError',
  );
  const idle = run.phase === 'idle';
  useEffect(() => {
    if (!idle || loading || !value) return;
    const id = window.setTimeout(askPrice, QUOTE_REFRESH_MS);
    return () => window.clearTimeout(id);
  }, [idle, loading, value, amount, askPrice]);
  const quote = fresh ?? previous;
  const stale = !fresh && !!previous;
  const inToken = (units: bigint) =>
    fromUnits(units, swaps?.written(to.chain, localToken(to.symbol)).decimals ?? 18);
  const gets = quote ? inToken(quote.gets) : 0;
  // The fees belong to the amount that was priced, which is not the typed one while a new price is on its way.
  const sold = quote?.sold ?? value;
  const turnAround = () => {
    const pair = { to: stableFor(to.chain), toPicked: false };
    const back = { chain, symbol: from };
    const size = quote ? toInput(floorTo(gets, decimalsOf(to.symbol)), decimalsOf(to.symbol)) : '';
    keepSwap({ chain: to.chain, from: to.symbol, amount: size, ...pair, across: back });
    void session.setChain(to.chain);
  };

  const balance = privateBalance[from] ?? 0;
  const heldThere = session.privateByChain[to.chain];
  const isComing = !heldThere && !!session.comingChains?.includes(to.chain);
  const balanceThere = heldThere ? (heldThere[to.symbol] ?? 0) : isComing ? 0 : undefined;
  const writing = walletWriting(to.chain);
  const solanaWallet = useSolanaWallet()?.address ?? '';
  const mine = to.chain === 'solana' ? solanaWallet : evmAddress;
  const dest = isAway ? address.trim() : '';
  const misspelt = dest ? writing.problem(dest) : null;
  const poolThere = openPools.find((p) => p.chain === to.chain) ?? null;
  const recipient = useRecipient(poolThere, misspelt ? '' : dest, to.symbol);
  const destProblem = misspelt ?? recipient.problem;
  const shortTo = dest && !destProblem ? shortHex(dest) : '';

  let plan = NO_PLAN;
  if (pool && value > 0 && value <= balance) {
    try {
      plan = { ...pool.planWithdraw(localToken(from), amount, relayFee), problem: null };
    } catch (e) {
      plan = { ...NO_PLAN, problem: planProblem(e, 'Can’t swap this amount') };
    }
  }
  const { merges, problem: planned } = plan;
  const canLeave = !!swaps && !!pool && value > 0 && value <= balance && !planned && merges === 0;
  const leavesTo = isAway && dest && !destProblem ? swaps?.wordOf(to.chain, dest) : undefined;
  useCrossingAhead(
    swaps,
    canLeave && (!isAway || leavesTo)
      ? { ...leaving(), ...(leavesTo && { receiver: leavesTo }) }
      : null,
    run.phase === 'running',
  );
  const depositFirst = useDepositFirst()(from);
  const depositForFees = useDepositForFees()(relayFee);
  const { behind, short } = useShort();
  const missingFee = walletChoice(relay, payerShort)?.warning;
  const sender = usePayingWallet(relay.relay === 'self');

  const moorHere = { amount: sold * FEE.withdraw, token: from };
  const moorThere = {
    amount: isAway ? 0 : (gets * FEE.deposit) / (1 - FEE.deposit),
    token: to.symbol,
  };
  const [worthIn, worthOut] = [usdOf(sold, from), usdOf(gets, to.symbol)];
  const isPriced = worthIn !== null && worthOut !== null && !!quote;
  const moorFees = (usdOf(moorHere.amount, from) ?? 0) + (usdOf(moorThere.amount, to.symbol) ?? 0);
  // The prices of the two coins come from a market each, so what is lost between them can look like less than it is.
  const sureFees = moorFees + (usdOf(relayFee, native) ?? 0);
  const allFees = isPriced ? Math.max(worthIn - worthOut, sureFees) : null;
  const loss = isPriced && worthIn > 0 ? 1 - worthOut / worthIn : 0;

  const askAgain = failed === 'quote-failed' ? askPrice : null;
  let label = relay.relay === 'network' ? 'Swap privately' : 'Swap';
  let disabled = true;
  if (sender.missing) {
    label = sender.label;
    disabled = false;
  } else if (!value) label = 'Enter an amount';
  else if (value > balance) {
    label = short(`Deposit ${plainSymbol(from)} first`);
    disabled = !depositFirst;
  } else if (!swaps) label = `Opening your balance on ${there}…`;
  else if (pricing) label = 'Getting the relayer fee…';
  else if (planned) {
    label = short(planned.label);
    disabled = !(planned.deposit && depositForFees);
  } else if (waiting) label = waiting;
  else if (askAgain) {
    label = 'Couldn’t get a price. Try again';
    disabled = false;
  } else if (failed) label = failed;
  else if (!quote) label = 'No bridge takes this swap now';
  else if (isAway && !dest) label = 'Add a wallet';
  else if (destProblem) label = 'Check the address';
  else if (recipient.reading) label = 'Checking the address…';
  else disabled = false;
  const action = poolAction(live, label, disabled);

  const swap = () => {
    if (!fresh || !swaps) return;
    const terms = drawRelay(relay);
    const where = isAway ? `${shortTo} on ${there}` : `your private balance on ${there}`;
    const entry: NewActivity = {
      ...{ scope: 'public', kind: 'Swap', status: 'Pending', across: to.chain },
      title: `To ${isAway ? where : there}`,
      amount: `−${movedAmount(value)} ${from}`,
      pair: [from, to.symbol],
      from: PRIVATE_BALANCE,
      to: isAway ? dest : PRIVATE_BALANCE,
      moorFee: paid(moorHere.amount, from),
      ...relayerFeeFacts(terms, relayerPart(terms, merges + 1)),
    };
    const sold = `${shortAmount(value)} ${plainSymbol(from)}`;
    run.start(
      async (progress) => {
        let done!: CrossingDone;
        await local.run(async () => {
          const receiver = isAway && { receiver: swaps.wordOf(to.chain, dest) };
          const letGo = askToStay();
          try {
            done = await swaps.swap(
              { ...wish(), ...receiver, agreed: fresh.agreed },
              progress,
              local.relayFor(terms),
              letGo,
            );
          } finally {
            letGo();
          }
          return done;
        }, entry);
        const { state } = done;
        if (state === 'back') {
          void session.readChains?.(chain);
          throw new NotPossibleError(
            'The swap didn’t go through. Your money is back in your private balance.',
          );
        }
        const bought = `${shortAmount(inToken(done.amount))} ${plainSymbol(to.symbol)}`;
        if (state === 'arrived') {
          // Nothing on this network tells what reached a wallet on the other.
          if (isAway) entry.received = paid(inToken(done.amount), to.symbol);
          if (!isAway) void session.readChains?.(to.chain);
          return `Swapped ${sold} for ${bought}, now in ${where}.`;
        }
        crossings?.lookAgain();
        return {
          text: `Swapped ${sold} for about ${bought}. It’s on its way to ${where}.`,
          last: 'On its way',
        };
      },
      { onDone: () => setAmount(clearSent(amount)), onFail: askPrice },
    );
  };

  return (
    <>
      <Well
        label="Sell"
        held="private"
        token={from}
        onToken={(s) => {
          setFrom(s);
          run.reset();
        }}
        amount={amount}
        onAmount={(v) => {
          setAmount(v);
          run.reset();
        }}
        usdValue={usdOf(value, from)}
        balance={balance}
        spendable={pool?.spendable('withdraw', from, relayFee) ?? balance}
      />
      <FlipButton onClick={turnAround} />
      <Well
        label="Buy"
        held="private"
        token={to.symbol}
        onToken={buyHere}
        across={across}
        roll={-6}
        amount={quote ? fmt(gets, decimalsOf(to.symbol)) : ''}
        usdValue={usdOf(gets, to.symbol)}
        // What goes to a wallet does not add to it.
        balance={isAway ? undefined : balanceThere}
        loading={isComing}
        pending={stale}
        quoting={loading && !quote}
      />

      <div className="fanout">
        <div className="toggle-row">
          <label className="toggle">
            <input
              type="checkbox"
              role="switch"
              checked={isAway}
              onChange={(e) => {
                setAway(e.target.checked);
                run.reset();
              }}
            />
            <span className="toggle__track" aria-hidden="true" />
            <span>Send to a wallet on {there}</span>
          </label>
          <InfoTip label="Where does the swap end?">
            Left off, what you buy goes into your private balance on {there}. Turn this on to pay it
            out to a wallet there, in public.
          </InfoTip>
        </div>
      </div>
      <Reveal show={isAway}>
        <AddressWell
          id="crossing-to"
          label="To wallet"
          aside={
            mine && (
              <button
                type="button"
                className="chip chip--xs chip--plain"
                disabled={dest === mine}
                onClick={() => setAddress(mine)}
              >
                My wallet
              </button>
            )
          }
          placeholder={writing.placeholder}
          value={address}
          onChange={(v) => {
            setAddress(v);
            run.reset();
          }}
          invalid={!!destProblem}
          hint={destProblem ?? ''}
          hints={writing.problems}
          hintTone={destProblem ? 'error' : undefined}
          display={shortTo ? `${shortTo}${dest === mine ? ' · You' : ''}` : undefined}
        />
      </Reveal>
      {sender.dialog}

      <Reveal show={value > 0 && !!swaps && (loading || !!quote)}>
        <TradeSummary
          loading={!quote}
          stale={stale}
          lead={
            quote && (
              <>
                Arrives <TokenAmount amount={gets} token={to.symbol} />
              </>
            )
          }
          fee={
            allFees === null
              ? feeSummary([moorHere, moorThere], { label: 'Moor fee' })
              : `Fee ${dollars(allFees)}`
          }
        >
          {quote && (
            <Details
              stale={stale}
              rows={[
                {
                  key: 'min',
                  label: (
                    <Term tip="The least you get, unless gas on the other network more than doubles on the way. If the price moves past your price protection before the swap starts, it doesn’t start.">
                      Minimum received
                    </Term>
                  ),
                  value: `${fmt(inToken(quote.least), decimalsOf(to.symbol))} ${plainSymbol(to.symbol)}`,
                },
                {
                  key: 'moor',
                  label: `Moor fee on ${chainOf(chain).name} (${feePct(FEE.withdraw)})`,
                  value: <FeeCell {...moorHere} />,
                },
                !isAway && {
                  key: 'moor-there',
                  label: `Moor fee on ${there} (${feePct(FEE.deposit)})`,
                  value: <FeeCell {...moorThere} />,
                },
                {
                  key: 'way',
                  label: (
                    <Term tip="What the relayers, the bridge and the pools on the way take together.">
                      Relayers and bridge
                    </Term>
                  ),
                  value: allFees === null ? 'Already taken off' : dollars(allFees - moorFees),
                },
                {
                  key: 'bridge',
                  label: (
                    <Term tip="Moor asks several bridges for every swap and takes the one that leaves you the most.">
                      Cheapest bridge
                    </Term>
                  ),
                  value: BRIDGE[quote.agreed.bridge],
                },
                quote.agreed.seconds !== null && {
                  key: 'arrives',
                  label: 'Arrives',
                  value: arrival(quote.agreed.seconds),
                },
                merges > 0 && {
                  key: 'txs',
                  label: <Term tip={TIPS.mergeFees}>Transactions</Term>,
                  value: merges + 1,
                },
              ]}
            />
          )}
        </TradeSummary>
      </Reveal>
      {/* No relayer can take it: this changes who shows as the sender, so it stays in view above the button. */}
      <WalletWarning text={quote && idle && !sender.missing ? missingFee : null} />
      <WalletWarning
        text={
          value <= balance && idle && loss > BIG_LOSS
            ? `After every fee you get about ${Math.round(loss * 100)}% less than you sell.`
            : null
        }
      />

      <ActionButton
        label={action.label}
        disabled={action.disabled}
        primary={!action.disabled}
        busy={stale && !action.disabled && value <= balance && !planned}
        run={run}
        onClick={
          (sender.missing && sender.open) ||
          (value > balance && depositFirst) ||
          (planned?.deposit && depositForFees) ||
          askAgain ||
          swap
        }
      />
      {local.feeAsk && (
        <FeeIncrease
          unit={local.feeAsk.token ?? native}
          previousFee={local.feeAsk.previousFee}
          newFee={local.feeAsk.newFee}
          relayer={local.feeAsk.relayer}
          onContinue={() => local.feeAsk?.answer(true)}
          onCancel={() => local.feeAsk?.answer(false)}
        />
      )}
      <Reveal show={!!planned?.note && !behind && !pricing && run.phase !== 'running'}>
        <p className="rate__note rate__note--warn" role="status">
          {planned?.note}
        </p>
      </Reveal>
    </>
  );
}
