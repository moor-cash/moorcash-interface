import { ArrowRight, CheckCircle, XCircle } from '@phosphor-icons/react';

import { Link } from '../components/Link';
import { Card } from '../components/chain/parts';
import { HowItWorks } from './PreLaunch';

/** What a relayer can and can't do, worded from the Relayers doc. */
export function CanCant() {
  return (
    <Card title="What a relayer can and can't do" className="rl-cancan">
      <div className="rl-cancan__cols">
        <div>
          <p className="rl-cancan__head">It can</p>
          <ul>
            <li>
              <CheckCircle size={16} className="ic--ok" aria-hidden="true" />
              See your IP address and the transaction it sends.
            </li>
            <li>
              <CheckCircle size={16} className="ic--ok" aria-hidden="true" />
              Refuse to send it, or be offline.
            </li>
            <li>
              <CheckCircle size={16} className="ic--ok" aria-hidden="true" />
              Log what it sees.
            </li>
          </ul>
        </div>
        <div>
          <p className="rl-cancan__head">It can&apos;t</p>
          <ul>
            <li>
              <XCircle size={16} className="ic--no" aria-hidden="true" />
              Spend your funds or change the amount or recipient: the proof fixes them.
            </li>
            <li>
              <XCircle size={16} className="ic--no" aria-hidden="true" />
              Charge more than the fee in the proof.
            </li>
            <li>
              <XCircle size={16} className="ic--no" aria-hidden="true" />
              Read your private balance or your history.
            </li>
          </ul>
        </div>
      </div>
    </Card>
  );
}

/** Under the list: who runs relayers and what one can see, so nobody reads the list as Moor's own. */
export function Notes({ steps }: { steps: boolean }) {
  return (
    <div className="rl-notes">
      <Card title="Moor runs no relayer" className="rl-norun">
        <p>
          Each relayer is run by an independent operator who registered a URL and a stake. Moor
          doesn&apos;t run one and takes no share of their fees. When none is available, the app
          sends from your own wallet.
        </p>
      </Card>
      {steps && <HowItWorks />}
      <CanCant />
      <Link className="vlink vlink--sm" href="/docs/relayers">
        Read how relayers work
        <ArrowRight size={14} aria-hidden="true" />
      </Link>
    </div>
  );
}
