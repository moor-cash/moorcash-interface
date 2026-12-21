import { ArrowRightLinear } from '../components/icons';

import { Link } from '../components/Link';
import { Mark } from '../components/Mark';
import { Card } from '../components/chain/parts';
import { HowItWorks } from './PreLaunch';

/** What a relayer can and can't do, worded from the Relayers doc. */
export function CanCant() {
  return (
    <Card title="What a relayer can and can’t do" className="rl-cancan">
      <div className="rl-cancan__cols">
        <div className="rl-cancan__col">
          <p className="rl-cancan__head">It can</p>
          <ul>
            <li>
              <Mark tone="ok" chip={24} />
              See your IP address and the transaction it sends.
            </li>
            <li>
              <Mark tone="ok" chip={24} />
              Refuse to send it, or be offline.
            </li>
            <li>
              <Mark tone="ok" chip={24} />
              Log what it sees.
            </li>
          </ul>
        </div>
        <div className="rl-cancan__col">
          <p className="rl-cancan__head">It can’t</p>
          <ul>
            <li>
              <Mark tone="no" chip={24} />
              Spend your funds or change the amount or recipient.
            </li>
            <li>
              <Mark tone="no" chip={24} />
              Charge more than the fee in the proof.
            </li>
            <li>
              <Mark tone="no" chip={24} />
              Read your private balance or your history.
            </li>
          </ul>
        </div>
      </div>
      <p className="vlock__foot rl-cancan__foot">
        Moor runs one relayer on these same terms. It keeps no logs of what it sees.
      </p>
    </Card>
  );
}

/** Under the list: how listing works and what a relayer can see. */
export function Notes({ steps }: { steps: boolean }) {
  return (
    <div className="rl-notes">
      {steps && <HowItWorks />}
      <CanCant />
      <Link className="vlink vlink--sm" href="/docs/relayers">
        Read how relayers work
        <ArrowRightLinear size={16} aria-hidden="true" />
      </Link>
    </div>
  );
}
