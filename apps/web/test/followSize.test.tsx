import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AutoHeight } from '../src/components/AutoHeight';
import { Reveal, SlideViews } from '../src/components/Presence';

/** jsdom lays nothing out, so the test says how tall each view is and when the observer hears of it. */
let report: (height: number) => void = () => undefined;
const heights: Record<string, number> = { short: 200, tall: 500 };

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(tell: (entries: object[]) => void) {
        report = (blockSize) => tell([{ borderBoxSize: [{ blockSize, inlineSize: 440 }] }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const style = real(el, pseudo);
    const views = [...el.querySelectorAll<HTMLElement>('[data-view]')];
    if (views.length === 0) return style;
    const sizes: Record<string, string> = {
      width: '440px',
      height: `${heights[views.at(-1)?.dataset.view ?? '']}px`,
    };
    return new Proxy(style, {
      get: (from, key) => sizes[String(key)] ?? (Reflect.get(from, key) as unknown),
    });
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const frame = (view: string) => (
  <AutoHeight className="frame">
    <SlideViews k={view} dir={1}>
      <p data-view={view}>{view}</p>
    </SlideViews>
  </AutoHeight>
);
const box = () => document.querySelector<HTMLElement>('.frame')!;

describe('a frame that follows its views', () => {
  it('still has its old height once the next view is in, before anything is painted', () => {
    const { rerender } = render(frame('tall'));
    act(() => report(500));
    expect(box().style.height).toBe('');
    rerender(frame('short'));
    expect(box().style.height).toBe('500px');
    expect(box().style.overflow).toBe('clip');
  });

  it('starts a second move from where the first one ended, not at its goal', async () => {
    render(<AutoHeight className="frame">text</AutoHeight>);
    act(() => report(500));
    act(() => report(200));
    expect(box().style.height).toBe('500px');
    await waitFor(() => expect(box().style.height).toBe(''));
    // The motion value already stands at 200 here, and one told to go where it is tells nobody.
    act(() => report(420));
    expect(box().style.height).toBe('200px');
  });
});

describe('a block that opens in a stack', () => {
  it('pulls back exactly the gap its parent adds, and none where it is alone', () => {
    const stack = (show: boolean, alone: boolean) => (
      <div style={{ display: 'grid', rowGap: '16px' }}>
        {!alone && <p>above</p>}
        <Reveal show={show}>
          <p>more</p>
        </Reveal>
      </div>
    );
    for (const [alone, gap] of [
      [false, '-16px'],
      [true, '0px'],
    ] as const) {
      const { rerender, container, unmount } = render(stack(false, alone));
      rerender(stack(true, alone));
      const block = container.querySelector<HTMLElement>('.reveal')!;
      expect(block.style.getPropertyValue('--reveal-gap')).toBe(gap);
      expect(block.style.display).toBe('');
      unmount();
    }
  });
});
