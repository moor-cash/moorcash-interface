import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TIPS_HREF } from '../src/components/navItems';
import { DOC_PAGES, resolveRoute } from '../src/content/pages';
import { navigate, normalizePath, useNavigationScroll } from '../src/lib/router';
import { trimTrailingSlashes } from '../src/lib/text';

afterEach(() => {
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('paths', () => {
  it('drops trailing slashes and keeps the root', () => {
    expect(normalizePath('/docs/fees/')).toBe('/docs/fees');
    expect(normalizePath('/privacy-policy///')).toBe('/privacy-policy');
    expect(normalizePath('/')).toBe('/');
    expect(normalizePath('//')).toBe('/');
  });

  it('trims a long run of slashes in one pass', () => {
    expect(trimTrailingSlashes(`/a${'/'.repeat(50_000)}`)).toBe('/a');
  });
});

describe('a link to a heading on another page', () => {
  const addHeading = (id: string, top: number) => {
    const heading = document.createElement('h3');
    heading.id = id;
    heading.style.scrollMarginTop = '96px';
    Object.defineProperty(heading, 'offsetTop', { value: top });
    document.body.append(heading);
  };
  const watchScroll = () => {
    const tops: number[] = [];
    vi.spyOn(window, 'scrollTo').mockImplementation((_: number, top: number) => {
      tops.push(top);
    });
    return tops;
  };
  afterEach(() => document.body.replaceChildren());

  it('waits for the heading when the page comes in a moment later, and goes there once', async () => {
    const tops = watchScroll();
    const { rerender } = renderHook(({ path }) => useNavigationScroll(path), {
      initialProps: { path: '/docs/a' },
    });
    act(() => navigate('/docs/b#late'));
    rerender({ path: '/docs/b' });
    expect(tops).toEqual([0]);
    addHeading('late', 3000);
    await waitFor(() => expect(tops).toEqual([0, 2904]));
    expect(document.activeElement?.id).toBe('late');
    addHeading('another', 4000);
    await new Promise((done) => setTimeout(done, 20));
    expect(tops).toEqual([0, 2904]);
  });

  /** The router as it starts when the app is opened at `address`. */
  const openAt = async (address: string, type: 'navigate' | 'reload') => {
    window.history.replaceState(null, '', address);
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type } as never]);
    vi.resetModules();
    const fresh = await import('../src/lib/router');
    renderHook(() => fresh.useNavigationScroll('/docs/b'));
  };

  it('goes to the heading when the app is opened at its address', async () => {
    const tops = watchScroll();
    await openAt('/docs/b#late', 'navigate');
    addHeading('late', 3000);
    await waitFor(() => expect(tops.at(-1)).toBe(2904));
  });

  it('leaves the place to the browser after a reload', async () => {
    const tops = watchScroll();
    addHeading('late', 3000);
    await openAt('/docs/b#late', 'reload');
    expect(tops).toEqual([]);
  });

  it('opens at an address whose heading cannot be read', async () => {
    watchScroll();
    await expect(openAt('/docs/b#%E0', 'navigate')).resolves.toBeUndefined();
  });

  it('forgets the heading when the visitor moves on first', async () => {
    const tops = watchScroll();
    const { rerender } = renderHook(({ path }) => useNavigationScroll(path), {
      initialProps: { path: '/docs/a' },
    });
    act(() => navigate('/docs/b#late'));
    rerender({ path: '/docs/b' });
    act(() => navigate('/docs/c'));
    rerender({ path: '/docs/c' });
    addHeading('late', 3000);
    await new Promise((done) => setTimeout(done, 20));
    expect(tops).toEqual([0, 0]);
  });
});

describe('routes', () => {
  it('maps the swap screen, both legal pages, docs and nested docs', () => {
    expect(resolveRoute('/')).toEqual({ kind: 'home' });
    expect(resolveRoute('/swap')).toEqual({ kind: 'app', page: 'swap' });
    expect(resolveRoute('/portfolio')).toEqual({ kind: 'app', page: 'portfolio' });
    expect(resolveRoute('/ceremony')).toEqual({ kind: 'ceremony' });
    const privacy = resolveRoute('/privacy-policy');
    expect(privacy.kind === 'legal' && privacy.page.title).toBe('Privacy Policy');
    const terms = resolveRoute('/terms-of-use');
    expect(terms.kind === 'legal' && terms.page.updated).toMatch(/^[A-Z][a-z]+ \d{1,2}, \d{4}$/);
    const docs = resolveRoute('/docs');
    expect(docs.kind === 'doc' && docs.page.slug).toBe('introduction');
    const nested = resolveRoute('/docs/technical/wallet-keys');
    expect(nested.kind === 'doc' && nested.page.group).toBe('Technical');
  });

  it('has no Risk Policy, and anything unknown is a 404', () => {
    expect(resolveRoute('/risk-policy')).toEqual({ kind: 'notFound' });
    expect(resolveRoute('/docs/nope')).toEqual({ kind: 'notFound' });
    expect(resolveRoute('/website')).toEqual({ kind: 'notFound' });
  });

  it('orders the docs by their front matter and links each to its own path', () => {
    expect(DOC_PAGES.map((p) => p.order)).toEqual(
      [...DOC_PAGES.map((p) => p.order)].sort((a, b) => a - b),
    );
    expect(DOC_PAGES.every((p) => p.path === `/docs/${p.slug}` && p.title)).toBe(true);
  });

  it('every in-text link in the docs and legal pages leads to a real page and heading', () => {
    const sources = Object.values(
      import.meta.glob<string>('../src/content/**/*.md', {
        query: '?raw',
        import: 'default',
        eager: true,
      }),
    );
    const targets = sources.flatMap((s) =>
      [...s.matchAll(/\]\((\/[^)\s]*)/g)].map((m) => m[1] ?? ''),
    );
    expect(targets.length).toBeGreaterThan(10);
    for (const target of [...targets, TIPS_HREF]) {
      const [path = '', heading] = target.split('#');
      const route = resolveRoute(normalizePath(path));
      expect(route.kind, target).not.toBe('notFound');
      if (!heading || !('page' in route) || typeof route.page === 'string') continue;
      const ids = route.page.blocks.flatMap((b) => (b.type === 'heading' ? [b.id] : []));
      expect(ids, target).toContain(heading);
    }
  });
});

describe('navigate', () => {
  it('pushes a history entry, tells listeners, and starts the new page at the top', () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const heard = vi.fn();
    window.addEventListener('moor:navigate', heard);
    const before = window.history.length;
    navigate('/docs/fees');
    window.removeEventListener('moor:navigate', heard);
    expect(window.location.pathname).toBe('/docs/fees');
    expect(window.history.length).toBe(before + 1);
    expect(heard).toHaveBeenCalledOnce();
    expect(scroll).not.toHaveBeenCalled();
  });

  it('only scrolls when the link points at the page already shown', () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    window.history.replaceState(null, '', '/terms-of-use');
    const before = window.history.length;
    navigate('/terms-of-use');
    expect(window.history.length).toBe(before);
    expect(scroll).toHaveBeenCalledWith(0, 0);
  });
});
