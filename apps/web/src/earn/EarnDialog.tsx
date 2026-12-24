import { useCallback, useRef, useState, type RefObject } from 'react';
import { AnimatePresence, m } from 'motion/react';

import { AutoHeight } from '../components/AutoHeight';
import { Overlay } from '../components/Overlay';
import { useVaultFacts } from '../lib/earn';
import type { EarnVault } from '../lib/earnVaults';
import { SLIDE_VIEW } from '../lib/motion';
import { EarnForm } from './EarnForm';
import { EarnOverview } from './EarnOverview';
import { HowItWorks } from './HowItWorks';

const READ_KEY = 'moor:earn-read';
const hasRead = () => {
  try {
    return localStorage.getItem(READ_KEY) === '1';
  } catch {
    return false;
  }
};
const markRead = () => {
  try {
    localStorage.setItem(READ_KEY, '1');
  } catch {
    // Storage is off: it shows again before the next deposit.
  }
};

/** Views in the order people meet them, so each slides in from the side it lies on. */
const ORDER = ['overview', 'how', 'deposit', 'withdraw'] as const;
type View = (typeof ORDER)[number];

/** Everything Earn does, in one dialog over Portfolio: the vault, the first-time notes, and the way in and out. */
export default function EarnDialog({
  vault,
  open,
  onClose,
}: {
  vault: EarnVault;
  open: boolean;
  onClose: () => void;
}) {
  // A stray press beside the dialog must not hide a transaction on its way; the Close button still does.
  const busy = useRef(false);
  return (
    <Overlay
      open={open}
      onClose={() => {
        if (!busy.current) onClose();
      }}
      label={`Earn with ${vault.asset}`}
      desktop="modal"
      className="earnd"
    >
      <Views vault={vault} busy={busy} onClose={onClose} />
    </Overlay>
  );
}

function Views({
  vault,
  busy,
  onClose,
}: {
  vault: EarnVault;
  busy: RefObject<boolean>;
  onClose: () => void;
}) {
  const facts = useVaultFacts(vault);
  const [{ view, dir }, setView] = useState<{ view: View; dir: number }>({
    view: 'overview',
    dir: 1,
  });
  const go = useCallback(
    (next: View) =>
      setView((now) => ({
        view: next,
        dir: ORDER.indexOf(next) >= ORDER.indexOf(now.view) ? 1 : -1,
      })),
    [],
  );
  const home = useCallback(() => go('overview'), [go]);

  return (
    <AutoHeight className="earnd__frame">
      <AnimatePresence mode="popLayout" initial={false} custom={dir}>
        <m.div
          key={view}
          custom={dir}
          variants={SLIDE_VIEW}
          initial="initial"
          animate="animate"
          exit="exit"
        >
          {view === 'overview' ? (
            <EarnOverview
              vault={vault}
              facts={facts}
              onDeposit={() => go(hasRead() ? 'deposit' : 'how')}
              onWithdraw={() => go('withdraw')}
              onClose={onClose}
            />
          ) : view === 'how' ? (
            <HowItWorks
              onBack={home}
              onContinue={() => {
                markRead();
                go('deposit');
              }}
              onClose={onClose}
            />
          ) : (
            <EarnForm
              vault={vault}
              facts={facts}
              mode={view}
              busyRef={busy}
              onBack={home}
              onClose={onClose}
            />
          )}
        </m.div>
      </AnimatePresence>
    </AutoHeight>
  );
}
