import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

// A busy machine draws an exit animation late; a test that fails for real only fails later.
configure({ asyncUtilTimeout: 5_000 });

afterEach(() => {
  cleanup();
});

// jsdom does not implement scrolling; navigating between pages calls it.
window.scrollTo = () => {};

// Frames keep to the real clock. jsdom times them with whatever clock is there when the first one is asked for, so one
// asked for under a test's fake clock would be the last: every animation after it stands still.
const later = window.setTimeout.bind(window);
const forget = window.clearTimeout.bind(window);
window.requestAnimationFrame = (draw) => later(() => draw(performance.now()), 16);
window.cancelAnimationFrame = (id) => forget(id);
