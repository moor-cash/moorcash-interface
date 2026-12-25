import { useState } from 'react';

import { APP_PATH, PORTFOLIO_PATH, RELAYERS_PATH, VOTE_PATH } from '../content/pages';
import { prefersReducedMotion } from '../lib/motion';
import {
  BankBold,
  LayersMinimalisticBold,
  MenuDotsBold,
  PieChart2Bold,
  TransferHorizontalBold,
  type Icon,
} from './icons';
import { Link } from './Link';
import { MobileMenu, type MenuActions } from './MobileMenu';
import type { Page } from './navItems';
import { NewMoneyDot } from './NewMoneyDot';

const SCREENS: { page: Page; label: string; href: string; Icon: Icon }[] = [
  { page: 'swap', label: 'Trade', href: APP_PATH, Icon: TransferHorizontalBold },
  { page: 'portfolio', label: 'Portfolio', href: PORTFOLIO_PATH, Icon: PieChart2Bold },
  { page: 'vote', label: 'Governance', href: VOTE_PATH, Icon: BankBold },
  { page: 'relayers', label: 'Relayer Agent', href: RELAYERS_PATH, Icon: LayersMinimalisticBold },
];

/** The bar under a thumb on phones and small tablets: the four screens, and everything else in a sheet. */
export function TabBar({ page, ...menu }: { page: Page | null } & MenuActions) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <nav className="tabbar" aria-label="Screens">
        {SCREENS.map(({ page: id, label, href, Icon }) => (
          <Link
            key={id}
            href={href}
            aria-current={page === id ? 'page' : undefined}
            onClick={() => {
              // Pressing the screen you are on takes you back to its top, as tab bars do.
              if (page === id && window.location.pathname === href)
                window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
            }}
          >
            <Icon size={24} aria-hidden="true" />
            {label}
          </Link>
        ))}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          <MenuDotsBold size={24} aria-hidden="true" />
          More
          <NewMoneyDot />
        </button>
      </nav>
      <MobileMenu open={open} onClose={() => setOpen(false)} page={page} {...menu} />
    </>
  );
}
