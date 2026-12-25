import { useState } from 'react';
import { AltArrowDownLinear } from './icons';

import { ActionTile } from './ActionTile';
import { LINK_GROUPS, NAV_GLYPHS, TABS, type HeaderPanel, type Page, type Tab } from './navItems';
import { Link } from './Link';
import { NewMoneyDot } from './NewMoneyDot';
import { Overlay } from './Overlay';
import { ThemeRow } from './PrefsMenu';
import { Reveal } from './Presence';
import { Socials } from './Socials';

type Row = {
  label: string;
  glyph: keyof typeof NAV_GLYPHS;
  current?: boolean;
  run: () => void;
};

/** What the menu can do besides following links. */
export type MenuActions = {
  connected: boolean;
  tab: Tab;
  openTab: (t: Tab) => void;
  onPanel: (p: HeaderPanel) => void;
};

/** Names the tab bar already shows. */
const IN_TAB_BAR = ['Governance', 'Relayer Agent'];

/**
 * The sheet behind "More" in the tab bar: the trade actions, the Protocol and Learn links, the legal pages and the
 * socials. History and Settings appear once a wallet connects.
 */
export function MobileMenu({
  open,
  onClose,
  connected,
  page,
  tab,
  openTab,
  onPanel,
}: MenuActions & { open: boolean; onClose: () => void; page: Page | null }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const rows: Row[] = [
    ...TABS.map((t) => ({
      label: t.title,
      glyph: t.id,
      current: page === 'swap' && tab === t.id,
      run: () => openTab(t.id),
    })),
    ...(connected
      ? [
          {
            label: 'History',
            glyph: 'history' as const,
            run: () => onPanel('history'),
          },
          {
            label: 'Settings',
            glyph: 'settings' as const,
            run: () => onPanel('settings'),
          },
        ]
      : []),
  ];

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
          {rows.map((r) => (
            <li key={r.label}>
              <ActionTile
                label={
                  <>
                    {r.label}
                    {r.glyph === 'history' && <NewMoneyDot />}
                  </>
                }
                icon={NAV_GLYPHS[r.glyph].icon}
                className={`ic--${NAV_GLYPHS[r.glyph].hue}`}
                aria-current={r.current ? 'page' : undefined}
                onClick={() => {
                  onClose();
                  r.run();
                }}
              />
            </li>
          ))}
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
