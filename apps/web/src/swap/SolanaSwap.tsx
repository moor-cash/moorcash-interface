import { useEffect, useState } from 'react';
import {
  chainOf,
  FEE,
  feePct,
  paid,
  poolAction,
  PRIVATE_BALANCE,
  stableFor,
  usdOf,
  movedAmount,
  type Symbol,
  shortAmount,
} from '../lib/market';
import { BIG_LOSS, type BridgeToken } from '../lib/bridge';
import { shortHex } from '../lib/address';
import { plainSymbol } from '../lib/tokens';
import { usePoolLive } from '../lib/pool';
import { useSession, type NewActivity } from '../lib/session';
import { useSolanaWallet } from '../lib/solanaWallet';
import { useChainReset } from '../lib/useChainReset';
import { walletWriting } from '../lib/walletAddress';
import { localToken, relayerFeeFacts, useLocalAction, useProvingFiles } from '../lib/localAction';
import { planProblem, type PlanProblem } from '../private/feeNoteShort';
import type { LocalPlan } from '../private/localPool';
import { NotPossibleError } from '../private/refusals';
import type { SolanaQuote, SolanaSwapDone } from '../private/solanaOrders';
import { swapRelayFees } from '../lib/split';
import { FeeIncrease } from '../components/FeeIncrease';
import { Term } from '../components/InfoTip';
import { Reveal } from '../components/Presence';
import { useConnectSolana } from '../components/ConnectSolana';
import { usePayingWallet } from '../components/PayingWallet';
import type { OnSolana } from '../components/SolanaToken';
import { Well } from '../components/Well';
import { TokenAmount } from '../components/figures/TokenAmount';
import { ActionButton, Details, FeeCell, FlipArrows, TradeSummary, WalletWarning } from './parts';
import { clearSent, useInlineRun } from './inlineRun';
import { keepSwap, keptSwap } from './keptSwap';
import { AddressWell } from './PrivatePanel';
import {
  drawRelay,
  feeSummary,
  missingFeeNote,
  relayerPart,
  useFeePricing,
  useRelay,
} from './privacy';
import { useSolanaReceiver } from './recipient';
import { relayerRow, useDepositFirst, useDepositForFees, useShort } from './rows';
import { TIPS } from './tips';
import { QUOTE_REFRESH_MS, useQuote } from './useLocalQuote';

const WALLET = walletWriting('solana');
/** A swap that went out and brought nothing. The money waits in the note above the form (OpenOrders.tsx). */
const NOT_ARRIVED: Record<Exclude<SolanaSwapDone['state'], 'arrived' | 'open'>, string> = {
  waiting: 'The swap didn’t start. Your money is waiting in the note above.',
  cancelled: 'Nobody filled this swap. Your money is on its way back, see the note above.',
  returned: 'Nobody filled this swap. Your money came back, see the note above.',
};
/** Refusals the engine and the bridge word for the user. */
const WORDED = new Set(['BridgeRefusal', 'NotPossibleError']);

type Plan = Pick<LocalPlan, 'merges' | 'ownFee'> & { problem: PlanProblem | null };
const NO_PLAN: Plan = { merges: 0, ownFee: null, problem: null };

const percent = (part: number) => `${Math.round(part * 100)}%`;
const arrival = (seconds: number) =>
  seconds < 60 ? 'In under a minute' : `In about ${Math.ceil(seconds / 60)} min`;

