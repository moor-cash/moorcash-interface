import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Footer } from '../src/components/Footer';

const links = () => screen.queryAllByRole('link').map((l) => l.textContent);

describe('the footer on a phone', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 640px)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('keeps Network in the row, and opens the pages under it', async () => {
    render(<Footer path="/docs/fees" />);
    const more = screen.getByRole('button', { name: 'More links' });
    expect(links()).toEqual(['Network (opens in a new tab)']);
    expect(more).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(links().slice(1)).toEqual(['Privacy Policy', 'Terms of Use', 'Docs']);
    expect(screen.getByRole('link', { name: 'Docs' })).toHaveAttribute('aria-current', 'page');

    fireEvent.click(more);
    await waitFor(() => expect(links()).toHaveLength(1));
  });
});
