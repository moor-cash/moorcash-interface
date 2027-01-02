import { useState } from 'react';
import {
  chainOf,
  FEE,
  feePct,
  fmt,
  paid,
  poolAction,
  PRIVATE_BALANCE,
  movedAmount,
  type Symbol,
  usdOf,
  shortAmount,
} from '../lib/market';
import { plainSymbol } from '../lib/tokens';
import { usePoolLive } from '../lib/pool';
import { OlderPayments } from './OlderPayments';
import { useSession, type NewActivity } from '../lib/session';
import { planProblem, type PlanProblem } from '../private/feeNoteShort';
import type { LocalPlan } from '../private/localPool';
import { useChainReset } from '../lib/useChainReset';
import { sanctionsBlock, useSanctions } from '../lib/sanctions';
import { shortHex } from '../lib/address';
import { walletWriting } from '../lib/walletAddress';
import { useRecipient } from './recipient';
import { localToken, relayerFeeFacts, useLocalAction, useProvingFiles } from '../lib/localAction';
import { useProofAhead } from './proofAhead';
import { usePayingWallet } from '../components/PayingWallet';
import { FeeIncrease } from '../components/FeeIncrease';
import { Term } from '../components/InfoTip';
import { TIPS } from './tips';
import { swapRelayFees } from '../lib/split';
import { ActionButton, Details, FeeCell, TradeSummary, WalletWarning } from './parts';
import { clearSent, useInlineRun } from './inlineRun';
import { relayerRow, useDepositFirst, useDepositForFees, useShort, visibleRow } from './rows';
import { AddressWell } from './PrivatePanel';
import { WaitingWithdrawals } from './WaitingList';
import { useWaitingWithdrawals } from './waitingWithdrawals';
import { Reveal } from '../components/Presence';
import { Well } from '../components/Well';
import {
  feeSummary,
  relayerPart,
  senderNote,
  type Relay,
  useFeePricing,
  useRelay,
  missingFeeNote,
  withdrawFeeNote,
} from './privacy';
import { TokenAmount } from '../components/figures/TokenAmount';

type Plan = Pick<LocalPlan, 'merges' | 'mixesLabels' | 'ownFee' | 'accountFee'> & {
  problem: PlanProblem | null;
};
const NO_PLAN: Plan = { merges: 0, mixesLabels: false, ownFee: null, problem: null };

/**
 * Takes a token out of the private balance to any 0x address, the connected wallet included. Public onchain: the
 * destination, the token and the amount show; which private balance paid stays private.
 */
