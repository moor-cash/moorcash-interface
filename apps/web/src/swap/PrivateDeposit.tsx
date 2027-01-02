import { useState } from 'react';
import {
  chainOf,
  DEPOSIT_GAS_RESERVE,
  depositable,
  FEE,
  feePct,
  paid,
  poolAction,
  PRIVATE_BALANCE,
  movedAmount,
  type Symbol,
  usdOf,
} from '../lib/market';
import { depositedText, earlyDepositText } from '../lib/catchUp';
import { plainSymbol } from '../lib/tokens';
import { usePoolLive } from '../lib/pool';
import { useSession, type NewActivity } from '../lib/session';
import { useChainReset } from '../lib/useChainReset';
import { sanctionsBlock, useSanctions } from '../lib/sanctions';
import { LastSeen } from './LastSeen';
import { localToken, useLocalAction, useProvingFiles } from '../lib/localAction';
import { Well } from '../components/Well';
import { Reveal } from '../components/Presence';
import { usePayingWallet } from '../components/PayingWallet';
import { feeSummary } from './privacy';
import { useDepositAhead } from './proofAhead';
import { ActionButton, Details, FeeCell, TradeSummary } from './parts';
import { clearSent, resultAmount, useInlineRun } from './inlineRun';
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
    balanceStatus,
    refreshBalance,
    payer,
    payerShort,
    chain,
    settings,
    unlocked,
  } = useSession();
  const local = useLocalAction();
  // Opened from another tab's "Deposit USDC first": start on the token that ran short.
  const [asked] = useState(takeDepositPick);
  const [token, setToken] = useState<Symbol>((asked?.symbol as Symbol) ?? chainOf(chain).native);
  const [amount, setAmount] = useState(asked?.amount ?? '');
  const run = useInlineRun();
  useChainReset((c) => {
    setToken(chainOf(c).native);
    setAmount('');
  });
  const sanctions = sanctionsBlock(useSanctions(chain, payer, settings.rpc || undefined), 'wallet');

  const available = publicBalance[token] ?? 0;
  // A balance that was never read is unknown, not zero.
  const unread = !publicByChain[chain];
  const readFailed = unread && balanceStatus === 'error';
  const value = parseFloat(amount) || 0;
  useProvingFiles(local.deposits, value);
  const moorFee = value * FEE.deposit;
  const arrives = value - moorFee;

  const wallet = usePayingWallet(true);

  let label = 'Deposit';
  let disabled = false;
  if (wallet.missing) {
    label = wallet.label;
  } else if (!value) {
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
  } else if (chain === 'solana' && value > depositable(chain, token, available)) {
    // On the other chains the wallet itself says what its gas comes to.
    label = `Leave ${DEPOSIT_GAS_RESERVE.solana} SOL for the network`;
    disabled = true;
  } else if (sanctions) {
    label = sanctions;
    disabled = true;
  }
  const action = poolAction(usePoolLive(), label, disabled);
  useDepositAhead(
    local.deposits,
    value > 0 && !disabled && !readFailed && !wallet.missing ? { token, amount } : null,
    run.phase === 'running',
  );

  const deposit = () => {
    const entry: NewActivity = {
      scope: 'public',
      kind: 'Deposit',
      title: 'Into private balance',
      amount: `+${movedAmount(arrives)} ${token}`,
      status: 'Completed',
      from: payer,
      to: PRIVATE_BALANCE,
      moorFee: paid(moorFee, token),
    };
    const paidIn = `${resultAmount(arrives)} ${token}`;
    run.start(
      async (progress) => {
        const open = await local.runDeposit(
          (deposits) => deposits.deposit(localToken(token), amount, progress),
          entry,
        );
        return open ? depositedText(paidIn, chain) : earlyDepositText(paidIn);
      },
      { onDone: () => setAmount(clearSent(amount)) },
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
        spendable={depositable(chain, token, available)}
        loading={balanceStatus === 'loading'}
      />
      <Reveal show={value > 0}>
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
                `Depositing is public: your wallet ${payerShort}, ${token} and the amount. What you hold after that stays private.`,
              ),
            ]}
          />
        </TradeSummary>
      </Reveal>
      <Reveal show={!unlocked && !!local.deposits}>
        <LastSeen
          then="You can deposit now."
          otherwise={
            <p className="rate__note" role="status">
              Your private balance is still loading. You can deposit now, and it shows here once
              everything is read.
            </p>
          }
        />
      </Reveal>
      <ActionButton
        label={action.label}
        disabled={action.disabled}
        primary={!action.disabled}
        run={run}
        onClick={wallet.missing ? wallet.open : readFailed ? refreshBalance : deposit}
      />
      {wallet.dialog}
    </>
  );
}
