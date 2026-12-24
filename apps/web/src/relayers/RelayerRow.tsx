import { AltArrowRightLinear } from '../components/icons';

import { Link } from '../components/Link';
import { RELAYERS_PATH } from '../content/pages';
import { shortHex } from '../lib/address';
import { amountText, dateText } from '../lib/format';
import type { RelayLog, RelayerRow as Row, StakeToken } from '../lib/relayers';
import { EXAMPLE_PATH } from './example';
import { ShareBar } from './ShareBar';
import { STATUS_LABEL } from './rules';
import { ExampleChip, FlagChip, MoorChip, RelayerChip } from './StatusChip';

const pct = (share: number) => (share * 100).toFixed(2).replace(/\.?0+$/, '');

/** One relayer in the list: host and address, stake and share, status. Opens its page. */
export function RelayerRow({
  row,
  token,
  relays,
  moor = false,
  example = false,
}: {
  row: Row;
  token: StakeToken;
  /** Null when the relay log is off; then the column is not drawn at all. */
  relays: RelayLog | null;
  /** Listed in MOOR_RELAYERS for this chain: labelled, and otherwise shown like any other row. */
  moor?: boolean;
  /** The illustrative relayer: badged, muted, and opening /relayers/example. */
  example?: boolean;
}) {
  const stake = amountText(row.staked, token.decimals);
  const name = row.host ?? shortHex(row.address);
  const stats = relays?.get(row.address.toLowerCase());
  return (
    <Link
      className={example ? 'rl-row rl-row--example' : 'rl-row'}
      href={example ? EXAMPLE_PATH : `${RELAYERS_PATH}/${row.address}`}
      aria-label={
        example
          ? `Example relayer ${name}, not a real relayer`
          : `${name}, ${moor ? 'run by Moor, ' : ''}${STATUS_LABEL[row.status]}, ${stake} ${token.symbol} staked`
      }
      data-relays={relays ? '' : undefined}
    >
      <span className="rl-row__who">
        <span className="rl-row__host" title={row.url}>
          {example && <ExampleChip />}
          {name}
        </span>
        <span className="rl-row__addr">
          <code>{shortHex(row.address)}</code>
        </span>
      </span>
      <span className="rl-row__stake">
        <span className="rl-row__amount">
          {stake} {token.symbol}
        </span>
        <span className="rl-row__share">
          {row.share !== null ? `${pct(row.share)}% of active stake` : '—'}
        </span>
      </span>
      <span className="rl-row__bar">{row.share !== null && <ShareBar share={row.share} />}</span>
      <span className="rl-row__status">
        <RelayerChip status={row.status} />
        {moor && <MoorChip />}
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
