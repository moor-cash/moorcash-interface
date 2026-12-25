import { useState } from 'react';
import {
  FEE,
  feePct,
  fmt,
  paid,
  poolAction,
  PRIVATE_BALANCE,
  stableFor,
  usdOf,
  type Symbol,
} from '../lib/market';
import { plainSymbol } from '../lib/tokens';
import { usePoolLive } from '../lib/pool';
import { useSession, type NewActivity } from '../lib/session';
import { planProblem, type PlanProblem } from '../private/feeNoteShort';
import type { OwnFee } from '../private/localPool';
import { useChainReset } from '../lib/useChainReset';
import { sanctionsBlock, useSanctions } from '../lib/sanctions';
import { getAddress } from 'viem';
import { EVM_ADDRESS_HINT, evmAddressProblem, shortHex } from '../lib/address';
import { localToken, relayerFeeFacts, useLocalAction } from '../lib/localAction';
import { FeeIncrease } from '../components/FeeIncrease';
import { Term } from '../components/InfoTip';
import { TIPS } from './tips';
import { swapRelayFees } from '../lib/split';
import { ActionButton, Details, FeeCell, TradeSummary, WalletWarning } from './parts';
import { resultAmount, useInlineRun } from './inlineRun';
import { relayerRow, useDepositFirst, useDepositForFees, visibleRow } from './rows';
import { AddressWell } from './PrivatePanel';
import { takeWithdrawPick } from './connect';
import { WaitingWithdrawals } from './WaitingList';
import { useWaitingWithdrawals } from './waitingWithdrawals';
import { Reveal } from '../components/Presence';
import { Well } from '../components/Well';
import {
  drawRelay,
  feeSummary,
  relayerPart,
  senderNote,
  type Relay,
  useFeePricing,
  useRelay,
  walletChoice,
  withdrawFeeNote,
} from './privacy';
import { TokenAmount } from '../components/figures/TokenAmount';

/**
 * Takes a token out of the private balance to any 0x address, the connected wallet included. Public onchain: the
 * destination, the token and the amount show; which private balance paid stays private.
 */
