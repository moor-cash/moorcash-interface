import { useState } from 'react';
import {
  FEE,
  decimalsOf,
  feePct,
  fmt,
  poolAction,
  stableFor,
  usdOf,
  type Symbol,
} from '../lib/market';
import { usePoolLive } from '../lib/pool';
import { useSession } from '../lib/session';
import { useChainReset } from '../lib/useChainReset';
import { sanctionsBlock, useSanctions } from '../lib/sanctions';
import { getAddress } from 'viem';
import { EVM_ADDRESS_HINT, evmAddressProblem, shortHex } from '../lib/address';
import { localToken, useLocalAction } from '../lib/localAction';
import { Review } from '../components/Review';
import { FeeIncrease } from '../components/FeeIncrease';
import { TIPS } from './tips';
import { swapRelayFees } from '../lib/split';
import { ActionButton, Details, FeeCell, TradeSummary } from './parts';
import { relayerRow, useDepositFirst, visibleRow } from './rows';
import { AddressWell } from './PrivatePanel';
import { Reveal } from '../components/Presence';
import { Well } from '../components/Well';
import {
  drawRelay,
  feeSummary,
  fallbackNote,
  mixedSourcesRow,
  relayRow,
  senderNote,
  type Relay,
  useRelay,
  walletChoice,
  withdrawFeeNote,
} from './privacy';

/**
 * Takes a token out of the private balance to any 0x address, the connected wallet included. Public onchain: the
 * destination, the token and the amount show; which private balance paid stays private.
 */
