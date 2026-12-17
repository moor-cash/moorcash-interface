import { act, fireEvent, render, screen } from '@testing-library/react';
import { LazyMotion, MotionGlobalConfig, domMax } from 'motion/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { Toaster } from '../src/components/Toaster';
import { SessionProvider, useSession } from '../src/lib/session';

function Notify({ text, tone }: { text: string; tone?: 'ok' | 'error' }) {
  const { notify } = useSession();
  return (
    <button type="button" onClick={() => notify(text, tone)}>
      Notify {text}
    </button>
  );
}

function renderToaster() {
  render(
    <SessionProvider>
      <LazyMotion features={domMax}>
        <Notify text="Sent" />
        <Notify text="Failed" tone="error" />
        <Toaster />
      </LazyMotion>
    </SessionProvider>,
  );
  return screen.getByRole('status');
}

// Moves the clock on and lets the effects and exit animations that fall due run.
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
// Exits finish at once, so a notice leaves the DOM as soon as it is dropped.
const settle = () => pass(500);

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true;
});
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false;
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('offline'))),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Toaster', () => {
  it('shows each notice with a countdown bar and lets the user dismiss it', async () => {
    const stack = renderToaster();
    fireEvent.click(screen.getByRole('button', { name: 'Notify Failed' }));
    const notice = screen.getByText('Failed').closest('.toast');
    expect(notice).toHaveClass('toast--error');
    expect(notice?.querySelector('.toast__life')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await settle();
    expect(stack).not.toHaveTextContent('Failed');
  });

  it('leaves on its own after five seconds', async () => {
    const stack = renderToaster();
    fireEvent.click(screen.getByRole('button', { name: 'Notify Sent' }));
    await pass(4000);
    expect(stack).toHaveTextContent('Sent');
    await pass(1100);
    await settle();
    expect(stack).not.toHaveTextContent('Sent');
  });

  it('holds every notice while the pointer rests on the stack', async () => {
    const stack = renderToaster();
    fireEvent.click(screen.getByRole('button', { name: 'Notify Sent' }));
    await pass(3000);
    fireEvent.pointerEnter(stack, { pointerType: 'mouse' });
    expect(stack).toHaveAttribute('data-paused');
    await pass(10000);
    expect(stack).toHaveTextContent('Sent');
    fireEvent.pointerLeave(stack);
    // The clock resumes with what was left, not from the start.
    await pass(2100);
    await settle();
    expect(stack).not.toHaveTextContent('Sent');
  });
});
