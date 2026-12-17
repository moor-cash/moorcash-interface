type Feel = 'success' | 'error';

// One short tap for a finished action, two for a failure: felt, never mistaken for a call or an alarm.
const PATTERNS: Record<Feel, number | number[]> = {
  success: 12,
  error: [16, 70, 16],
};

function buzz(pattern: number | number[]) {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Some browsers throw when vibration is blocked by policy; the action itself already finished.
  }
}

/** A light buzz on phones that support it; silent everywhere else, including when someone asked for less motion. */
export function haptic(feel: Feel) {
  buzz(PATTERNS[feel]);
}

// Which input pressed last, so a click can tell a finger from a mouse, pen or the keyboard.
let lastInput = '';
if (typeof window !== 'undefined') {
  const opts = { capture: true, passive: true } as const;
  window.addEventListener('pointerdown', (e) => (lastInput = e.pointerType), opts);
  window.addEventListener('keydown', () => (lastInput = 'keyboard'), opts);
}

/** The faintest tick under the finger when a primary action is pressed by touch; nothing for any other input. */
export function tap() {
  if (lastInput === 'touch') buzz(8);
}
