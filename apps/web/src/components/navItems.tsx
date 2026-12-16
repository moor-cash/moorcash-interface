import {
  ArchiveUpMinimalisticBold,
  HistoryBold,
  PieChart2Bold,
  PlaneBold,
  RevoteBold,
  SettingsBold,
  StationBold,
  TransferVerticalBold,
  type Icon,
} from './icons';

import type { Hue } from './IconChip';

export type Tab = 'swap' | 'send' | 'withdraw';
export type Page = 'swap' | 'portfolio' | 'vote' | 'relayers';
export type HeaderPanel = 'history' | 'settings';

/** `label` names the tab on the swap card; `title` names the same screen in the menus, matching the logo menu. */
export const TABS: { id: Tab; label: string; title: string }[] = [
  { id: 'swap', label: 'Swap', title: 'Private Swap' },
  { id: 'send', label: 'Send', title: 'Private Send' },
  { id: 'withdraw', label: 'Withdraw', title: 'Withdraw' },
];

type Glyph = { icon: Icon; hue: Hue };

/** One glyph and hue per destination, shared by the logo menu, the Trade menu and the phone menu. */
export const NAV_GLYPHS: Record<Tab | Exclude<Page, 'swap'> | HeaderPanel, Glyph> = {
  swap: { icon: TransferVerticalBold, hue: 'sky' },
  send: { icon: PlaneBold, hue: 'blue' },
  withdraw: { icon: ArchiveUpMinimalisticBold, hue: 'sky' },
  portfolio: { icon: PieChart2Bold, hue: 'lime' },
  vote: { icon: RevoteBold, hue: 'violet' },
  relayers: { icon: StationBold, hue: 'blue' },
  history: { icon: HistoryBold, hue: 'amber' },
  settings: { icon: SettingsBold, hue: 'indigo' },
};

/** The logo menu's link columns; the phone menu shows the same groups. */
export const LINK_GROUPS: { title: string; links: { label: string; href: string }[] }[] = [
  {
    title: 'Protocol',
    links: [
      { label: 'Relayers', href: '/relayers' },
      { label: 'Fees', href: '/docs/fees' },
      { label: 'Governance', href: '/docs/governance' },
      { label: 'Ceremony', href: '/ceremony' },
    ],
  },
  {
    title: 'Learn',
    links: [
      { label: 'Docs', href: '/docs' },
      { label: 'How privacy works', href: '/docs/how-privacy-works' },
      { label: 'Security', href: '/docs/security' },
      { label: 'FAQ', href: '/docs/faq' },
    ],
  },
];
