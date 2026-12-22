import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { SlideThumb } from './Presence';

import type { Block } from '../content/parse';
import { Link } from './Link';

/** Heading text without its Markdown marks: code ticks, bold stars and link targets. */
const plain = (text: string) =>
  text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*]/g, '')
    .trim();

/** The id of the last section heading that has scrolled past the top band of the window. */
function useCurrent(ids: string[]) {
  const [current, setCurrent] = useState(ids[0] ?? '');
  useEffect(() => {
    const els = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (els.length === 0 || typeof IntersectionObserver === 'undefined') return;
    const pick = () => {
      // A heading counts as reached once it is in the top third; the last one reached is the section being read.
      const line = window.innerHeight / 3;
      let at = els[0]!.id;
      for (const el of els) if (el.getBoundingClientRect().top <= line) at = el.id;
      setCurrent(at);
    };
    const io = new IntersectionObserver(pick, { rootMargin: '0px 0px -66% 0px' });
    els.forEach((el) => io.observe(el));
    pick();
    return () => io.disconnect();
  }, [ids]);
  return current;
}

/** Long legal pages list more sections than the rail can show; scroll the rail so the marked one stays in view. */
function useKeepInView(rail: RefObject<HTMLElement | null>, current: string) {
  useEffect(() => {
    const el = rail.current;
    const link = el?.querySelector<HTMLElement>('a[aria-current]');
    if (!el || !link || el.scrollHeight <= el.clientHeight) return;
    const pad = 24;
    const top = link.offsetTop - pad;
    const bottom = link.offsetTop + link.offsetHeight + pad - el.clientHeight;
    const target = top < el.scrollTop ? top : bottom > el.scrollTop ? bottom : null;
    if (target === null) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: target, behavior: still ? 'auto' : 'smooth' });
  }, [rail, current]);
}

/**
 * The page's sections as a short list beside the text, with the one being read marked by a sliding bar. Shown only
 * when a page has enough sections to need it.
 */
export function OnThisPage({ blocks, min = 3 }: { blocks: Block[]; min?: number }) {
  // Derived from the blocks, so moving between two legal pages (same component, new text) lists the new sections.
  const items = useMemo(
    () =>
      blocks.flatMap((b) =>
        b.type === 'heading' && b.level === 2 ? [{ id: b.id, text: plain(b.text) }] : [],
      ),
    [blocks],
  );
  const ids = useMemo(() => items.map((i) => i.id), [items]);
  const current = useCurrent(ids);
  const rail = useRef<HTMLElement>(null);
  useKeepInView(rail, current);
  if (items.length < min) return null;
  return (
    <nav ref={rail} className="toc" aria-label="On this page">
      <p className="toc__title">On this page</p>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <Link href={`#${item.id}`} aria-current={item.id === current ? 'location' : undefined}>
              {item.id === current && <SlideThumb className="toc__mark" group="toc-current" />}
              {item.text}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
