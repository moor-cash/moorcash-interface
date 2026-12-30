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
