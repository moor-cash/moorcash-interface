import { useEffect, useRef, type RefObject } from 'react';
import { anyOverlayOpen } from './overlays';

const NON_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/** True when a key press lands somewhere that takes text, where a shortcut key has to type itself instead. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (
    target.isContentEditable ||
    target.closest('[contenteditable]:not([contenteditable="false"])')
  )
    return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(target.type);
  return false;
}

// Every mounted control that wants a given key. Only the first usable one in page order answers, so a page with two
// pickers (Sell above Buy) opens the top one and never both.
const claims = new Map<string, Set<RefObject<HTMLElement | null>>>();

const usable = (el: HTMLElement | null): el is HTMLElement =>
  !!el && el.isConnected && !el.closest('[role="dialog"], [aria-hidden="true"], [inert], [hidden]');

function owner(key: string): HTMLElement | null {
  const live = [...(claims.get(key) ?? [])].map((r) => r.current).filter(usable);
  live.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  return live[0] ?? null;
}

/** True when `el` is the control that would answer `key` right now. */
export const ownsHotkey = (key: string, el: HTMLElement | null) => !!el && owner(key) === el;

/**
 * Runs `onPress` when `key` is pressed with no modifier, outside any text field and with no sheet or modal up, and
 * only if `anchor` is the first element on the page claiming that key.
 */
export function useHotkey(
  key: string,
  anchor: RefObject<HTMLElement | null>,
  onPress: () => void,
  enabled = true,
) {
  const press = useRef(onPress);
  useEffect(() => {
    press.current = onPress;
  });

  useEffect(() => {
    if (!enabled) return;
    const set = claims.get(key) ?? new Set();
    claims.set(key, set);
    set.add(anchor);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== key || e.repeat || e.defaultPrevented || e.isComposing) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target) || anyOverlayOpen()) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      if (owner(key) !== anchor.current) return;
      e.preventDefault();
      press.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      set.delete(anchor);
      if (!set.size) claims.delete(key);
    };
  }, [key, anchor, enabled]);
}
