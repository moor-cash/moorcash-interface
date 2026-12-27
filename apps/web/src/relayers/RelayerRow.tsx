import { AltArrowRightLinear } from '../components/icons';

import { Link } from '../components/Link';
import { RELAYERS_PATH } from '../content/pages';
import { shortHex } from '../lib/address';
import { amountText, dateText } from '../lib/format';
import type { Symbol } from '../lib/market';
import type { RelayLog, RelayerRow as Row, StakeToken } from '../lib/relayers';
import { EXAMPLE_PATH } from './example';
import { useFeeText, type RowFeeValue } from './hooks';
import { RowFee, RowWho } from './RowParts';
import { STATUS_LABEL } from './rules';
import { ExampleChip, FlagChip, RelayerChip } from './StatusChip';

const pct = (share: number) => (share * 100).toFixed(2).replace(/\.?0+$/, '');

/** One relayer in the list: who it is, its fee, its stake and share, its status. Opens its page. */
export function RelayerRow({
  row,
  token,
  fee,
  feeToken,
  relays,
  moor = false,
  example = false,
}: {
  row: Row;
  token: StakeToken;
  fee: RowFeeValue;
  /** The coin the fee is paid in. */
  feeToken: Symbol;
  /** Null when the relay log is off; then the column is not drawn at all. */
  relays: RelayLog | null;
  /** Listed in MOOR_RELAYERS for this chain: labelled, and otherwise shown like any other row. */
  moor?: boolean;
  /** The illustrative relayer: badged, muted, and opening /relayers/example. */
  example?: boolean;
}) {
  const stake = amountText(row.staked, token.decimals);
  const name = row.host ?? shortHex(row.address);
  const feeShown = useFeeText(fee, feeToken);
  const stats = relays?.get(row.address.toLowerCase());
  return (
    <Link
      className={example ? 'rl-row rl-row--example' : 'rl-row'}
      href={example ? EXAMPLE_PATH : `${RELAYERS_PATH}/${row.address}`}
      aria-label={
        example
          ? `Example relayer ${name}, not a real relayer`
          : [
              name,
              moor && 'run by Moor',
              STATUS_LABEL[row.status],
              feeShown && feeShown !== '—' && `fee ${feeShown}`,
              `${stake} ${token.symbol} staked`,
            ]
              .filter(Boolean)
              .join(', ')
      }
      data-relays={relays ? '' : undefined}
    >
      <RowWho name={name} address={row.address} url={row.url} moor={moor} />
      <RowFee text={feeShown} />
      <span className="rl-row__stake">
        <span className="rl-row__label">Stake </span>
        {stake} {token.symbol}
      </span>
      <span className="rl-row__share">
        <span className="rl-row__label">Share </span>
        {row.share === null ? '—' : `${pct(row.share)}%`}
      </span>
      <span className="rl-row__status">
        <RelayerChip status={row.status} />
        {example && <ExampleChip />}
        {!row.https && <FlagChip>Not https</FlagChip>}
        {row.bypassing && <FlagChip>Skipped on this device</FlagChip>}
      </span>
      {relays && (
        <span className="rl-row__last">
          {stats?.last ? dateText(stats.last) : stats ? 'Date unknown' : 'None yet'}
        </span>
      )}
      <AltArrowRightLinear size={16} className="rl-row__chev" aria-hidden="true" />
    </Link>
  );
}
