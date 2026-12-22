import { DangerCircleBold } from './icons';
import { InfoTip } from './InfoTip';

/** A red (!) by the name of a token that goes by a listed token's name at another address; the tip says why. */
export function ImpersonatorMark({ symbol }: { symbol: string }) {
  return (
    <InfoTip
      label="Possible impersonator"
      className="fakemark"
      face={<DangerCircleBold size={20} aria-hidden="true" />}
    >
      <strong className="fakemark__title">Possible impersonator</strong>
      {symbol} goes by the name of a token Moor lists, at a different address. It may not be the
      token you are looking for.
    </InfoTip>
  );
}
