import type { ReactNode } from 'react';
import { ArrowLineUp, ArrowsDownUp, PaperPlaneTilt } from '@phosphor-icons/react';

export type Tab = 'swap' | 'send' | 'withdraw';
export type Page = 'swap' | 'portfolio' | 'vote' | 'relayers';
export type HeaderPanel = 'history' | 'settings';

export const TABS: { id: Tab; label: string }[] = [
  { id: 'swap', label: 'Swap' },
  { id: 'send', label: 'Send' },
  { id: 'withdraw', label: 'Withdraw' },
];

export const TAB_ICONS: Record<Tab, ReactNode> = {
  swap: <ArrowsDownUp size={20} aria-hidden="true" />,
  send: <PaperPlaneTilt size={20} aria-hidden="true" />,
  withdraw: <ArrowLineUp size={20} aria-hidden="true" />,
};

/** The logo menu's link columns; the phone menu shows the same groups. */
export const LINK_GROUPS: { title: string; links: { label: string; href: string }[] }[] = [
  {
    title: 'Protocol',
    links: [
      { label: 'Security', href: '/docs/security' },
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
      { label: 'FAQ', href: '/docs/faq' },
    ],
  },
];
