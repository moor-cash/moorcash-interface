import { useEffect, useRef, useState } from 'react';
import { CloseLinear } from '../components/icons';

import { AutoHeight } from '../components/AutoHeight';
import { DEMO_STAGES, useTx } from '../components/chain/useTx';
import { Overlay } from '../components/Overlay';
import { REGISTRY_FAILED } from '../lib/relayersTx';
import { useDialogKeysWhenFocusLost, useUrlCheck } from './hooks';
import { DemoNote } from './DemoNote';
import { ExampleChip } from './StatusChip';
import { UrlField } from './UrlField';
import type { FeeProbe, RelayerActions } from './useRelayers';
import { ErrorLine, TxButton, TxSteps } from '../components/chain/parts';

// Long enough for the button's check to draw in and be seen.
const CLOSE_AFTER_MS = 1500;

/** Change the URL clients send proofs to; the same checks as registering. */
export function UrlDialog({
  open,
  onClose,
  current,
  others,
  me,
  allowLocalHttp,
  probe,
  actions,
  demo = false,
}: {
  open: boolean;
  onClose: () => void;
  current: string;
  others: readonly { address: string; host: string | null }[];
  me: string;
  allowLocalHttp: boolean;
  probe: FeeProbe;
  actions: RelayerActions;
  /** On the example page: no auto-close, so the "nothing was sent" line can be read. */
  demo?: boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState(current);
  const check = useUrlCheck({ url, current, others, me, allowLocalHttp, probe });
  const save = useTx(REGISTRY_FAILED);
  const body = useRef<HTMLDivElement>(null);
  useDialogKeysWhenFocusLost(body, open, onClose);

  useEffect(() => {
    if (demo || save.phase !== 'done') return;
    const t = setTimeout(onClose, CLOSE_AFTER_MS);
    return () => clearTimeout(t);
  }, [demo, save.phase, onClose]);

  return (
    <Overlay
      open={open}
      onClose={onClose}
      label="Change URL"
      desktop="modal"
      className="vdlg"
      initialFocus={field}
    >
      <AutoHeight>
        <div className="vdlg__body" ref={body}>
          <header className="vdlg__head">
            <h2 className="rl-dlg__title">
              Change URL
              {demo && <ExampleChip />}
            </h2>
            <button type="button" className="vdlg__close" aria-label="Close" onClick={onClose}>
              <CloseLinear size={20} aria-hidden="true" />
            </button>
          </header>
          <UrlField
            value={url}
            onChange={setUrl}
            check={check}
            inputRef={field}
            disabled={save.busy || save.phase === 'done'}
          />
          <TxButton
            wide
            phase={save.phase}
            idle="Save URL"
            done={demo ? 'Nothing sent' : 'Saved'}
            disabled={!check.ready}
            onClick={() =>
              void save.run((s) => actions.setUrl(url, s), demo ? DEMO_STAGES : undefined)
            }
          />
          <ErrorLine text={save.error} />
          <TxSteps txs={[save]} />
          {demo && <DemoNote show={save.phase === 'done'} />}
          <p className="vdlg__note">
            Clients pick up the new URL the next time they read the registry.
          </p>
        </div>
      </AutoHeight>
    </Overlay>
  );
}
