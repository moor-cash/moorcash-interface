import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../src/App';

beforeEach(() => {
  window.history.replaceState(null, '', '/swap');
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('offline'))),
  );
  Object.defineProperty(document, 'fonts', {
    value: { ready: Promise.resolve() },
    configurable: true,
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const selected = () => screen.getByRole('tab', { selected: true }).textContent;

function swipe(target: Element, dx: number, dy = 0) {
  fireEvent.touchStart(target, { touches: [{ clientX: 200, clientY: 200 }] });
  fireEvent.touchEnd(target, { changedTouches: [{ clientX: 200 + dx, clientY: 200 + dy }] });
}

describe('trade tabs', () => {
  it('step with a horizontal swipe on the card and ignore vertical drags', async () => {
    render(<App />);
    await act(() => Promise.resolve());
    const card = screen.getByRole('tabpanel');
    expect(selected()).toBe('Deposit');

    swipe(card, -120);
    const next = selected();
    expect(next).not.toBe('Deposit');
    swipe(card, 120);
    expect(selected()).toBe('Deposit');

    swipe(card, -60, 120);
    expect(selected()).toBe('Deposit');
  });

  it('slide the new panel in from the side the user moved toward', async () => {
    render(<App />);
    await act(() => Promise.resolve());
    const tabs = screen.getAllByRole('tab');
    const swapAt = tabs.findIndex((t) => t.textContent === 'Swap');
    fireEvent.click(tabs[swapAt + 1]!);
    expect(document.querySelector('.box__panel')).toHaveAttribute('data-dir', '1');
    fireEvent.click(tabs[swapAt]!);
    expect(document.querySelector('.box__panel')).toHaveAttribute('data-dir', '-1');
  });

  it('keep arrow keys moving between tabs', async () => {
    render(<App />);
    await act(() => Promise.resolve());
    const swapTab = screen.getByRole('tab', { name: 'Swap' });
    fireEvent.keyDown(swapTab, { key: 'End' });
    const last = screen.getAllByRole('tab').at(-1)!;
    expect(last).toHaveAttribute('aria-selected', 'true');
    expect(last).toHaveFocus();
  });
});
