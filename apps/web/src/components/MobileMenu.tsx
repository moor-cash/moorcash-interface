import { useState } from 'react';
import { AltArrowDownLinear } from './icons';

import { PORTFOLIO_PATH } from '../content/pages';
import { ActionTile } from './ActionTile';
import { LINK_GROUPS, NAV_GLYPHS, TABS, type Page, type Tab } from './navItems';
import { Link } from './Link';
import { Overlay } from './Overlay';
import { ThemeRow } from './PrefsMenu';
import { Reveal } from './Presence';
import { Socials } from './Socials';

/** What the menu can do besides following links. */
export type MenuActions = {
  tab: Tab;
  openTab: (t: Tab) => void;
};

/** Names the tab bar already shows. */
const IN_TAB_BAR = ['Governance', 'Relayer Agent'];

/**
 * The sheet behind "More" in the tab bar: the trade actions, Portfolio, the Protocol and Learn links, the legal pages and the
 * socials. History and Settings are in the header, beside the wallet.
 */
export function MobileMenu({
  open,
  onClose,
  page,
  tab,
  openTab,
}: MenuActions & { open: boolean; onClose: () => void; page: Page | null }) {
  const [expanded, setExpanded] = useState<string | null>(null);

  return (
    <Overlay
      open={open}
      onClose={onClose}
      label="Menu"
      desktop="panel"
      alwaysSheet
      className="mmenu"
    >
      <nav className="mmenu__body" aria-label="Menu">
        <p className="mmenu__label">App</p>
        <ul className="mmenu__rows">
          {TABS.map((t) => (
            <li key={t.id}>
              <ActionTile
                label={t.title}
                icon={NAV_GLYPHS[t.id].icon}
                className={`ic--${NAV_GLYPHS[t.id].hue}`}
                aria-current={page === 'swap' && tab === t.id ? 'page' : undefined}
                onClick={() => {
                  onClose();
                  openTab(t.id);
                }}
              />
            </li>
          ))}
          <li>
            <ActionTile
              label="Portfolio"
              icon={NAV_GLYPHS.portfolio.icon}
              className={`ic--${NAV_GLYPHS.portfolio.hue}`}
              href={PORTFOLIO_PATH}
              aria-current={page === 'portfolio' ? 'page' : undefined}
              onClick={onClose}
            />
          </li>
        </ul>
        {LINK_GROUPS.map((group) => {
          const isOpen = expanded === group.title;
          const id = `mmenu-${group.title.toLowerCase()}`;
          return (
            <section key={group.title} className="mmenu__group">
              <button
                type="button"
                className="mmenu__toggle"
                aria-expanded={isOpen}
                aria-controls={id}
                onClick={() => setExpanded(isOpen ? null : group.title)}
              >
                {group.title}
                <AltArrowDownLinear size={16} aria-hidden="true" />
              </button>
              {/* Opens on the shared height spring, so the groups below slide down rather than jump. */}
              <Reveal show={isOpen}>
                <ul id={id} className="mmenu__links">
                  {group.links
                    .filter((l) => !IN_TAB_BAR.includes(l.label))
                    .map((l) => (
                      <li key={l.href}>
                        <Link href={l.href} onClick={onClose}>
                          {l.label}
                        </Link>
                      </li>
                    ))}
                </ul>
              </Reveal>
            </section>
          );
        })}
        <ThemeRow id="mmenu-theme" />
        <div className="mmenu__foot">
          <div className="mmenu__legal">
            <Link href="/terms-of-use" onClick={onClose}>
              Terms of Use
            </Link>
            <Link href="/privacy-policy" onClick={onClose}>
              Privacy Policy
            </Link>
          </div>
          <Socials size={20} className="socials socials--sheet" />
        </div>
      </nav>
    </Overlay>
  );
}
