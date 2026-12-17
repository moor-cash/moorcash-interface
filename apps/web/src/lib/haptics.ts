type Feel = 'success' | 'error';

// One short tap for a finished action, two for a failure: felt, never mistaken for a call or an alarm.
const PATTERNS: Record<Feel, number | number[]> = {
  success: 12,
  error: [16, 70, 16],
};

/** A light buzz on phones that support it; silent everywhere else, including when someone asked for less motion. */
export function haptic(feel: Feel) {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  try {
    navigator.vibrate(PATTERNS[feel]);
  } catch {
    // Some browsers throw when vibration is blocked by policy; the action itself already finished.
  }
}
