import { copyText } from '../lib/copy';
import { useFlash } from '../lib/hooks';
import { CheckLinear, CopyLinear } from './icons';

/** A copy button that shows a check, and says so to a screen reader, once the text is on the clipboard. */
export function CopyChip({
  what,
  text,
  before,
}: {
  what: string;
  text: string;
  /** What has to happen first; nothing is copied when it ends in false. */
  before?: () => Promise<boolean>;
}) {
  const [copied, flash] = useFlash<boolean>(false);
  const copy = async () => {
    if (before && !(await before())) return;
    if (await copyText(text)) flash(true);
  };
  return (
    <>
      <button
        type="button"
        className="chip copy-chip copy-chip--icon"
        aria-label={`Copy ${what}`}
        data-copied={copied || undefined}
        onClick={() => void copy()}
      >
        <span className="copy-chip__icon" aria-hidden="true">
          <CopyLinear size={16} />
          <CheckLinear size={16} />
        </span>
      </button>
      <span className="sr-only" aria-live="polite">
        {copied ? `${what} copied` : ''}
      </span>
    </>
  );
}
