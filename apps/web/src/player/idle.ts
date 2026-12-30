const isTvMode = (): boolean => typeof document !== 'undefined' && document.documentElement.dataset.device === 'tv';

export const UI_IDLE_MS = 10_000;

export const OVERLAY_HOVER_SELECTOR = '.lp-top, .lp-bottom, .lp-watchchip, .ps-band, .ps-event, .lp-bubble-form, .lp-party';

export const WAKE_EVENT = 'lp-wake';

export function requestWake(from: Element | null | undefined): void {
  from?.dispatchEvent(new Event(WAKE_EVENT, { bubbles: true }));
}

export function isTypingIn(root: Element, active: Element | null): boolean {
  if (!active || !root.contains(active)) return false;
  return active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button', 'submit'].includes(active.type)) || (active as HTMLElement).isContentEditable;
}

export function hasMouse(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;
}

export function keyboardFocusInOverlay(root: Element, active: Element | null): boolean {
  if (isTvMode() || !active || !root.contains(active) || !active.closest(OVERLAY_HOVER_SELECTOR)) return false;
  try { return active.matches(':focus-visible'); } catch { return false; }
}

export function releaseTvFocus(root: Element): void {
  const a = document.activeElement;
  if (isTvMode() && a instanceof HTMLElement && root.contains(a) && a.closest(OVERLAY_HOVER_SELECTOR + ', .lp-seek')) a.blur();
}
