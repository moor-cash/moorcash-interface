import type { ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';

import {
  ArrowDownLinear,
  CheckCircleBold,
  DownloadMinimalisticBold,
  GlobalBold,
  SendPlaneBold,
  ShieldCheckBold,
  TransferHorizontalBold,
  UploadMinimalisticBold,
  UsersGroupRoundedBold,
} from '../../components/icons';
import type { Icon } from '../../components/sizedIcon';
import { EASE } from '../motion';
import { Logo, type LogoName } from './frame';

/* The figures here are examples, and they agree with each other from screen to screen. */

/** A figure that can be covered: the real text keeps its width, so nothing moves when it is hidden. */
function Secret({ children }: { children: ReactNode }) {
  return (
    <span className="art-secret">
      <span className="art-secret__text">{children}</span>
      <span className="art-secret__dots" aria-hidden="true">
        ••••••
      </span>
    </span>
  );
}

function Row({
  mark,
  title,
  note,
  value,
  aside,
}: {
  mark: ReactNode;
  title: string;
  note: ReactNode;
  value: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <li className="ph-row">
      {mark}
      <span>
        <b>{title}</b>
        <small>{note}</small>
      </span>
      <span>
        <b>{value}</b>
        {aside && <small>{aside}</small>}
      </span>
    </li>
  );
}

function Badge({ Icon, color }: { Icon: Icon; color: string }) {
  return (
    <span className="ph-badge" style={{ color }}>
      <Icon size={20} />
    </span>
  );
}

/* ---- Wallet ---- */

const ASSETS: { token: LogoName; name: string; amount: string; value: string; day: string }[] = [
  { token: 'eth', name: 'Ethereum', amount: '8.40 ETH', value: '$28,392.00', day: '+2.41%' },
  { token: 'usdc', name: 'USD Coin', amount: '19,500.00 USDC', value: '$19,500.00', day: '0.00%' },
  { token: 'dai', name: 'Dai', amount: '398.00 DAI', value: '$398.00', day: '0.00%' },
];
const ACTIONS: { label: string; Icon: Icon }[] = [
  { label: 'Send', Icon: SendPlaneBold },
  { label: 'Swap', Icon: TransferHorizontalBold },
  { label: 'Deposit', Icon: DownloadMinimalisticBold },
  { label: 'Withdraw', Icon: UploadMinimalisticBold },
];
const RANGES = ['1D', '1W', '1M', '1Y'];
const CURVE = 'M0,62 C22,58 30,44 52,47 S86,60 108,46 S140,22 162,30 S196,42 214,26 S246,8 268,12';

export function WalletScreen({
  hidden,
  sending,
  onHide,
}: {
  hidden: boolean;
  sending: boolean;
  onHide: () => void;
}) {
  return (
    <>
      <header className="ph-head">
        <span className="ph-chain">
          <GlobalBold size={16} />
          All networks
        </span>
        <button type="button" aria-pressed={hidden} onClick={onHide}>
          {hidden ? 'Show' : 'Hide'}
          <span className="tw:sr-only"> balances</span>
        </button>
      </header>
      <div className="ph-balance">
        <p>Private balance</p>
        <strong>
          <Secret>$48,290.00</Secret>
        </strong>
        <small>+7.13% this month</small>
      </div>
      <svg viewBox="0 0 268 76" className="ph-chart" aria-hidden="true">
        <defs>
          <linearGradient id="ph-fade" x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="#fff" stopOpacity=".34" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <mask id="ph-mask">
            <rect width="268" height="76" fill="url(#ph-fade)" />
          </mask>
        </defs>
        <path d={`${CURVE} V76 H0 Z`} fill="var(--ph-accent)" mask="url(#ph-mask)" />
        <path d={CURVE} fill="none" stroke="var(--ph-accent)" strokeWidth="2.25" />
      </svg>
      <p className="ph-ranges">
        {RANGES.map((r) => (
          <span key={r} data-on={r === '1M' || undefined}>
            {r}
          </span>
        ))}
      </p>
      <ul className="ph-actions">
        {ACTIONS.map(({ label, Icon }) => (
          <li key={label} data-hit={(sending && label === 'Send') || undefined}>
            <span>
              <Icon size={20} />
            </span>
            {label}
          </li>
        ))}
      </ul>
      <ul>
        {ASSETS.map((a) => (
          <Row
            key={a.token}
            mark={<Logo name={a.token} size={34} />}
            title={a.name}
            note={<Secret>{a.amount}</Secret>}
            value={<Secret>{a.value}</Secret>}
            aside={<span data-up={a.day.startsWith('+') || undefined}>{a.day}</span>}
          />
        ))}
      </ul>
    </>
  );
}

const SEND_STEPS = ['Send privately', 'Proving on your phone', 'Sent'] as const;

/** The payment sheet over the wallet: review, prove, sent. */
export function SendSheet({ step }: { step: number }) {
  return (
    <m.div
      className="ph-sheet"
      initial={{ y: '105%' }}
      animate={{ y: 0 }}
      exit={{ y: '105%' }}
      transition={{ duration: 0.6, ease: EASE }}
    >
      <p>Send to moor1qv7x…8k2d</p>
      <strong>
        <Logo name="usdc" size={28} />
        1,200.00
      </strong>
      <dl>
        <div>
          <dt>Sender shown onchain</dt>
          <dd>A relayer</dd>
        </div>
        <div>
          <dt>Amount shown onchain</dt>
          <dd>None</dd>
        </div>
      </dl>
      <span className="ph-pay" data-step={step}>
        <AnimatePresence initial={false}>
          <m.span
            key={step}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.3, ease: EASE }}
          >
            {step === 2 && <CheckCircleBold size={18} />}
            {SEND_STEPS[step]}
          </m.span>
        </AnimatePresence>
      </span>
    </m.div>
  );
}

