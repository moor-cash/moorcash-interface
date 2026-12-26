import { copyText } from '../lib/copy';
import { useFlash } from '../lib/hooks';
import { CheckLinear, CopyLinear } from './icons';

/** A copy button that shows a check, and says so to a screen reader, once the text is on the clipboard. */
export function CopyChip({ what, text }: { what: string; text: string }) {
  const [copied, flash] = useFlash<boolean>(false);
  return (
    <>
      <button
        type="button"
        className="chip copy-chip copy-chip--icon"
        aria-label={`Copy ${what}`}
        data-copied={copied || undefined}
        onClick={() => void copyText(text).then((ok) => ok && flash(true))}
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