export function PrivateWithdraw() {
  const { privateBalance, chain, walletAddress, walletShort, settings, connected } = useSession();
  const local = useLocalAction();
  const [token, setToken] = useState<Symbol>(stableFor(chain));
  const [amount, setAmount] = useState('');
  const [to, setTo] = useState('');
  const liveRelay = useRelay();
  // Drawn when the review opens and kept until it closes, so the fee shown is the fee charged.
  const [drawn, setDrawn] = useState<Relay | null>(null);
  useChainReset((c) => {
    setToken(stableFor(c));
    setAmount('');
    setDrawn(null);
  });
  const relay = drawn ?? liveRelay;

  const value = parseFloat(amount) || 0;
  const balance = privateBalance[token];
  const typed = to.trim();
  const destProblem = typed ? evmAddressProblem(typed) : null;
  const destValid = !!typed && !destProblem;
  // Checksummed, so the review, the toast and the withdrawal all show the address exactly as it is sent.
  const dest = destValid ? getAddress(typed) : typed;
  const ownWallet = destValid && dest.toLowerCase() === walletAddress.toLowerCase();
  const sanctions = sanctionsBlock(
    useSanctions(chain, destValid ? dest : '', settings.rpc || undefined),
    'destination',
  );
  const native = relay.native;
  const received = value - value * FEE.withdraw;
  const relayFee = relay.relay === 'network' ? relay.fee : 0;
  // Planned with its relay terms: merges before it each pay a relayer fee, and the fee needs a separate native note.
  let merges = 0;
  let mixesLabels = false;
  let planError = '';
  if (local.pool && value > 0 && value <= balance) {
    try {
      ({ merges, mixesLabels } = local.pool.planWithdraw(localToken(token), amount, relayFee));
    } catch (e) {
      planError = e instanceof Error ? e.message : 'Moor could not plan this withdrawal.';
    }
  }
  const relayFees = swapRelayFees(relayFee, merges + 1);
  const depositFirst = useDepositFirst()(token);
  // Withdrawing the gas coin itself leaves room for the relayer fee, so Max stays withdrawable.
  const maxOut =
    token === native && relayFee > 0 ? Math.max(balance - swapRelayFees(relayFee, 1), 0) : balance;
  const feeLine = withdrawFeeNote(relay, FEE.withdraw);
  const fallback = fallbackNote(relay);

  let label = 'Review withdrawal';
  let disabled = true;
  if (!value) label = 'Enter an amount';
  else if (value > balance) {
    label = `Deposit ${token} first`;
    disabled = !depositFirst;
  } else if (planError) label = planError;
  else if (token === native && value + relayFees > balance + 1e-12)
    label = `Leave ${fmt(relayFees, 6)} ${native} for relayer fees`;
  else if (relayFees > privateBalance[native] + 1e-12)
    label = `Not enough private ${native} for the relayer fees`;
  else if (!dest) label = 'Add a destination address';
  else if (!destValid) label = 'Check the destination address';
  else if (sanctions) label = sanctions;
  else if (received <= 0) label = 'Fees are more than the amount';
  else disabled = false;

  const action = poolAction(usePoolLive(), label, disabled);
  const shortTo = destValid ? shortHex(dest) : '';
  const notOwn = 'Not your connected wallet.';

  return (
    <>
      <Well
        label="Withdraw"
        token={token}
        onToken={(sym) => {
          setToken(sym);
          setAmount('');
        }}
        amount={amount}
        onAmount={setAmount}
        usdValue={usdOf(value, token)}
        balance={connected ? balance : undefined}
        spendable={maxOut}
      />

      <AddressWell
        id="withdraw-to"
        label="To wallet"
        aside={
          <button
            type="button"
            className="chip chip--xs"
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

      <Reveal show={value > 0} gap={6}>
        <TradeSummary
          lead={
            <>
              Arrives {fmt(Math.max(received, 0))} {token}
            </>
          }
          fee={feeSummary(
            [
              { amount: value * FEE.withdraw, token },
              { amount: relayFee, token: native },
            ],
            {
              pending: !!relay.noPool,
              upTo: relay.auto && !relay.order && relay.feeFrom < relayFee,
            },
          )}
        >
          <Details
            rows={[
              {
                key: 'moor',
                label: `Moor fee (${feePct(FEE.withdraw)})`,
                value: <FeeCell amount={value * FEE.withdraw} token={token} />,
              },
              relayerRow(relay, relayFee, relay.auto && !relay.order ? relay.feeFrom : undefined),
              visibleRow(
                'Destination, token, amount',
                <>
                  The destination, the token and the amount are public. Which private balance paid
                  stays private. {TIPS.crowd}
                </>,
              ),
            ]}
          />
        </TradeSummary>
      </Reveal>
      <Reveal show={value > 0 && !!fallback} gap={6}>
        <p className="rate__note">{fallback}</p>
      </Reveal>

      <ActionButton
        label={action.label}
        disabled={action.disabled}
        primary={!action.disabled}
        onClick={
          value > balance && depositFirst ? depositFirst : () => setDrawn(drawRelay(liveRelay))
        }
      />

      {drawn && (
        <Review
          title="Review withdrawal"
          rows={[
            {
              label: 'From your private balance',
              value: `${fmt(value, decimalsOf(token))} ${token}`,
              strong: true,
            },
            {
              label: 'Arrives',
              value: `${fmt(received)} ${token}`,
              strong: true,
            },
            {
              label: 'To',
              value: (
                <>
                  <span className="mono">{shortTo}</span>
                  {ownWallet ? ' (your wallet)' : ''}
                </>
              ),
            },
            ...(merges > 0
              ? [
                  {
                    label: 'Before it sends',
                    value: `Combine notes first: ${merges} extra transaction${merges > 1 ? 's' : ''}${relay.relay === 'network' ? `, ${fmt(relay.fee * merges, 6)} ${native} more in relayer fees` : ''}`,
                  },
                ]
              : []),
            ...mixedSourcesRow(mixesLabels),
            relayRow(relay),
          ]}
          privacy={{
            kind: 'public',
            text:
              `The destination address, ${token} and the amount are public. Which private balance paid stays private.` +
              senderNote(relay.relay),
          }}
          footnote={feeLine}
          gasUnits={450_000}
          relayed={relay.relay === 'network'}
          fromWallet={walletChoice(relay, walletShort)}
          confirmLabel="Withdraw"
          doneText={`Withdrew ${fmt(received)} ${token} to ${ownWallet ? 'your wallet' : shortTo}.${local.proofNote}`}
          onConfirm={(progress) =>
            local.run(
              (pool) =>
                pool.withdraw(dest, localToken(token), amount, progress, local.relayFor(relay)),
              {
                scope: 'public',
                kind: 'Withdraw',
                title: `To ${shortTo}`,
                amount: `−${fmt(value)} ${token}`,
                status: 'Completed',
              },
            )
          }
          onFinished={() => {
            setAmount('');
            setTo('');
          }}
          onClose={() => setDrawn(null)}
        />
      )}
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
    </>
  );
}
