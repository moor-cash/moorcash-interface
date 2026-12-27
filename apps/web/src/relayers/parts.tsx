import { ArrowLeftLinear, CopyLinear } from '../components/icons';
import { Link } from '../components/Link';
import { Mark } from '../components/Mark';
import { Swap } from '../components/Presence';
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

/** Under the list: how listing works, and where to read on. */
export function Notes({ steps }: { steps: boolean }) {
  return (
    <div className="rl-notes">
      {steps && <HowItWorks />}
      <ReadMore />
    </div>
  );
}
