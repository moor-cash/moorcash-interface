import { getAddress } from 'viem';

import { Addr, Card } from '../components/chain/parts';
import { AltArrowRightLinear } from '../components/icons';
import { Link } from '../components/Link';
import { Reveal } from '../components/Presence';
import { RELAYERS_PATH } from '../content/pages';
import { shortHex } from '../lib/address';
import { chainOf } from '../lib/market';
import type { FirstRelayer } from '../lib/registry';
import { hostOf } from '../lib/relayers';
import { FeeList } from './FeeList';
import {
  answersAs,
  useFeeDoc,
  useFeeText,
  useHealth,
  useOfferedFees,
  type HealthRead,
  type RowFeeValue,
} from './hooks';
import { Back, CopyUrl, ReadMore } from './parts';
import { RelayerMark, RowFee, RowLabel, RowVerified, RowWho } from './RowParts';
import { STATUS_LABEL, healthStatus, type AnswerStatus } from './rules';
import { MoorChip, RelayerChip } from './StatusChip';
import type { FeeProbe } from './useRelayers';

/**
 * Moor's own relayer, while it is the only one there is (ADR-0065). It has no stake to show yet, so these screens show
 * what it answers for itself. The registry's list and detail page take over once the registry exists.
 */

const { native } = chainOf('robinhood');

/** What the app pays it; its own word for the fee stands in until the app has one, as it can be a little less. */
const feeOf = (health: HealthRead, paid: RowFeeValue): RowFeeValue => {
  if (health.kind === 'fail') return null;
  if (health.kind === 'loading' || paid === undefined) return undefined;
  return paid ?? Number(health.fee) / 1e18;
};

export function FirstRelayerTable({ relayer }: { relayer: FirstRelayer }) {
  const health = useHealth(relayer.url);
  const status = healthStatus(health);
  const offered = useOfferedFees('robinhood');
  const fee = useFeeText(feeOf(health, offered.feeOf(relayer.address)), native);
  const verified = answersAs(health, relayer.address);
  const name = hostOf(relayer.url) ?? shortHex(relayer.address);
  const label = [
    name,
    'run by Moor',
    verified && 'verified',
    status && STATUS_LABEL[status],
    fee && fee !== '—' && `fee ${fee}`,
  ];
  return (
    <div className="rl-table rl-table--first">
      <div className="rl-table__head" aria-hidden="true">
        <span>Relayer</span>
        <span>Fee</span>
        <span>Status</span>
        <span>Verified</span>
        <span />
      </div>
      <ul className="rl-rows">
        <li>
          <Link
            className="rl-row"
            href={`${RELAYERS_PATH}/${getAddress(relayer.address)}`}
            aria-label={label.filter(Boolean).join(', ')}
          >
            <RowWho
              name={name}
              address={relayer.address}
              url={relayer.url}
              verified={verified}
              moor
            />
            <RowFee text={fee} />
            <span className="rl-row__status">
              <RowLabel>Status</RowLabel>
              {status ? <RelayerChip status={status} /> : <span className="vghost vghost--chip" />}
            </span>
            <RowVerified verified={verified} />
            <AltArrowRightLinear size={16} className="rl-row__chev" aria-hidden="true" />
          </Link>
        </li>
      </ul>
    </div>
  );
}

const TROUBLE: Record<Exclude<AnswerStatus, 'online'>, string> = {
  stopped:
    'It answers, but it isn’t sending right now. Gas may be above its limit, or it is paused. Until it is back, the app offers to send from your own wallet.',
  silent:
    'It didn’t answer from this browser. Until it does, the app offers to send from your own wallet.',
};

export function FirstRelayerDetail({ relayer, probe }: { relayer: FirstRelayer; probe: FeeProbe }) {
  const status = healthStatus(useHealth(relayer.url));
  const fees = useFeeDoc(relayer.url, probe);
  const trouble = status && status !== 'online' ? TROUBLE[status] : null;
  return (
    <article className="rl-detail">
      <Back />
      <header className="vcard rl-detail__head">
        <RelayerMark address={relayer.address} moor />
        <div className="rl-detail__chips">
          {status ? <RelayerChip status={status} /> : <span className="vghost vghost--chip" />}
          <MoorChip />
        </div>
        <h1 className="vdetail__title rl-detail__title">
          {hostOf(relayer.url) ?? shortHex(relayer.address)}
        </h1>
        <p className="rl-detail__url">
          <RowLabel>URL</RowLabel>
          <span className="rl-detail__value">{relayer.url}</span>
          <CopyUrl url={relayer.url} />
        </p>
        <p className="rl-detail__meta">
          <RowLabel>Wallet</RowLabel>
          <Addr address={getAddress(relayer.address)} chain="robinhood" />
        </p>
        <Reveal show={trouble !== null}>
          <p className="rl-foot">{trouble}</p>
        </Reveal>
      </header>
      <FeeList read={fees} />
      <Card title="Stake">
        <p className="rl-fees__note">
          None yet, because there is no registry to stake in. When there is, this relayer registers
          and stakes like every other one, and the app picks among all of them.
        </p>
      </Card>
      <ReadMore />
    </article>
  );
}
