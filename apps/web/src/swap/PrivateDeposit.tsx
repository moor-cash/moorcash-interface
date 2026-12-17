import { useState } from 'react';
import {
  chainOf,
  decimalsOf,
  FEE,
  feePct,
  floorTo,
  fmt,
  nativeNudge,
  poolAction,
  priceOf,
  stableFor,
  toInput,
  usdOf,
  type Symbol,
} from '../lib/market';
import { usePoolLive } from '../lib/pool';
import { useSession } from '../lib/session';
import { useChainReset } from '../lib/useChainReset';
import { sanctionsBlock, useSanctions } from '../lib/sanctions';
import { localToken, useLocalAction } from '../lib/localAction';
import { Well } from '../components/Well';
import { Review } from '../components/Review';
import { Reveal } from '../components/Presence';
import { Term } from '../components/InfoTip';
import { feeSummary } from './privacy';
import { ActionButton, Details, FeeCell, TradeSummary } from './parts';
import { visibleRow } from './rows';
import { takeDepositPick } from './connect';

/**
 * Moves a token from the connected wallet into the private balance. Public onchain: the wallet, the token and the
 * amount show; the Moor fee comes out of the amount.
 */
export function PrivateDeposit() {
  const {
    publicBalance,
    privateBalance,
    balanceStatus,
    walletShort,
    walletAddress,
    chain,
    settings,
    notify,
  } = useSession();
  const local = useLocalAction();
  // Opened from another tab's "Deposit USDC first": start on the token that ran short.
  const [token, setToken] = useState<Symbol>(
    () => (takeDepositPick() as Symbol | null) ?? stableFor(chain),
  );
  const [amount, setAmount] = useState('');
  const [reviewing, setReviewing] = useState(false);
  useChainReset((c) => {
    setToken(stableFor(c));
    setAmount('');
  });
  const sanctions = sanctionsBlock(
    useSanctions(chain, walletAddress, settings.rpc || undefined),
    'wallet',
  );

  const available = publicBalance[token];
  const value = parseFloat(amount) || 0;
  const moorFee = value * FEE.deposit;
  const arrives = value - moorFee;
  const native = chainOf(chain).native;
  const nudge = nativeNudge({
    depositing: token,
    native,
    relay: settings.relay,
    privateNative: privateBalance[native],
    walletNative: publicBalance[native],
    price: priceOf(native),
  });

  let label = 'Review deposit';
  let disabled = false;
  if (!value) {
    label = 'Enter an amount';
    disabled = true;
  } else if (value > available) {
    label = `Not enough ${token}`;
    disabled = true;
  } else if (sanctions) {
    label = sanctions;
    disabled = true;
  }
  const action = poolAction(usePoolLive(), label, disabled);

  const submit = (progress: (note: string) => void) =>
    local.run((pool) => pool.deposit(localToken(token), amount, progress), {
      scope: 'public',
      kind: 'Deposit',
      title: 'Into private balance',
      amount: `+${fmt(arrives)} ${token}`,
      status: 'Completed',
    });
  const doneText = `${fmt(arrives)} ${token} is now private`;

  return (
    <>
      <Well
        label="Deposit"
        token={token}
        onToken={(s) => {
          setToken(s);
          setAmount('');
        }}
        amount={amount}
        onAmount={setAmount}
        usdValue={usdOf(value, token)}
        balance={available}
        loading={balanceStatus === 'loading'}
      />
      <Reveal show={value > 0} gap={8}>
        <TradeSummary
          lead={
            <>
              You get {fmt(arrives)} {token} private
            </>
          }
          fee={feeSummary([{ amount: moorFee, token }], { label: 'Moor fee' })}
        >
          <Details
            rows={[
              {
                key: 'moor',
                label: `Moor fee (${feePct(FEE.deposit)})`,
                value: <FeeCell amount={moorFee} token={token} />,
              },
              { key: 'gas', label: 'Network gas', value: 'Paid by your wallet' },
              visibleRow(
                'Wallet, token, amount',
                `Depositing is public: your wallet ${walletShort}, ${token} and the amount. What you do after stays private.`,
              ),
            ]}
          />
        </TradeSummary>
      </Reveal>
      <Reveal show={nudge !== null} gap={8}>
        <p className="rate__note tnote">
          <Term
            tip={`Relayer fees are paid in ${native} from your private balance. Without it, later private actions are sent from your wallet, which shows it as the sender.`}
            label={`Why add ${native}?`}
          >
            {`Add a little ${native} for relayer fees.`}
          </Term>{' '}
          <button
            type="button"
            className="chip"
            onClick={() => {
              setToken(native);
              setAmount(toInput(floorTo(nudge ?? 0, decimalsOf(native)), decimalsOf(native)));
            }}
          >
            Deposit {fmt(floorTo(nudge ?? 0, decimalsOf(native)), decimalsOf(native))} {native}
          </button>
        </p>
      </Reveal>
      <ActionButton
        label={action.label}
        disabled={action.disabled}
        primary={!action.disabled}
        onClick={() => setReviewing(true)}
      />
      {reviewing && (
        <Review
          title="Review deposit"
          rows={[
            { label: 'From your wallet', value: `${fmt(value)} ${token}`, strong: true },
            {
              label: 'Moor fee',
              value: `${fmt(moorFee)} ${token} (${feePct(FEE.deposit)})`,
            },
            { label: 'Arrives private', value: `${fmt(arrives)} ${token}`, strong: true },
          ]}
          privacy={{
            kind: 'public',
            text: `Depositing is public: your wallet ${walletShort}, ${token} and the amount. What you do after stays private.`,
          }}
          gasUnits={250_000}
          confirmLabel="Deposit"
          doneText={`${doneText}.${local.proofNote}`}
          onConfirm={submit}
          onFinished={() => {
            setAmount('');
            notify(doneText);
          }}
          onClose={() => setReviewing(false)}
        />
      )}
    </>
  );
}
