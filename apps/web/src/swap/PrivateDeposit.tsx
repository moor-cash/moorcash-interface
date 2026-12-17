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
import { ActionButton } from './parts';

/**
 * Moves a token from the connected wallet into the private balance. Public onchain: the wallet, the token and the
 * amount show; the Moor fee comes out of the amount.
 */
export function PrivateDeposit() {
  const { publicBalance, privateBalance, walletShort, walletAddress, chain, settings, notify } =
    useSession();
  const local = useLocalAction();
  const [token, setToken] = useState<Symbol>(stableFor(chain));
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
  const doneText = `Deposited ${fmt(value)} ${token}. ${fmt(arrives)} ${token} is now private.`;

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
      />
      <Reveal show={value > 0} gap={8}>
        <dl className="sdetails">
          <div>
            <dt>Arrives private</dt>
            <dd>
              {fmt(arrives)} {token}
            </dd>
          </div>
          <div>
            <dt>Moor fee ({feePct(FEE.deposit)})</dt>
            <dd>
              {fmt(moorFee)} {token}
            </dd>
          </div>
          <div>
            <dt>Network gas</dt>
            <dd>Paid from your wallet</dd>
          </div>
          <div>
            <dt>Public</dt>
            <dd>Your wallet {walletShort}, the token and the amount</dd>
          </div>
        </dl>
      </Reveal>
      <Reveal show={nudge !== null} gap={8}>
        <p className="rate__note">
          Relayer fees are paid in {native} from your private balance. Add a little {native} too, or
          later private actions will be sent from your wallet.{' '}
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
          doneText={`${doneText}${local.proofNote}`}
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
