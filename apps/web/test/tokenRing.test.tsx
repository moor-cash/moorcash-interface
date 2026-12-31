import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TokenRing } from '../src/swap/TokenRing';

const ring = (parts: { symbol: string; v: number }[]) => {
  render(
    <TokenRing
      name="Public"
      parts={parts}
      hidden={false}
      money={String}
      percent={String}
      mask={String}
    />,
  );
  return [...document.querySelectorAll<SVGCircleElement>('.pfd__arc')].map((arc) => {
    const [length] = arc.style.strokeDasharray.split(/[ ,]+/).map(Number);
    return { start: -Number(arc.style.strokeDashoffset), length: length! };
  });
};

describe('the ring of tokens', () => {
  it('has its arcs meet, with no empty space between them', () => {
    const arcs = ring([
      { symbol: 'ETH', v: 60 },
      { symbol: 'USDC', v: 30 },
      { symbol: 'WBTC', v: 10 },
    ]);
    expect(arcs).toHaveLength(3);
    arcs.forEach((arc, i) => {
      const next = arcs[i + 1]?.start ?? 100 + arcs[0]!.start;
      expect(arc.start + arc.length).toBeGreaterThanOrEqual(next);
      // Only as much over the next one as hides the seam between them.
      expect(arc.start + arc.length).toBeLessThan(next + 0.5);
    });
    // The ring draws itself in from the top, where nothing of the last arc may show before its turn.
    expect(arcs[2]!.start + arcs[2]!.length).toBeLessThanOrEqual(100);
  });
});
