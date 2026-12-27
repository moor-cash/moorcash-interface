import { AltArrowRightLinear } from '../components/icons';

import { Link } from '../components/Link';
import { RELAYERS_PATH } from '../content/pages';
import { shortHex } from '../lib/address';
import { amountText, dateText, fractionText } from '../lib/format';
import type { ChainId, Symbol } from '../lib/market';
import type { RelayLog, RelayerRow as Row, StakeToken } from '../lib/relayers';
import { EXAMPLE_PATH } from './example';
import { answersAs, useFeeText, useHealth, type RowFeeValue } from './hooks';
import { RowFee, RowVerified, RowWho } from './RowParts';
import { STATUS_LABEL } from './rules';
import { ExampleChip, FlagChip, MoorChip, RelayerChip } from './StatusChip';

/**
 * One relayer in the list: who it is, its fee, its stake, how likely it is to be picked, its status and whether it is
 * verified. Opens its page.
 */
export function RelayerRow({
  row,
  chain = 'robinhood',
  token,
  fee,
  feeToken,
  chance,
  relays,
  moor = false,
  example = false,
}: {
  row: Row;
  /** The chain the registry is on, which every listed relayer answers for. */
  chain?: ChainId;
  token: StakeToken;
  fee: RowFeeValue;
  /** The coin the fee is paid in. */
  feeToken: Symbol;
  /** Of being picked first, from 0 to 1; undefined while the fee lists are being read. */
  chance: number | undefined;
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
  // The example's made-up host is never asked, and nothing vouches for it.
  const health = useHealth(example ? null : row.url, chain);
  const verified = example ? false : answersAs(health, row.address);
  const stats = relays?.get(row.address.toLowerCase());
  return (
    <Link
      className={`rl-row${example ? ' rl-row--example' : ''}${moor ? ' rl-row--moor' : ''}`}
      href={example ? EXAMPLE_PATH : `${RELAYERS_PATH}/${row.address}`}
      aria-label={
        example
          ? `Example relayer ${name}, not a real relayer`
          : [
              name,
              moor && 'run by Moor',
              verified && 'verified',
              STATUS_LABEL[row.status],
              feeShown && feeShown !== '—' && `fee ${feeShown}`,
              `${stake} ${token.symbol} staked`,
            ]
              .filter(Boolean)
              .join(', ')
      }
      data-relays={relays ? '' : undefined}
    >
      <RowWho name={name} address={row.address} url={row.url} moor={moor} verified={verified} />
      <RowFee text={feeShown} />
      <span className="rl-row__stake">
        <span className="rl-row__label">Stake </span>
        {stake} {token.symbol}
      </span>
      <span className="rl-row__share">
        <span className="rl-row__label">Chance </span>
        {row.status !== 'active' || chance === undefined ? '—' : `${fractionText(chance)}%`}
      </span>
      <span className="rl-row__status">
        <RelayerChip status={row.status} />
        {moor && <MoorChip />}
        {example && <ExampleChip />}
        {!row.https && <FlagChip>Not https</FlagChip>}
        {row.bypassing && <FlagChip>Skipped on this device</FlagChip>}
      </span>
      <RowVerified verified={verified} />
      {relays && (
        <span className="rl-row__last">
          {stats?.last ? dateText(stats.last) : stats ? 'Date unknown' : 'None yet'}
        </span>
      )}
      <AltArrowRightLinear size={16} className="rl-row__chev" aria-hidden="true" />
    </Link>
  );
}
