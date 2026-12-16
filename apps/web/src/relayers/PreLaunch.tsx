import {
  ArrowLeft,
  ArrowRight,
  Broadcast,
  Fire,
  Hourglass,
  Info,
  Shuffle,
} from '@phosphor-icons/react';
import type { Address } from 'viem';

import { Link } from '../components/Link';
import { RELAYERS_PATH } from '../content/pages';
import { shortHex } from '../lib/address';
import { Card } from '../components/chain/parts';
import { EXAMPLE_PATH } from './example';

/** Before the registry exists: one quiet line above the real layout, so nothing below reads as live. */
export function StatusLine() {
  return (
    <p className="rl-status" role="status">
      <Info size={16} aria-hidden="true" />
      <span>
        The relayer registry isn&apos;t deployed yet. Registration opens once it is, and until then
        the app sends private transactions from your own wallet.
      </span>
    </p>
  );
}

const STEPS = [
  {
    icon: <Broadcast size={20} aria-hidden="true" />,
    title: 'Register a URL and a stake.',
    body: "Your relayer lists the address clients send proofs to, and stakes the registry's token. It's listed once its stake reaches the minimum, which is set when the registry is deployed.",
  },
  {
    icon: <Shuffle size={20} aria-hidden="true" />,
    title: 'The app picks one at random.',
    body: 'Among relayers whose fee is within 20% of the cheapest, the chance of being picked follows stake.',
  },
  {
    icon: <Fire size={20} aria-hidden="true" />,
    title: 'Each relay burns part of the stake.',
    body: 'Relayers send through the relay router, which burns stake worth a fixed share of each relayer fee.',
  },
  {
    icon: <Hourglass size={20} aria-hidden="true" />,
    title: 'Unstaking waits.',
    body: 'Stake you take out waits a fixed delay before you can withdraw it. Stake is never slashed.',
  },
];

/** How listing works, with no figure the chain hasn't set. */
export function HowItWorks() {
  return (
    <Card title="How it will work" className="rl-how">
      <ol className="vsteps">
        {STEPS.map((s) => (
          <li key={s.title} className="vsteps__row">
            <span className="vsteps__icon">{s.icon}</span>
            <p>
              <strong>{s.title}</strong> {s.body}
            </p>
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
        <ArrowLeft size={16} aria-hidden="true" />
        All relayers
      </Link>
      <StatusLine />
      <section className="vcard vmissing" aria-labelledby="rl-notlive-title">
        <h1 id="rl-notlive-title" className="vhead__title">
          Relayer <code>{shortHex(address)}</code>
        </h1>
        <p>This relayer can&apos;t be looked up until the registry is live.</p>
        <Link className="vlink vlink--sm" href={EXAMPLE_PATH}>
          See an example relayer page
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </section>
    </div>
  );
}
