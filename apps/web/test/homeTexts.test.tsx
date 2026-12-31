import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Privacy } from '../src/home/Closing';
import { Relayer } from '../src/home/Relayer';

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
