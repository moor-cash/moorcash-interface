import { beforeEach, describe, expect, it, vi } from 'vitest';

import { readThemePref } from '../src/theme';

const SCRIPT = '../public/theme.js';

/** The theme public/theme.js puts on the page before the app loads. */
async function firstPaint() {
  document.documentElement.removeAttribute('data-theme');
  vi.resetModules();
  await import(/* @vite-ignore */ SCRIPT);
  return document.documentElement.dataset.theme;
}

describe('theme', () => {
  beforeEach(() => localStorage.clear());

  it('is light until the visitor picks another', async () => {
    expect(readThemePref()).toBe('light');
    expect(await firstPaint()).toBe('light');
  });

  it('keeps a saved choice, the same before the app loads and after', async () => {
    localStorage.setItem('moor.theme', 'dark');
    expect(readThemePref()).toBe('dark');
    expect(await firstPaint()).toBe('dark');
    localStorage.setItem('moor.theme', 'nonsense');
    expect(readThemePref()).toBe('light');
    expect(await firstPaint()).toBe('light');
  });
});