export function PrivateWithdraw() {
  const { privateBalance, chain, payer, payerShort, settings, connected } = useSession();
  const local = useLocalAction();
  const [token, setToken] = useState<Symbol>(chainOf(chain).native);
  const [amount, setAmount] = useState('');
  const [typedTo, setTypedTo] = useState('');
  // A choice, so it goes on to the wallet that is connected when it is sent.
  const [toMine, setToMine] = useState(false);
  const to = toMine ? payer : typedTo;
  const setTo = (address: string) => {
    setToMine(false);
    setTypedTo(address);
  };
  const liveRelay = useRelay();
  const run = useInlineRun();
  const waiting = useWaitingWithdrawals();
  // Drawn on the press and kept while it runs, so the fee shown is the fee charged. Its plan is kept as well: the notes
  // are taken from then on, and planning over the rest would show other figures.
  const [drawn, setDrawn] = useState<{ relay: Relay; plan: Plan } | null>(null);
  useChainReset((c) => {
    setToken(chainOf(c).native);
    setAmount('');
    setDrawn(null);
    run.reset();
  });
  const relay = drawn?.relay ?? liveRelay;

  const value = parseFloat(amount) || 0;
  useProvingFiles(local.pool, value);
  const balance = privateBalance[token] ?? 0;
  const typed = to.trim();
  const writing = walletWriting(chain);
  const misspelt = typed ? writing.problem(typed) : null;
  const recipient = useRecipient(local.pool, typed && !misspelt ? writing.spell(typed) : '', token);
  const destProblem = misspelt ?? recipient.problem;
  const destValid = !!typed && !destProblem;
  // In its one spelling, so the details, the toast and the withdrawal all show the address exactly as it is sent.
  const dest = destValid ? writing.spell(typed) : typed;
  const ownWallet = destValid && !!payer && dest === writing.spell(payer);
  const sanctions = sanctionsBlock(
    useSanctions(chain, destValid ? dest : '', settings.rpc || undefined),
    'destination',
  );
  const native = relay.native;
  const relayFee = relay.relay === 'network' ? relay.fee : 0;
  const pricing = useFeePricing(relayFee, token);
  // Planned with its relay terms: merges before it each pay a relayer fee, out of the amount or from a private note.
  const planWith = (fee: number): Plan => {
    if (!local.pool || !(value > 0 && value <= balance)) return NO_PLAN;
    try {
      return {
        ...local.pool.planWithdraw(localToken(token), amount, fee, destValid ? dest : undefined),
        problem: null,
      };
    } catch (e) {
      return { ...NO_PLAN, problem: planProblem(e, 'Can’t withdraw this amount') };
    }
  };
  const plan = drawn?.plan ?? planWith(relayFee);
  const { merges, mixesLabels, ownFee, accountFee = 0, problem: planned } = plan;
  const received = value - value * FEE.withdraw - (ownFee?.fromPaid ?? 0);
  const own = ownFee && { fee: ownFee, token, plannedFee: relayFee };
  const relayerFees = relayerPart(relay, merges + 1, own, accountFee);
  // What a private note of the native coin still has to pay.
  const relayFees = ownFee ? 0 : swapRelayFees(relayFee, merges + 1) + accountFee;
  const depositFirst = useDepositFirst()(token);
  const depositForFees = useDepositForFees()(relayFees);
  const { behind, short } = useShort();
  const maxOut = local.pool?.spendable('withdraw', token, relayFee) ?? balance;
  const feeLine = withdrawFeeNote(relay, FEE.withdraw);
  const missingFee = missingFeeNote(relay, payerShort);
  const sender = usePayingWallet(liveRelay.relay === 'self');
  const transactionsTip = [
    `Your balance is in more than one note, so ${merges === 1 ? 'one transaction combines them' : `${merges} transactions combine them`} first.`,
    relay.relay === 'network' && 'Each one pays its own relayer fee.',
  ]
    .filter(Boolean)
    .join(' ');

  let label = relay.relay === 'network' ? 'Withdraw privately' : 'Withdraw';
  let disabled = true;
  if (sender.missing) {
    label = sender.label;
    disabled = false;
  } else if (!value) label = 'Enter an amount';
  else if (value > balance) {
    label = short(`Deposit ${plainSymbol(token)} first`);
    disabled = !depositFirst;
  } else if (pricing) label = 'Getting the relayer fee…';
  else if (planned) {
    label = short(planned.label);
    disabled = !(planned.deposit && depositForFees);
  } else if (token === native && value + relayFees > balance + 1e-12)
    label = short(`Leave ${fmt(relayFees, 6)} ${native} for relayer fees`);
  else if (relayFees > (privateBalance[native] ?? 0) + 1e-12)
    label = short(`Not enough private ${native} for the relayer fees`);
  else if (!dest) label = 'Add a destination address';
  else if (!destValid) label = 'Check the destination address';
  else if (recipient.reading) label = 'Checking the address…';
  else if (sanctions) label = sanctions;
  else if (received <= 0) label = 'Fees are more than the amount';
  else disabled = false;

  const live = usePoolLive();
  const action = poolAction(live, label, disabled);
  const shortTo = destValid ? shortHex(dest) : '';

  const drawTerms = useProofAhead(
    local,
    liveRelay,
    !disabled && !planned && value <= balance && merges === 0
      ? { kind: 'withdraw', to: dest, token, amount }
      : null,
    run.phase === 'running',
  );

  const withdraw = () => {
    const terms = drawTerms();
    const entry: NewActivity = {
      scope: 'public',
      kind: 'Withdraw',
      title: `To ${shortTo}`,
      amount: `−${movedAmount(value)} ${token}`,
      status: 'Completed',
      from: PRIVATE_BALANCE,
      to: dest,
      moorFee: paid(value * FEE.withdraw, token),
      ...relayerFeeFacts(terms, relayerPart(terms, merges + 1, own, accountFee)),
    };
    setDrawn({
      relay: terms,
      plan: planWith(terms.relay === 'network' ? terms.fee : 0),
    });
    run.start(
      async (progress) => {
        try {
          let arrived = received;
          let halfway = false;
          await local.run(async (pool) => {
            const done = await pool.withdraw(
              dest,
              localToken(token),
              amount,
              progress,
              local.relayFor(terms),
            );
            arrived = done.received ?? arrived;
            halfway = done.waiting !== undefined;
            return done;
          }, entry);
          if (halfway) {
            await waiting.refresh();
            return 'The withdrawal left your private balance but hasn’t arrived yet. Finish it above.';
          }
          return `Withdrew ${shortAmount(arrived)} ${token} to ${ownWallet ? 'your wallet' : shortTo}.`;
        } finally {
          setDrawn(null);
        }
      },
      {
        onDone: () => {
          setAmount(clearSent(amount));
          setTypedTo(clearSent(typedTo));
          if (toMine) setToMine(false);
        },
      },
    );
  };

  return (
    <>
      <WaitingWithdrawals {...waiting} />
      <Well
        label="Withdraw"
        held="private"
        token={token}
        onToken={(sym) => {
          setToken(sym);
          setAmount('');
        }}
        amount={amount}
        onAmount={(v) => {
          setAmount(v);
          run.reset();
        }}
        usdValue={usdOf(value, token)}
        balance={connected ? balance : undefined}
        spendable={maxOut}
      />

      <AddressWell
        id="withdraw-to"
        label="To wallet"
        tip={writing.tip}
        aside={
          <button
            type="button"
            className="chip chip--xs chip--plain"
            disabled={!payer || ownWallet}
            onClick={() => setToMine(true)}
          >
            My wallet
          </button>
        }
        placeholder={writing.placeholder}
        value={to}
        onChange={setTo}
        invalid={!!dest && !destValid}
        hint={destProblem ?? ''}
        hints={writing.problems}
        display={destValid ? `${shortTo}${ownWallet ? ' · You' : ''}` : undefined}
        hintTone={destProblem ? 'error' : undefined}
      />

      <Reveal show={value > 0}>
        <TradeSummary
          lead={
            <>
              Arrives <TokenAmount amount={Math.max(received, 0)} token={token} />
            </>
          }
          fee={feeSummary([{ amount: value * FEE.withdraw, token }, relayerFees], {
            pending: !!relay.noPool,
            upTo: relay.auto && !relay.order && relay.feeFrom < relay.fee,
          })}
        >
          <Details
            rows={[
              {
                key: 'moor',
                label: `Moor fee (${feePct(FEE.withdraw)})`,
                value: <FeeCell amount={value * FEE.withdraw} token={token} />,
              },
              relayerRow(relay, relayerFees),
              merges > 0 && {
                key: 'txs',
                label: <Term tip={transactionsTip}>Transactions</Term>,
                value: merges + 1,
              },
              mixesLabels && {
                key: 'mix',
                label: <Term tip={TIPS.mixedDeposits}>Deposit history</Term>,
                value: 'More than one deposit',
              },
              visibleRow(
                'Public',
                <>
                  The destination, the token and the amount are public. Which private balance paid
                  stays private.{senderNote(relay.relay)} {TIPS.crowd}
                </>,
              ),
            ]}
          />
        </TradeSummary>
      </Reveal>

      {/* No relayer can take it: this changes who shows as the sender, so it stays in view above the button. */}
      <WalletWarning
        text={value > 0 && !sender.missing && run.phase === 'idle' ? missingFee : null}
      />
      <ActionButton
        label={action.label}
        disabled={action.disabled}
        primary={!action.disabled}
        run={run}
        onClick={
          (sender.missing && sender.open) ||
          (value > balance && depositFirst) ||
          (planned?.deposit && depositForFees) ||
          withdraw
        }
      />
      {sender.dialog}
      <OlderPayments />
      <Reveal show={!!planned?.note && !behind && !pricing && run.phase !== 'running'}>
        <p className="rate__note rate__note--warn" role="status">
          {planned?.note}
        </p>
      </Reveal>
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
      <Reveal show={!live && value > 0}>
        <p className="rate__note">{feeLine}</p>
      </Reveal>
    </>
  );
}
