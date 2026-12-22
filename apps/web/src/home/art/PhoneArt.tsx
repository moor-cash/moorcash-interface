import { useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';

import {
  HistoryBold,
  ShieldCheckBold,
  TransferHorizontalBold,
  WalletBold,
} from '../../components/icons';
import { Iphone } from '../../components/ui/iphone';
import { EASE, useTicker } from '../motion';
import {
  ActivityScreen,
  SecurityScreen,
  SendSheet,
  SwapScreen,
  WalletScreen,
} from './PhoneScreens';

const TABS = [
  { id: 'wallet', label: 'Wallet', Icon: WalletBold },
  { id: 'swap', label: 'Swap', Icon: TransferHorizontalBold },
  { id: 'activity', label: 'Activity', Icon: HistoryBold },
  { id: 'security', label: 'Security', Icon: ShieldCheckBold },
] as const;
type Tab = (typeof TABS)[number]['id'];

function StatusBar() {
  return (
    <div className="ph-status">
      <span>9:41</span>
      <span>
        <svg viewBox="0 0 17 11" width={15} height={10} aria-hidden="true" fill="currentColor">
          <rect x="0" y="7" width="3" height="4" rx="0.8" />
          <rect x="4.5" y="5" width="3" height="6" rx="0.8" />
          <rect x="9" y="2.5" width="3" height="8.5" rx="0.8" />
          <rect x="13.5" y="0" width="3" height="11" rx="0.8" />
        </svg>
        <svg viewBox="0 0 26 12" width={22} height={11} aria-hidden="true" fill="none">
          <rect
            x="0.5"
            y="0.5"
            width="22"
            height="11"
            rx="3.5"
            stroke="currentColor"
            opacity="0.4"
          />
          <rect x="2" y="2" width="16" height="8" rx="2" fill="currentColor" />
          <path d="M24 4v4c.8-.3 1.3-1.1 1.3-2S24.8 4.3 24 4Z" fill="currentColor" opacity="0.5" />
        </svg>
      </span>
    </div>
  );
}

/** What the phone shows on each beat while nobody has touched it: a payment, then the other tabs. */
const TOUR: { tab: Tab; send?: number }[] = [
  { tab: 'wallet' },
  { tab: 'wallet' },
  { tab: 'wallet', send: 0 },
  { tab: 'wallet', send: 1 },
  { tab: 'wallet', send: 2 },
  { tab: 'swap' },
  { tab: 'swap' },
  { tab: 'activity' },
  { tab: 'activity' },
  { tab: 'security' },
  { tab: 'security' },
];

/** The wallet running in a phone. It tours its own tabs until one is pressed. */
export function PhoneArt() {
  const ref = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState(false);
  const [picked, setPicked] = useState<Tab | null>(null);
  const beat = TOUR[useTicker(ref, 1500) % TOUR.length]!;
  const tab = picked ?? beat.tab;
  const send = picked ? undefined : beat.send;
  return (
    <div ref={ref} className="art-phone" data-hidden={hidden || undefined}>
      <Iphone className="art-phone__body">
        <div className="ph">
          <StatusBar />
          <AnimatePresence initial={false} mode="popLayout">
            <m.div
              key={tab}
              className="ph-screen"
              initial={{ opacity: 0, x: 18 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -18 }}
              transition={{ duration: 0.4, ease: EASE }}
            >
              {tab === 'wallet' && (
                <WalletScreen
                  hidden={hidden}
                  sending={send === 0}
                  onHide={() => setHidden((h) => !h)}
                />
              )}
              {tab === 'swap' && <SwapScreen />}
              {tab === 'activity' && <ActivityScreen />}
              {tab === 'security' && <SecurityScreen />}
            </m.div>
          </AnimatePresence>
          <AnimatePresence>{send !== undefined && <SendSheet step={send} />}</AnimatePresence>
          <div className="ph-tabs" role="group" aria-label="Screens of the wallet">
            {TABS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={tab === id}
                onClick={() => setPicked(id)}
              >
                <Icon size={22} />
                {label}
              </button>
            ))}
          </div>
        </div>
      </Iphone>
    </div>
  );
}
