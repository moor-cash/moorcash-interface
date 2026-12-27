import {
  ArrowLeftLinear,
  FireBold,
  HourglassBold,
  LayersMinimalisticBold,
  ShuffleLinear,
} from '../components/icons';
import type { Address } from 'viem';

import { IconChip } from '../components/IconChip';
import { Link } from '../components/Link';
import { Mark } from '../components/Mark';
import { RELAYERS_PATH } from '../content/pages';
import { shortHex } from '../lib/address';
import { FIRST_RELAYER } from '../lib/registry';
import { Card } from '../components/chain/parts';
import { EXAMPLE_PATH } from './example';

/** Before the registry exists: one quiet line above the real layout, so nothing below reads as live. */
export function StatusLine() {
  return (
    <p className="rl-status" role="status">
      <Mark tone="info" chip={24} />
      <span>
        {FIRST_RELAYER
          ? 'Moor’s own relayer sends private transactions for now. Others can join once the registry is deployed.'
          : 'The relayer registry isn’t deployed yet, so private transactions send from your own wallet.'}
      </span>
    </p>
  );
}

const STEPS = [
  {
    icon: <IconChip icon={LayersMinimalisticBold} hue="blue" />,
    title: 'Register a URL and stake the registry’s token.',
  },
  {
    icon: <IconChip icon={ShuffleLinear} hue="robin" />,
    title: 'The app picks one at random. Each has the same chance and is paid the same fee.',
  },
  {
    icon: <IconChip icon={FireBold} hue="orange" />,
    title: 'Each relay burns a fixed share of its fee from the stake.',
  },
  {
    icon: <IconChip icon={HourglassBold} hue="amber" />,
    title: 'Unstaked tokens wait a fixed delay. Stake is never slashed.',
  },
];

/** How listing works, with no figure the chain hasn't set. */
export function HowItWorks() {
  return (
    <Card title="How it will work" className="rl-how">
      <ol className="vsteps">
        {STEPS.map((s) => (
          <li key={s.title} className="vsteps__row ic-row">
            {s.icon}
            <p>{s.title}</p>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** A relayer link opened before the registry exists: nothing to look up yet. */
export function NotLiveRelayer({ address }: { address: Address }) {
  return (
    <div className="rl-detail">
      <Link className="vback" href={RELAYERS_PATH}>
        <ArrowLeftLinear size={16} aria-hidden="true" />
        All relayers
      </Link>
      <StatusLine />
      <section className="vcard vmissing" aria-labelledby="rl-notlive-title">
        <h1 id="rl-notlive-title" className="vhead__title">
          Relayer <code>{shortHex(address)}</code>
        </h1>
        <p>This relayer can’t be looked up until the registry is live.</p>
        <Link className="vlink vlink--sm" href={EXAMPLE_PATH}>
          See an example relayer page
        </Link>
      </section>
    </div>
  );
}
