import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RollingNumber } from '../src/components/RollingNumber';

const stripDigits = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>('.roll__strip')).map((el) =>
    el.style.getPropertyValue('--d'),
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RollingNumber', () => {
  it('reads as the plain value and gives each digit its own column', () => {
    const { container } = render(<RollingNumber value="$1,234.50" />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.textContent).toBe('$1,234.50');
    expect(root.querySelectorAll('.roll__col')).toHaveLength(6);
    expect(stripDigits(root)).toEqual(['1', '2', '3', '4', '5', '0']);
    expect(root.querySelector('[data-enter]')).toBeNull();
  });

  it('rolls digits in place and marks only the columns a change adds', () => {
    const { container, rerender } = render(<RollingNumber value="9.99" />);
    const root = container.firstElementChild as HTMLElement;
    const cents = root.querySelectorAll('.roll__col')[2];
    rerender(<RollingNumber value="10.01" />);
    expect(root.textContent).toBe('10.01');
    expect(stripDigits(root)).toEqual(['1', '0', '0', '1']);
    // The last cents column is the same element, so its strip slides instead of remounting.
    expect(root.querySelectorAll('.roll__col')[3]).toBe(cents);
    const entered = Array.from(root.querySelectorAll('[data-enter]')).map((el) =>
      el.getAttribute('data-c'),
    );
    expect(entered).toEqual(['1']);
  });

  it('renders plain text when the system asks for reduced motion', () => {
    vi.stubGlobal(
      'matchMedia',
      (query: string) =>
        ({
          matches: query.includes('reduce'),
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    const { container } = render(<RollingNumber value="$12.00" className="x" />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.outerHTML).toBe('<span class="x">$12.00</span>');
  });
});
