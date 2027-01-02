import { createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { Privacy } from '../src/home/Closing';
import { Relayer } from '../src/home/Relayer';
import { HomeFooter } from '../src/pages/HomePage';
import { OpenTab } from '../src/swap/connect';

describe('what the home page says about privacy', () => {
  it('says for each thing the chain shows exactly what is shown', () => {
    render(<Privacy />);
    const shown = screen.getByRole('heading', { name: 'Seen on chain' }).parentElement!;
    for (const line of within(shown).getAllByRole('listitem'))
      expect(line.textContent).toMatch(/amounts?/);
    expect(screen.getByRole('link', { name: /What helps your privacy/ })).toHaveAttribute(
      'href',
      '/docs/how-privacy-works#what-that-means-in-practice',
    );
  });

  it('does not say anyone can be a relayer before the registry is there', () => {
    render(<Relayer />);
    expect(document.body.textContent).not.toMatch(/Anyone can run/);
  });
});

describe('the foot of the home page', () => {
  it('leads to the screen each link names', () => {
    const openTab = vi.fn();
    render(
      <OpenTab.Provider value={openTab}>
        <HomeFooter />
      </OpenTab.Provider>,
    );
    const app = within(screen.getByRole('navigation', { name: 'App' }));
    for (const [name, tab] of [
      ['Swap', 'swap'],
      ['Send', 'send'],
      ['Withdraw', 'withdraw'],
    ] as const) {
      fireEvent.click(app.getByRole('link', { name }));
      expect(openTab).toHaveBeenLastCalledWith(tab);
    }
    expect(app.getByRole('link', { name: 'Portfolio' })).toHaveAttribute('href', '/portfolio');
  });

  it('leaves a click that asks for a new browser tab to the browser', () => {
    const openTab = vi.fn();
    render(
      <OpenTab.Provider value={openTab}>
        <HomeFooter />
      </OpenTab.Provider>,
    );
    const link = screen.getByRole('link', { name: 'Withdraw' });
    const click = createEvent.click(link, { ctrlKey: true });
    fireEvent(link, click);
    expect(click.defaultPrevented).toBe(false);
    expect(openTab).not.toHaveBeenCalled();
  });
});