export function PrivateWithdraw() {
  const { privateBalance, chain, walletAddress, walletShort, settings, connected } = useSession();
  const local = useLocalAction();
  const [asked] = useState(takeWithdrawPick);
  const [token, setToken] = useState<Symbol>(asked?.symbol ?? stableFor(chain));
  const [amount, setAmount] = useState(asked?.amount ?? '');
  const [to, setTo] = useState(asked?.to ?? '');
  const liveRelay = useRelay();
  const run = useInlineRun();
  const waiting = useWaitingWithdrawals();
  // Drawn on the press and kept while it runs, so the fee shown is the fee charged.
  const [drawn, setDrawn] = useState<Relay | null>(null);
  useChainReset((c) => {
    setToken(stableFor(c));
    setAmount('');
    setDrawn(null);
    run.reset();
  });
  const relay = drawn ?? liveRelay;

  const value = parseFloat(amount) || 0;
  const balance = privateBalance[token] ?? 0;
  const typed = to.trim();
  const destProblem = typed ? evmAddressProblem(typed) : null;
  const destValid = !!typed && !destProblem;
  // Checksummed, so the details, the toast and the withdrawal all show the address exactly as it is sent.
  const dest = destValid ? getAddress(typed) : typed;
  const ownWallet = destValid && dest.toLowerCase() === walletAddress.toLowerCase();
  const sanctions = sanctionsBlock(
    useSanctions(chain, destValid ? dest : '', settings.rpc || undefined),
    'destination',
  );
  const native = relay.native;
  const relayFee = relay.relay === 'network' ? relay.fee : 0;
  const pricing = useFeePricing(relayFee, token);
  // Planned with its relay terms: merges before it each pay a relayer fee, out of the amount or from a private note.
  let merges = 0;
  let ownFee: OwnFee | null = null;
  let mixesLabels = false;
  let planned: PlanProblem | null = null;
  if (local.pool && value > 0 && value <= balance) {
    try {
      ({ merges, mixesLabels, ownFee } = local.pool.planWithdraw(
        localToken(token),
        amount,
        relayFee,
      ));
    } catch (e) {
      planned = planProblem(e, 'Can’t withdraw this amount');
    }
  }
  const received = value - value * FEE.withdraw - (ownFee?.fromPaid ?? 0);
  const own = ownFee && { fee: ownFee, token, plannedFee: relayFee };
  const relayerFees = relayerPart(relay, merges + 1, own);
  // What a private note of the native coin still has to pay.
  const relayFees = ownFee ? 0 : swapRelayFees(relayFee, merges + 1);
  const depositFirst = useDepositFirst()(token);
  const depositForFees = useDepositForFees()(relayFees);
  const maxOut = local.pool?.spendable('withdraw', token, relayFee) ?? balance;
  const feeLine = withdrawFeeNote(relay, FEE.withdraw);
  const wallet = walletChoice(relay, walletShort);
  const transactionsTip = [
    `Your balance is in more than one note, so ${merges === 1 ? 'one transaction combines them' : `${merges} transactions combine them`} first.`,
    relay.relay === 'network' && 'Each one pays its own relayer fee.',
  ]
    .filter(Boolean)
    .join(' ');

  let label = relay.relay === 'network' ? 'Withdraw privately' : 'Withdraw';
  let disabled = true;
  if (!value) label = 'Enter an amount';
  else if (value > balance) {
    label = `Deposit ${plainSymbol(token)} first`;
    disabled = !depositFirst;
  } else if (pricing) label = 'Getting the relayer fee…';
  else if (planned) {
    label = planned.label;
    disabled = !(planned.deposit && depositForFees);
  } else if (token === native && value + relayFees > balance + 1e-12)
    label = `Leave ${fmt(relayFees, 6)} ${native} for relayer fees`;
  else if (relayFees > (privateBalance[native] ?? 0) + 1e-12)
    label = `Not enough private ${native} for the relayer fees`;
  else if (!dest) label = 'Add a destination address';
  else if (!destValid) label = 'Check the destination address';
  else if (sanctions) label = sanctions;
  else if (received <= 0) label = 'Fees are more than the amount';
  else disabled = false;

  const live = usePoolLive();
  const action = poolAction(live, label, disabled);
  const shortTo = destValid ? shortHex(dest) : '';
  const notOwn = 'Not your connected wallet.';

  const withdraw = () => {
    const terms = drawRelay(liveRelay);
    const entry: NewActivity = {
      scope: 'public',
      kind: 'Withdraw',
      title: `To ${shortTo}`,
      amount: `−${fmt(value)} ${token}`,
      status: 'Completed',
      from: PRIVATE_BALANCE,
      to: dest,
      moorFee: paid(value * FEE.withdraw, token),
      ...relayerFeeFacts(terms, relayerPart(terms, merges + 1, own)),
    };
    setDrawn(terms);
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
          return `Withdrew ${resultAmount(arrived)} ${token} to ${ownWallet ? 'your wallet' : shortTo}.`;
        } finally {
          setDrawn(null);
        }
      },
      {
        onDone: () => {
          setAmount('');
          setTo('');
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
        tip="Any 0x wallet. It receives the tokens in public. To keep them private, use Send with a Moor address instead."
        aside={
          <button
            type="button"
            className="chip chip--xs chip--plain"
            disabled={!walletAddress || ownWallet}
            onClick={() => setTo(walletAddress)}
          >
            My wallet
          </button>
        }
        placeholder="Any 0x address"
        value={to}
        onChange={setTo}
        invalid={!!dest && !destValid}
        hint={!dest ? '' : destProblem ? EVM_ADDRESS_HINT[destProblem] : ownWallet ? '' : notOwn}
        hints={[notOwn, ...Object.values(EVM_ADDRESS_HINT)]}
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
      <WalletWarning text={value > 0 && run.phase === 'idle' ? wallet?.warning : null} />
      <ActionButton
        label={action.label}
        disabled={action.disabled}
        primary={!action.disabled}
        run={run}
        onClick={
          (value > balance && depositFirst) || (planned?.deposit && depositForFees) || withdraw
        }
      />
      <Reveal show={!!planned?.note && !pricing && run.phase !== 'running'}>
        <p className="rate__note rate__note--warn" role="status">
          {planned?.note}
        </p>
      </Reveal>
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
      <Reveal show={!live && value > 0}>
        <p className="rate__note">{feeLine}</p>
      </Reveal>
    </>
  );
}
