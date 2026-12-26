import {
  ArrowRightUpBold,
  BankBold,
  DownloadMinimalisticBold,
  HistoryBold,
  LayersMinimalisticBold,
  PieChart2Bold,
  UploadMinimalisticBold,
  TransferHorizontalBold,
  type Icon,
} from './icons';

import type { Hue } from './IconChip';

export type Tab = 'deposit' | 'swap' | 'send' | 'withdraw';
export type Page = 'swap' | 'portfolio' | 'vote' | 'relayers';
export type HeaderPanel = 'history' | 'settings';

/** `label` names the tab on the swap card; `title` names the same screen in the menus, matching the logo menu. */
export const TABS: { id: Tab; label: string; title: string }[] = [
  { id: 'deposit', label: 'Deposit', title: 'Deposit' },
  { id: 'swap', label: 'Swap', title: 'Private Swap' },
  { id: 'send', label: 'Send', title: 'Private Send' },
  { id: 'withdraw', label: 'Withdraw', title: 'Withdraw' },
];

type Glyph = { icon: Icon; hue: Hue };

/** One glyph and hue per destination, shared by the logo menu, the Trade menu and the phone menu. */
export const NAV_GLYPHS: Record<Tab | Exclude<Page, 'swap'> | 'history', Glyph> = {
  deposit: { icon: DownloadMinimalisticBold, hue: 'lime' },
  swap: { icon: TransferHorizontalBold, hue: 'sky' },
  send: { icon: ArrowRightUpBold, hue: 'blue' },
  withdraw: { icon: UploadMinimalisticBold, hue: 'sky' },
  portfolio: { icon: PieChart2Bold, hue: 'lime' },
  vote: { icon: BankBold, hue: 'robin' },
  relayers: { icon: LayersMinimalisticBold, hue: 'blue' },
  history: { icon: HistoryBold, hue: 'amber' },
};

/** The withdrawal tips, a section of the guide. */
export const TIPS_HREF = '/docs/how-to-use-moor#before-you-withdraw';

export const SDK_HREF = '/docs/sdk';

/** The logo menu's link columns; the phone menu shows the same groups. */
export const LINK_GROUPS: { title: string; links: { label: string; href: string }[] }[] = [
  {
    title: 'Protocol',
    links: [
      { label: 'Relayer Agent', href: '/relayers' },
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
