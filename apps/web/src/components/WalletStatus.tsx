import { AltArrowRightLinear } from './icons';

const TEXT = { connected: 'Connected', ready: 'Detected', install: 'Install' } as const;

/** Where a wallet stands; a row ready to pick also shows a chevron on hover, so the whole row reads as the button. */
export function WalletStatus({
  status,
  waiting = null,
}: {
  status: keyof typeof TEXT;
  waiting?: string | null;
}) {
  return (
    <>
      <span className="cw__status" data-status={waiting ? 'waiting' : status}>
        {waiting && <span className="spin spin--sm" aria-hidden="true" />}
        {waiting ?? TEXT[status]}
      </span>
      {status === 'ready' && !waiting && (
        <AltArrowRightLinear className="cw__go" size={16} aria-hidden="true" />
      )}
    </>
  );
}
