import { useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { AltArrowDownLinear, HamburgerMenuLinear } from './icons';

import { EASE_OUT, FADE, useReducedMotion } from '../lib/motion';
import { IconChip } from './IconChip';
import { LINK_GROUPS, NAV_GLYPHS, TABS, type HeaderPanel, type Page, type Tab } from './navItems';
import { Link } from './Link';
import { Overlay } from './Overlay';
import { Socials } from './Socials';

type Row = {
  label: string;
  glyph: keyof typeof NAV_GLYPHS;
  current?: boolean;
  run: () => void;
};

// A link group opens in one short tween; a spring's tail kept the rows below creeping for a few more frames.
const GROUP_TWEEN = { duration: 0.18, ease: EASE_OUT };

/**
 * The phone and small-tablet menu: a button beside the logo that opens a bottom sheet with the app screens, the
 * Protocol and Learn links, the legal pages and the socials. History and Settings appear once a wallet connects.
 */
export function MobileMenu({
  connected,
  page,
  tab,
  openTab,
  showPage,
  onPanel,
}: {
  connected: boolean;
  page: Page | null;
  tab: Tab;
  openTab: (t: Tab) => void;
  showPage: (p: Page) => void;
  onPanel: (p: HeaderPanel) => void;
}) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  // MotionConfig only strips transforms under reduced motion, so the height tween has to be switched off here.
  const reduced = useReducedMotion();
  const rows: Row[] = [
    ...TABS.map((t) => ({
      label: t.title,
      glyph: t.id,
      current: page === 'swap' && tab === t.id,
      run: () => openTab(t.id),
    })),
    {
      label: 'Portfolio',
      glyph: 'portfolio',
      current: page === 'portfolio',
      run: () => showPage('portfolio'),
    },
    {
      label: 'Governance',
      glyph: 'vote',
      current: page === 'vote',
      run: () => showPage('vote'),
    },
    {
      label: 'Relayers',
      glyph: 'relayers',
      current: page === 'relayers',
      run: () => showPage('relayers'),
    },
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
  const close = () => setOpen(false);

  return (
    <>
      <button
        type="button"
        className="top__menu"
        aria-label="Menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <HamburgerMenuLinear size={24} aria-hidden="true" />
      </button>
      <Overlay
        open={open}
        onClose={close}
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
                <button
                  type="button"
                  className="mmenu__row"
                  aria-current={r.current ? 'page' : undefined}
                  onClick={() => {
                    close();
                    r.run();
                  }}
                >
                  {/* A plain mark: the menu closes on every pick, so a shared-layout slide would only cost a measure. */}
                  {r.current && <span className="mmenu__mark" aria-hidden="true" />}
                  <IconChip {...NAV_GLYPHS[r.glyph]} size={32} />
                  {r.label}
                </button>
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
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <m.ul
                      id={id}
                      className="mmenu__links"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={
                        reduced ? { height: { duration: 0 }, opacity: FADE } : GROUP_TWEEN
                      }
                    >
                      {group.links.map((l) => (
                        <li key={l.href}>
                          <Link href={l.href} onClick={close}>
                            {l.label}
                          </Link>
                        </li>
                      ))}
                    </m.ul>
                  )}
                </AnimatePresence>
              </section>
            );
          })}
          <div className="mmenu__foot">
            <div className="mmenu__legal">
              <Link href="/terms-of-use" onClick={close}>
                Terms of Use
              </Link>
              <Link href="/privacy-policy" onClick={close}>
                Privacy Policy
              </Link>
            </div>
            <Socials size={20} className="socials socials--sheet" />
          </div>
        </nav>
      </Overlay>
    </>
  );
}
