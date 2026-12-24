import { useState } from 'react';
import { useAnnouncedWallets, walletNamed, type WalletRow } from '../lib/wallets';
import { MARKS } from './walletMarks';

export function WalletMark({
  row,
  size = 40,
}: {
  row: Pick<WalletRow, 'id' | 'name' | 'icon'>;
  size?: number;
}) {
  // A CSP that blocks data: images fails the announced icon; the letter takes its place.
  const [broken, setBroken] = useState(false);
  const Mark = row.id ? MARKS[row.id] : undefined;
  if (Mark)
    return <Mark size={size} variant="branded" className={`logo logo--${row.id}`} aria-hidden />;
  if (row.icon && !broken)
    return (
      <img
        className="logo cw__img"
        src={row.icon}
        width={size}
        height={size}
        alt=""
        onError={() => setBroken(true)}
      />
    );
  return (
    <span className="cw__letter" aria-hidden="true">
      {row.name.charAt(0).toUpperCase()}
    </span>
  );
}

/** The mark of the connected wallet, which the session knows by its name. */
export function ConnectedWalletMark({ name }: { name: string }) {
  return <WalletMark row={walletNamed(name, useAnnouncedWallets())} />;
}