/** Sells from the private balance for a token that arrives in a wallet on Solana. */
export function SolanaSwap({
  token,
  onSolana,
  onLeave,
  refresh,
}: {
  token: BridgeToken;
  onSolana: OnSolana;
  /** A token of this network was picked instead: the ordinary form takes over from what is kept here. */
  onLeave: () => void;
  refresh: () => Promise<void>;
}) {
  const { chain, privateBalance, settings, payerShort } = useSession();
  const local = useLocalAction();
  const { pool } = local;
  const live = usePoolLive();
  const native = chainOf(chain).native;
  const resume = keptSwap(chain);
  const [from, setFrom] = useState<Symbol>(resume?.from ?? native);
  const [amount, setAmount] = useState(resume?.amount ?? '');
  const mine = useSolanaWallet()?.address;
  /** Null until another address is typed: the tokens go to the Solana wallet that is connected. */
  const [typed, setTyped] = useState<string | null>(null);
  const to = typed ?? mine ?? '';
  useEffect(() => {
    const before = keptSwap(chain);
    const pair = before && before.to !== from ? before : { to: stableFor(chain), toPicked: false };
    keepSwap({ chain, from, amount, to: pair.to, toPicked: pair.toPicked, onSolana: token });
  }, [chain, from, amount, token]);
  const buyHere = (s: Symbol) => {
    const other = from === native ? stableFor(chain) : native;
    keepSwap({ chain, from: s === from ? other : from, amount, to: s, toPicked: true });
    onLeave();
  };
  const run = useInlineRun();
  const { reset } = run;
  useEffect(reset, [token.mint, reset]);
  const changeTo = (address: string | null) => {
    setTyped(address);
    reset();
  };
  const solana = useConnectSolana({ onConnected: () => changeTo(null) });
  useChainReset((c) => {
    setFrom(chainOf(c).native);
    setAmount('');
    run.reset();
  });

  const relay = useRelay();
  const relayFee = relay.relay === 'network' ? relay.fee : 0;
  const pricing = useFeePricing(relayFee, from);
  const value = parseFloat(amount) || 0;
  useProvingFiles(pool, value);
  const engine = pool?.toSolana ?? null;
  const {
    quote: fresh,
    previous,
    failed,
    loading,
    waiting,
    refresh: askPrice,
  } = useQuote<SolanaQuote>(
    pool,
    `${chain}:${from}>${token.mint}`,
    `${amount}:${relayFee}:${settings.slippage}`,
    value,
    engine &&
      (() => engine.quote(localToken(from), amount, token.mint, settings.slippage, relayFee)),
    (e) => WORDED.has(e.name),
  );
  const idle = run.phase === 'idle';
  useEffect(() => {
    if (!idle || loading || !value) return;
    const id = window.setTimeout(askPrice, QUOTE_REFRESH_MS);
    return () => window.clearTimeout(id);
  }, [idle, loading, value, amount, askPrice]);
  const quote = fresh ?? previous;
  const stale = !fresh && !!previous;

  const balance = privateBalance[from] ?? 0;
  const dest = to.trim();
  const misspelt = dest ? (engine?.checkWallet(dest) ?? WALLET.problem(dest)) : null;
  const receiver = useSolanaReceiver(engine, misspelt ? '' : dest);
  const destProblem = misspelt ?? receiver.problem;
  const destValid = !!dest && !destProblem;
  const shortTo = destValid ? shortHex(dest) : '';

  let plan = NO_PLAN;
  if (pool && value > 0 && value <= balance) {
    try {
      plan = { ...pool.planWithdraw(localToken(from), amount, relayFee), problem: null };
    } catch (e) {
      plan = { ...NO_PLAN, problem: planProblem(e, 'Can’t swap this amount') };
    }
  }
  const { merges, ownFee, problem: planned } = plan;
  const own = ownFee && { fee: ownFee, token: from, plannedFee: relayFee };
  const relayerFees = relayerPart(relay, merges + 1, own);
  // What a private note of the native coin still has to pay.
  const relayFees = ownFee ? 0 : swapRelayFees(relayFee, merges + 1);
  const depositFirst = useDepositFirst()(from);
  const depositForFees = useDepositForFees()(relayFees);
  const { behind, short } = useShort();
  const missingFee = missingFeeNote(relay, payerShort);
  const sender = usePayingWallet(relay.relay === 'self');

  // A big loss is asked about once more, and the yes holds for this swap at about this price.
  const pair = `${from}:${amount}>${token.mint}`;
  const [yes, setYes] = useState({ pair: '', loss: 0 });
  const acceptedLoss = yes.pair === pair ? yes.loss : 0;
  const loss = fresh?.loss ?? quote?.loss ?? 0;
  const bigLoss = loss > Math.max(BIG_LOSS, acceptedLoss + settings.slippage);

  const noWallet = !dest && !mine;
  const askAgain = failed === 'quote-failed' ? askPrice : null;
  let label = relay.relay === 'network' ? 'Swap privately' : 'Swap';
  let disabled = true;
  if (noWallet) {
    label = 'Connect a Solana wallet';
    disabled = false;
  } else if (sender.missing) {
    label = sender.label;
    disabled = false;
  } else if (!value) label = 'Enter an amount';
  else if (value > balance) {
    label = short(`Deposit ${plainSymbol(from)} first`);
    disabled = !depositFirst;
  } else if (pricing) label = 'Getting the relayer fee…';
  else if (planned) {
    label = short(planned.label);
    disabled = !(planned.deposit && depositForFees);
  } else if (relayFees > (privateBalance[native] ?? 0) + 1e-12)
    label = short(`Not enough private ${native} for the relayer fees`);
  else if (waiting) label = waiting;
  else if (askAgain) {
    label = 'Couldn’t get a price. Try again';
    disabled = false;
  } else if (failed) label = failed;
  else if (!quote) label = 'The fee is more than the amount';
  else if (!dest) label = 'Add a Solana wallet';
  else if (!destValid) label = 'Check the Solana address';
  else if (receiver.reading) label = 'Checking the address…';
  else {
    disabled = false;
    if (acceptedLoss && !bigLoss) label = `Swap anyway, lose about ${percent(loss)}`;
  }
  const action = poolAction(live, label, disabled);

  const swap = () => {
    if (!fresh || !engine) return;
    if (bigLoss) {
      setYes({ pair, loss });
      return;
    }
    const terms = drawRelay(relay);
    const sold = `${shortAmount(value)} ${plainSymbol(from)}`;
    const entry: NewActivity = {
      scope: 'public',
      kind: 'Swap',
      title: `To ${shortTo} on Solana`,
      amount: `−${movedAmount(value)} ${from}`,
      status: 'Completed',
      from: PRIVATE_BALANCE,
      to: dest,
      moorFee: paid(value * FEE.withdraw, from),
      ...relayerFeeFacts(terms, relayerPart(terms, merges + 1, own)),
    };
    run.start(
      async (progress) => {
        let bought = 0;
        let state = 'open' as SolanaSwapDone['state'];
        await local.run(async () => {
          const done = await engine.swap(
            {
              from: localToken(from),
              amount,
              to: dest,
              slippage: settings.slippage,
              quote: fresh,
              acceptedLoss,
            },
            progress,
            local.relayFor(terms),
          );
          ({ bought, state } = done);
          return done;
        }, entry);
        const swapped = `Swapped ${sold} for ${shortAmount(bought)} ${token.symbol}`;
        if (state === 'arrived') return `${swapped}, now in ${shortTo}.`;
        await refresh();
        if (state === 'open')
          return { text: `${swapped}. It’s on its way to ${shortTo}.`, last: 'On its way' };
        throw new NotPossibleError(NOT_ARRIVED[state]);
      },
      {
        onDone: () => {
          setAmount(clearSent(amount));
          setTyped(null);
        },
        onFail: askPrice,
      },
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
      {/* Nothing comes back from Solana this way, so the arrow only shows the direction. */}
      <div className="flip" aria-hidden="true">
        <span className="flip__btn flip__btn--still">
          <FlipArrows />
        </span>
      </div>
      <Well
        label="Buy"
        held="private"
        token={token.symbol}
        onToken={buyHere}
        onSolana={onSolana}
        roll={-6}
        amount={quote ? shortAmount(quote.out) : ''}
        usdValue={quote ? quote.price && quote.out * quote.price : 0}
        pending={stale}
        quoting={loading && !quote}
      />

      <AddressWell
        id="solana-to"
        label="To wallet"
        tip="Any Solana wallet. The tokens arrive there in public."
        aside={
          mine && (
            <button
              type="button"
              className="chip chip--xs chip--plain"
              disabled={dest === mine}
              onClick={() => changeTo(null)}
            >
              My wallet
            </button>
          )
        }
        placeholder={WALLET.placeholder}
        value={to}
        onChange={changeTo}
        invalid={!!destProblem}
        hint={destProblem ?? ''}
        hints={WALLET.problems}
        hintTone={destProblem ? 'error' : undefined}
        display={shortTo ? `${shortTo}${dest === mine ? ' · You' : ''}` : undefined}
      />
      {solana.dialog}
      {sender.dialog}

      <Reveal show={value > 0 && (loading || !!quote)}>
        <TradeSummary
          loading={!quote}
          stale={stale}
          lead={
            quote && (
              <>
                Arrives <TokenAmount amount={quote.out} token={token.symbol} />
              </>
            )
          }
          fee={feeSummary(
            [
              { amount: value * FEE.withdraw, token: from },
              relayerFees,
              { amount: quote?.bridgeFee ?? 0, token: native },
            ],
            {
              pending: !!relay.noPool,
              upTo: relay.auto && !relay.order && relay.feeFrom < relayFee,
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
                    <Term tip="The least you get. If the price moves past your price protection before the swap starts, it doesn’t start.">
                      Minimum received
                    </Term>
                  ),
                  value: `${shortAmount(quote.least)} ${token.symbol}`,
                },
                {
                  key: 'moor',
                  label: `Moor fee (${feePct(FEE.withdraw)})`,
                  value: <FeeCell amount={value * FEE.withdraw} token={from} />,
                },
                relayerRow(relay, relayerFees),
                {
                  key: 'bridge',
                  label: (
                    <Term tip="deBridge carries the swap to Solana and charges this for every order, whatever its size.">
                      Bridge fee
                    </Term>
                  ),
                  value: <FeeCell amount={quote.bridgeFee} token={native} />,
                },
                quote.seconds !== null && {
                  key: 'arrives',
                  label: 'Arrives',
                  value: arrival(quote.seconds),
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
            ? `On top of the fees, this swap loses about ${percent(loss)} of its value. A smaller amount may lose less.`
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
          (noWallet && solana.open) ||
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
