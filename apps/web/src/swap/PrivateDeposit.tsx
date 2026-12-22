import { useState } from 'react';
import {
  chainOf,
  decimalsOf,
  FEE,
  feePct,
  depositable,
  floorTo,
  fmt,
  nativeNudge,
  paid,
  poolAction,
  priceOf,
  PRIVATE_BALANCE,
  stableFor,
  toInput,
  usdOf,
  type Symbol,
} from '../lib/market';
import { depositedText } from '../lib/catchUp';
import { poolChain } from '../lib/poolChains';
import { plainSymbol } from '../lib/tokens';
import { usePoolLive } from '../lib/pool';
import { useSession, type NewActivity } from '../lib/session';
import { useChainReset } from '../lib/useChainReset';
import { sanctionsBlock, useSanctions } from '../lib/sanctions';
import { localToken, useLocalAction } from '../lib/localAction';
import { Well } from '../components/Well';
import { Reveal } from '../components/Presence';
import { Term } from '../components/InfoTip';
import { feeSummary } from './privacy';
import { ActionButton, Details, FeeCell, TradeSummary } from './parts';
import { resultAmount, useInlineRun } from './inlineRun';
import { visibleRow, walletGasRow } from './rows';
import { takeDepositPick } from './connect';
import { TokenAmount } from '../components/figures/TokenAmount';

/**
 * Moves a token from the connected wallet into the private balance. Public onchain: the wallet, the token and the
 * amount show; the Moor fee comes out of the amount.
 */
export function PrivateDeposit() {
  const {
    publicBalance,
    publicByChain,
    privateBalance,
    balanceStatus,
    refreshBalance,
    walletShort,
    walletAddress,
    chain,
    settings,
  } = useSession();
  const local = useLocalAction();
  // Opened from another tab's "Deposit USDC first": start on the token that ran short.
  const [asked] = useState(takeDepositPick);
  const [token, setToken] = useState<Symbol>((asked?.symbol as Symbol) ?? stableFor(chain));
  const [amount, setAmount] = useState(asked?.amount ?? '');
  const run = useInlineRun();
  useChainReset((c) => {
    setToken(stableFor(c));
    setAmount('');
  });
  const sanctions = sanctionsBlock(
    useSanctions(chain, walletAddress, settings.rpc || undefined),
    'wallet',
  );

  const available = publicBalance[token] ?? 0;
  // A balance that was never read is unknown, not zero.
  const unread = !publicByChain[chain];
  const readFailed = unread && balanceStatus === 'error';
  const value = parseFloat(amount) || 0;
  const moorFee = value * FEE.deposit;
  const arrives = value - moorFee;
  const native = chainOf(chain).native;
  const nudge = nativeNudge({
    depositing: token,
    native,
    relay: settings.relay,
    feeFromAmount: !!poolChain(chain)?.feeForwarder,
    privateNative: privateBalance[native] ?? 0,
    walletNative: publicBalance[native] ?? 0,
    price: priceOf(native),
  });

  let label = 'Deposit';
  let disabled = false;
  if (!value) {
    label = 'Enter an amount';
    disabled = true;
  } else if (readFailed) {
    label = 'Read your balance again';
  } else if (unread) {
    label = 'Reading your balance';
    disabled = true;
  } else if (value > available) {
    label = `Not enough ${plainSymbol(token)}`;
    disabled = true;
  } else if (sanctions) {
    label = sanctions;
    disabled = true;
  }
  const action = poolAction(usePoolLive(), label, disabled);

  const deposit = () => {
    const entry: NewActivity = {
      scope: 'public',
      kind: 'Deposit',
      title: 'Into private balance',
      amount: `+${fmt(arrives)} ${token}`,
      status: 'Completed',
      from: walletAddress,
      to: PRIVATE_BALANCE,
      moorFee: paid(moorFee, token),
    };
    const result = depositedText(`${resultAmount(arrives)} ${token}`, chain);
    run.start(
      async (progress) => {
        await local.run((pool) => pool.deposit(localToken(token), amount, progress), entry);
        return result;
      },
      { onDone: () => setAmount('') },
    );
  };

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
        onAmount={(v) => {
          setAmount(v);
          run.reset();
        }}
        usdValue={usdOf(value, token)}
        balance={available}
        spendable={depositable(token, available, native)}
        loading={balanceStatus === 'loading'}
      />
      <Reveal show={value > 0} gap={8}>
        <TradeSummary
          lead={
            <>
              You get <TokenAmount amount={arrives} token={token} /> private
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
              walletGasRow,
              visibleRow(
                'Public',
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
        run={run}
        onClick={readFailed ? refreshBalance : deposit}
      />
    </>
  );
}
