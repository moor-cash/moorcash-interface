import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './index.css';
import './chrome.css';
import './menus.css';
import './trade.css';
import './enter.css';
import './ux-swap.css';
import './ux-picker.css';
import './ux-review.css';
import './ux-chrome.css';
import './ux-wallet.css';
import './ux-forms.css';
import './ux-motion.css';
import './ux-motion-base.css';
import './ux-layout.css';
import './ux-run.css';
import './ux-tiles.css';
import './premium/index.css';
import App from './App';
import { followSystemTheme } from './theme';
import { followNewVersions } from './lib/newVersion';
import { startSmoothScroll } from './lib/smoothScroll';
import { surviveTranslation } from './lib/translated';

followSystemTheme();
startSmoothScroll();
followNewVersions();
surviveTranslation();

// The page paints at once. Only while Inter is still downloading does it stay hidden, and never for more than
// 300 ms, so a slow font costs a brief swap rather than a blank screen.
const root = document.documentElement;
root.classList.add('fonts-pending');
void Promise.race([
  document.fonts.load('450 16px "Inter Variable"'),
  new Promise((resolve) => window.setTimeout(resolve, 300)),
])
  .catch(() => undefined)
  .finally(() => root.classList.remove('fonts-pending'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
