import { getAddress } from 'viem';

import { Addr, Card } from '../components/chain/parts';
import { AltArrowRightLinear } from '../components/icons';
import { Link } from '../components/Link';
import { Reveal } from '../components/Presence';
import { RELAYERS_PATH } from '../content/pages';
import { shortHex } from '../lib/address';
import { amountText } from '../lib/format';
import type { FirstRelayer } from '../lib/registry';
import { hostOf } from '../lib/relayers';
import { FeeList } from './FeeList';
import { useFeeDoc, useHealth, type HealthRead } from './hooks';
import { Back, CopyUrl, ReadMore } from './parts';
import { STATUS_LABEL, healthStatus, type AnswerStatus } from './rules';
import { MoorChip, RelayerChip } from './StatusChip';
import type { FeeProbe } from './useRelayers';

/**
 * Moor's own relayer, while it is the only one there is (ADR-0065). It has no stake to show yet, so these screens show
 * what it answers for itself. The registry's list and detail page take over once the registry exists.
 */

const feeText = (fee: bigint) => `${amountText(fee, 18, 8)} ETH`;

function Chips({ status }: { status: AnswerStatus | null }) {
  return (
    <>
      {status ? <RelayerChip status={status} /> : <span className="vghost vghost--chip" />}
      <MoorChip />
    </>
  );
}

export function FirstRelayerTable({
  relayer,
  health,
}: {
  relayer: FirstRelayer;
  health: HealthRead;
}) {
  const status = healthStatus(health);
  const fee = health.kind === 'ok' ? feeText(health.fee) : null;
  const name = hostOf(relayer.url) ?? shortHex(relayer.address);
  const label = [name, 'run by Moor', status && STATUS_LABEL[status], fee && `fee ${fee}`];
  return (
    <div className="rl-table rl-table--first">
      <div className="rl-table__head" aria-hidden="true">
        <span>Relayer</span>
        <span>Fee</span>
        <span>Status</span>
        <span />
      </div>
      <ul className="rl-rows">
        <li>
          <Link
            className="rl-row"
            href={`${RELAYERS_PATH}/${getAddress(relayer.address)}`}
            aria-label={label.filter(Boolean).join(', ')}
          >
            <span className="rl-row__who">
              <span className="rl-row__host" title={relayer.url}>
                {name}
              </span>
              <span className="rl-row__addr">
                <code>{shortHex(relayer.address)}</code>
              </span>
            </span>
            <span className="rl-row__stake">
              {health.kind === 'loading' ? (
                <span className="vghost vghost--title" />
              ) : (
                <span className="rl-row__amount">{fee ?? '—'}</span>
              )}
              <span className="rl-row__share">
                {/* The column's header says it on wider screens. */}
                <span className="rl-row__label">Fee on </span>
                Robinhood Chain
              </span>
            </span>
            <span className="rl-row__status">
              <Chips status={status} />
            </span>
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
        <div className="rl-detail__chips">
          <Chips status={status} />
        </div>
        <h1 className="vdetail__title rl-detail__title">
          {hostOf(relayer.url) ?? shortHex(relayer.address)}
        </h1>
        <p className="rl-detail__url">
          <code>{relayer.url}</code>
          <CopyUrl url={relayer.url} />
        </p>
        <p className="rl-detail__meta">
          <Addr address={getAddress(relayer.address)} chain="robinhood" />
          <span>Robinhood Chain</span>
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
