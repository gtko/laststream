import { hasCtxMenu } from './ctxProbe';
import { hideHoldRing, showHoldRing } from './holdRing';

export const HOLD_MS = 500;
const NATIVE_ENTER = 'button, a[href], summary, input[type="checkbox"], input[type="radio"], input[type="button"], input[type="submit"]';

const INSTANT_OK = '[data-reorder], .ep.is-soon, [role="tab"], .pill, .f-round, .tvr-i, .btn:not(.ep-main), [data-play]:not(.ep-main), [data-heroplay]';

interface Hold { el: HTMLElement; timer: number; opened: boolean; down: KeyboardEvent }
let held: Hold | null = null;

const isTv = (): boolean => document.documentElement.dataset.device === 'tv';

export function holdable(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.matches(INSTANT_OK) || el.closest('[data-reorder], .ep.is-soon')) return false;
  return hasCtxMenu(el);
}

export function onHoldDown(e: KeyboardEvent, trusted = e.isTrusted): void {
  if (e.key !== 'Enter') return;
  if (held) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  const el = e.target;
  if (!trusted || !isTv() || e.ctrlKey || e.metaKey || e.altKey || !holdable(el as Element)) return;
  e.preventDefault();
  e.stopPropagation();
  const h: Hold = { el: el as HTMLElement, timer: 0, opened: false, down: e };
  h.timer = window.setTimeout(() => {
    h.opened = true;
    hideHoldRing();
    h.el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  }, HOLD_MS);
  held = h;
  showHoldRing(h.el, HOLD_MS);
}

function activate(h: Hold): void {
  const d = h.down;
  const replay = new KeyboardEvent('keydown', { key: 'Enter', code: d.code, keyCode: 13, which: 13, bubbles: true, cancelable: true } as KeyboardEventInit);
  const free = h.el.dispatchEvent(replay);
  if (free && h.el.isConnected && h.el.matches(NATIVE_ENTER)) h.el.click();
}

export function onHoldUp(e: KeyboardEvent): void {
  if (e.key !== 'Enter' || !held) return;
  const h = held;
  held = null;
  clearTimeout(h.timer);
  hideHoldRing();
  if (!h.opened) activate(h);
}

function cancelHold(): void {
  if (!held) return;
  clearTimeout(held.timer);
  held = null;
  hideHoldRing();
}

let started = false;

export function startTvHold(): void {
  if (started) return;
  started = true;
  document.addEventListener('keydown', onHoldDown, true);
  document.addEventListener('keyup', onHoldUp, true);
  window.addEventListener('blur', cancelHold);
}
