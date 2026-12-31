import { useRef, useState, type RefObject } from 'react';

import { tokenAddressText } from '../lib/addressText';
import { copiesListed, type ChainId } from '../lib/market';
import type { CustomToken } from '../lib/tokens';
import { InfoCircleBold } from './icons';
import { Overlay } from './Overlay';

/** An unlisted token someone is about to pick, and the network it is on. */
export type Unchecked = { token: CustomToken; chain: ChainId };

type Props = {
  /** Null while there is nothing to confirm. */
  asked: Unchecked | null;
  onBack: () => void;
  /** `quiet` is true when this token should not ask again on this device. */
  onContinue: (asked: Unchecked, quiet: boolean) => void;
};

/** The stop before a token Moor does not list goes into the form: anyone can deploy one under any name. */
export function TokenCheck({ asked, onBack, onContinue }: Props) {
  // The last token stays while the dialog fades out, so its text does not blank first.
  const [last, setLast] = useState(asked);
  const go = useRef<HTMLButtonElement>(null);
  if (asked && asked !== last) setLast(asked);
  return (
    <Overlay
      open={!!asked}
      onClose={onBack}
      label="Check this token"
      desktop="modal"
      className="tcheck"
      initialFocus={go}
    >
      {last && (
        <Body
          key={last.token.address}
          asked={last}
          goRef={go}
          onBack={onBack}
          onContinue={(quiet) => onContinue(last, quiet)}
        />
      )}
    </Overlay>
  );
}

function Body({
  asked: { token },
  goRef,
  onBack,
  onContinue,
}: {
  asked: Unchecked;
  goRef: RefObject<HTMLButtonElement | null>;
  onBack: () => void;
  onContinue: (quiet: boolean) => void;
}) {
  const [quiet, setQuiet] = useState(false);
  const copy = copiesListed(token);
  const powers = [token.canFreeze && 'freeze it', token.canTakeBack && 'take it back']
    .filter(Boolean)
    .join(' or ');
  return (
    <>
      <span className="tcheck__icon" data-copy={copy || undefined}>
        <InfoCircleBold size={24} aria-hidden="true" />
      </span>
      <h2>{copy ? 'This may be an impersonator' : 'Check the contract first'}</h2>
      <p>
        {copy
          ? `${token.symbol} goes by the name of a token Moor lists, at a different address. Check it before you trade.`
          : `Anyone can launch a token called ${token.symbol}. Check its address before you trade.`}
      </p>
      {powers && <p>{`Its issuer can ${powers}, also while it is in Moor.`}</p>}
      <code className="tcheck__address">{tokenAddressText(token.address)}</code>
      {/* A likely copy asks every time. */}
      {!copy && (
        <label className="tcheck__quiet">
          <input type="checkbox" checked={quiet} onChange={(e) => setQuiet(e.target.checked)} />
          Don’t ask again for this token
        </label>
      )}
      <div className="tcheck__acts">
        <button type="button" className="tcheck__btn" onClick={onBack}>
          Go back
        </button>
        <button
          ref={goRef}
          type="button"
          className="tcheck__btn tcheck__btn--go"
          onClick={() => onContinue(quiet)}
        >
          Continue
        </button>
      </div>
    </>
  );
}