/* ---- Swap ---- */

const QUOTE = [
  ['Rate', '1 ETH = 3,380.00 USDC'],
  ['Paid from', 'Private balance'],
  ['Your address', 'Not shown onchain'],
];

export function SwapScreen() {
  return (
    <>
      <h4>Swap</h4>
      <div className="ph-swap">
        <div>
          <small>You pay</small>
          <strong>2.50</strong>
          <span>
            <Logo name="eth" size={22} />
            ETH
          </span>
        </div>
        <i>
          <ArrowDownLinear size={18} />
        </i>
        <div>
          <small>You receive</small>
          <strong>8,450.00</strong>
          <span>
            <Logo name="usdc" size={22} />
            USDC
          </span>
        </div>
      </div>
      <dl>
        {QUOTE.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <span className="ph-pay">
        <span>Swap privately</span>
      </span>
    </>
  );
}

/* ---- Activity ---- */

const DAYS: { day: string; rows: [Icon, string, string, string, string][] }[] = [
  {
    day: 'Today',
    rows: [
      [SendPlaneBold, '#00c805', 'Sent', 'to moor1…k2d', '−1,200.00 USDC'],
      [TransferHorizontalBold, '#ff7d9b', 'Swapped', 'ETH to USDC', '+8,450.00 USDC'],
    ],
  },
  {
    day: 'Yesterday',
    rows: [
      [ArrowDownLinear, '#2fd3a6', 'Received', 'Private Send', '+640.00 USDT'],
      [DownloadMinimalisticBold, '#5ea8ff', 'Deposited', 'from 0x91Ac…44d0', '+2.50 ETH'],
      [UploadMinimalisticBold, '#ffa45c', 'Withdrew', 'to 0x4B0c…9e21', '−398.00 DAI'],
      [UsersGroupRoundedBold, '#ffd166', 'Voted', 'on a Moor proposal', 'For'],
    ],
  },
];

export function ActivityScreen() {
  return (
    <>
      <h4>Activity</h4>
      {DAYS.map(({ day, rows }) => (
        <div key={day}>
          <h5>{day}</h5>
          <ul>
            {rows.map(([Icon, color, title, note, value]) => (
              <Row
                key={title}
                mark={<Badge Icon={Icon} color={color} />}
                title={title}
                note={note}
                value={<Secret>{value}</Secret>}
              />
            ))}
          </ul>
        </div>
      ))}
      <p className="ph-foot">Only this phone can read this list.</p>
    </>
  );
}

/* ---- Security ---- */

const LOCKS: [string, string, boolean][] = [
  ['Face unlock', 'Before every payment', true],
  ['Hide balances', 'When the app opens', true],
  ['Random relayer', 'A new one each time', true],
  ['Block screenshots', 'Everywhere in the app', false],
];

export function SecurityScreen() {
  return (
    <>
      <h4>Security</h4>
      <div className="ph-keys">
        <ShieldCheckBold size={34} />
        <b>Your keys are on this phone</b>
        <small>Recovery phrase backed up</small>
      </div>
      <ul>
        {LOCKS.map(([title, note, on]) => (
          <li key={title} className="ph-row">
            <span>
              <b>{title}</b>
              <small>{note}</small>
            </span>
            <span className="ph-switch" data-on={on || undefined} />
          </li>
        ))}
      </ul>
    </>
  );
}
