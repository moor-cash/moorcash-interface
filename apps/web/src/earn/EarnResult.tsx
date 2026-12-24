import type { ReactNode } from 'react';

import { TokenIcon } from '../components/Logos';
import { RunMark } from '../components/RunMark';
import { scanLags } from '../lib/catchUp';
import type { EarnVault } from '../lib/earnVaults';
import {
  decimalsOf,
  FEE,
  feePct,
  fmt,
  shortAmount,
  usdOf,
  usdText,
  type Symbol,
} from '../lib/market';
import { useMask } from '../lib/session';
import { FeeCell } from '../swap/parts';
import type { RelayerPart } from '../swap/privacy';
import { LendingMark } from './CollateralMark';
import { Head, Rows, TxLink } from './pieces';

/** A deposit or withdrawal that went through, as it was when it was confirmed. */
export type Receipt = {
  deposit: boolean;
  /** What went in, or what came out. */
  amount: number;
  token: Symbol;
  /** The whole deposit once this is counted, in the vault's asset. */
  left: number;
  rate: string;
  yearly: string;
  moorFee: { amount: number; token: Symbol };
  /** Null when the wallet sent it and paid the network itself. */
  relayerFee: RelayerPart | null;
  relayer: string | null;
  hash: string;
};

/** Closes a deposit or withdrawal: what moved, what is in the vault now, what it cost and where to look it up. */
export function EarnResult({
  vault,
  receipt,
  onVault,
  onClose,
}: {
  vault: EarnVault;
  receipt: Receipt;
  onVault: () => void;
  onClose: () => void;
}) {
  const mask = useMask();
  const { deposit, amount, token, left, relayerFee, relayer, hash } = receipt;
  const inVault: ReactNode = mask(usdText(usdOf(left, vault.asset)));
  return (
    <div className="earnd__view">
      <Head title={deposit ? 'Deposit complete' : 'Withdrawal complete'} onClose={onClose} />
      <div className="earnd__sum earnd__sum--done">
        <RunMark state="done" size={48} className="earnd__done" />
        <p className="earnd__total">{usdText(usdOf(amount, token))}</p>
        <p className="earnd__of">
          <TokenIcon symbol={token} size={24} />
          {deposit ? fmt(amount, Math.max(decimalsOf(token), 6)) : shortAmount(amount)} {token}{' '}
          {deposit ? 'now earns interest' : 'is in your private balance'}
        </p>
      </div>
      <Rows
        items={[
          {
            key: 'vault',
            label: 'Vault',
            value: (
              <span className="earnd__net">
                <LendingMark name={vault.curatorLogo} size={16} />
                {vault.name}
              </span>
            ),
          },
          { key: 'left', label: deposit ? 'Your deposit' : 'Still deposited', value: inVault },
          deposit && {
            key: 'rate',
            label: 'Rate',
            value: <span className="earnd__apy">{receipt.rate} APY</span>,
          },
          deposit && {
            key: 'yearly',
            label: 'Projected earnings',
            value: (
              <>
                <span className="earnd__gain">{receipt.yearly}</span> /year
              </>
            ),
          },
          {
            key: 'moor',
            label: `Moor fee (${feePct(FEE.privateSwap)})`,
            value: <FeeCell {...receipt.moorFee} />,
          },
          relayerFee && {
            key: 'relayer',
            label: 'Relayer fee',
            value: <FeeCell amount={relayerFee.amount} token={relayerFee.token} />,
          },
          {
            key: 'by',
            label: 'Sent by',
            value: relayer ? `Relayer ${relayer.slice(0, 6)}…${relayer.slice(-4)}` : 'Your wallet',
          },
          { key: 'tx', label: 'Transaction', value: <TxLink chain={vault.chain} hash={hash} /> },
        ]}
      />
      {scanLags(vault.chain) && (
        <p className="earnd__small earnd__small--mid">
          Your balance on Portfolio catches up in about a minute.
        </p>
      )}
      <div className="earnd__acts">
        <button type="button" className="act act--quiet" onClick={onVault}>
          {left > 0 ? 'View deposit' : 'View vault'}
        </button>
        <button type="button" className="act act--primary" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}
