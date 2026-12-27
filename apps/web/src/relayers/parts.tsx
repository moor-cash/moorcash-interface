import { ArrowLeftLinear, CopyLinear } from '../components/icons';
import { Link } from '../components/Link';
import { Mark } from '../components/Mark';
import { Swap } from '../components/Presence';
import { Card } from '../components/chain/parts';
import { RELAYERS_PATH } from '../content/pages';
import { copyText } from '../lib/copy';
import { useFlash } from '../lib/hooks';
import { HowItWorks } from './PreLaunch';

export const RUN_GUIDE_PATH = '/docs/run-a-relayer';

export function Back() {
  return (
    <Link className="vback" href={RELAYERS_PATH}>
      <ArrowLeftLinear size={16} aria-hidden="true" />
      All relayers
    </Link>
  );
}

export function CopyUrl({ url }: { url: string }) {
  const [copied, flash] = useFlash('');
  return (
    <button
      type="button"
      className="vaddr__btn"
      aria-label={copied ? 'Copied' : 'Copy URL'}
      onClick={() => {
        void copyText(url).then((ok) => ok && flash('yes', 1400));
      }}
    >
      <Swap k={copied ? 'done' : 'copy'} y={0} scale={0.7}>
        {copied ? <Mark tone="ok" size={16} /> : <CopyLinear size={16} aria-hidden="true" />}
      </Swap>
    </button>
  );
}

/** What a relayer can and can't do, worded from the Relayers doc. */
export function CanCant() {
  return (
    <Card title="What a relayer can and can’t do" className="rl-cancan">
      <div className="rl-cancan__cols">
        <div className="rl-cancan__col">
          <p className="rl-cancan__head">It can</p>
          <ul>
            <li>
              <Mark tone="warn" chip={24} />
              See your IP address and the transaction it sends.
            </li>
            <li>
              <Mark tone="warn" chip={24} />
              Refuse to send it, or be offline.
            </li>
            <li>
              <Mark tone="warn" chip={24} />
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
        Moor’s own relayer runs on these same terms and keeps no logs of what it sees.
      </p>
    </Card>
  );
}

/** Where to read on: how relayers work, and how to run one. */
export function ReadMore() {
  return (
    <p className="rl-more">
      <Link className="vlink vlink--sm" href="/docs/relayers">
        Read how relayers work
      </Link>
      <Link className="vlink vlink--sm" href={RUN_GUIDE_PATH}>
        How to run one
      </Link>
    </p>
  );
}

/** Under the list: how listing works and what a relayer can see, side by side where there is room. */
export function Notes({ steps }: { steps: boolean }) {
  return (
    <div className="rl-notes" data-steps={steps || undefined}>
      {steps && <HowItWorks />}
      <div className="rl-notes__terms">
        <CanCant />
        <ReadMore />
      </div>
    </div>
  );
}
