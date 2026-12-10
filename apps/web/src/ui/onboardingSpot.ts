/* « Montre-moi où » : met en lumière un élément de l'interface (le reste s'assombrit, un anneau pulse autour) avec une
 * bulle qui dit quoi faire. L'élément reste cliquable ; la lumière s'éteint au clic sur l'élément, sur « Compris », avec
 * Échap ou au changement de page. Au clavier et à la télécommande, l'élément reçoit le focus. */
import { esc } from './util';
import { t as tr } from '../i18n';

/** Délai maximal pour que l'élément apparaisse (page chargée à la demande). */
const WAIT_MS = 6000;
const POLL_MS = 100;
const PAD = 8;

let current: (() => void) | null = null;

/** Premier élément visible qui correspond à l'un des sélecteurs. */
export function findTarget(selectors: readonly string[], root: ParentNode = document): HTMLElement | null {
  for (const sel of selectors) {
    for (const el of Array.from(root.querySelectorAll<HTMLElement>(sel))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return el;
    }
  }
  return null;
}

/** Attend l'élément (null après WAIT_MS). */
export function waitForTarget(selectors: readonly string[], waitMs = WAIT_MS): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = (): void => {
      const el = findTarget(selectors);
      if (el || Date.now() - start >= waitMs) resolve(el);
      else setTimeout(tick, POLL_MS);
    };
    tick();
  });
}

/** Place l'anneau et la bulle autour de l'élément (bulle dessous, ou dessus s'il est bas dans l'écran). */
export function placeSpot(ring: HTMLElement, bubble: HTMLElement, rect: DOMRect, viewH: number): void {
  ring.style.transform = 'translate(' + (rect.left - PAD) + 'px,' + (rect.top - PAD) + 'px)';
  ring.style.width = rect.width + PAD * 2 + 'px';
  ring.style.height = rect.height + PAD * 2 + 'px';
  const below = rect.bottom + 16 < viewH - 160;
  bubble.dataset.side = below ? 'below' : 'above';
  bubble.style.left = Math.max(12, Math.min(rect.left, window.innerWidth - 332)) + 'px';
  bubble.style.top = below ? rect.bottom + PAD + 14 + 'px' : '';
  bubble.style.bottom = below ? '' : viewH - rect.top + PAD + 14 + 'px';
}

/** Éteint la mise en lumière en cours. */
export function closeSpot(): void {
  if (current) current();
}

/** Met `el` en lumière avec le message `text`. `onDone` : appelé une fois, à la fermeture (`true` si l'élément a été activé). */
export function showSpot(el: HTMLElement, text: string, onDone?: (used: boolean) => void): void {
  closeSpot();
  el.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  const layer = document.createElement('div');
  layer.className = 'onb-spot';
  // eslint-disable-next-line laststream/no-html-sink -- gabarit fixe, texte échappé par esc
  layer.innerHTML = '<div class="onb-spot-ring" aria-hidden="true"></div>' +
    '<div class="onb-spot-bubble" role="status"><p>' + esc(text) + '</p><button type="button" class="btn btn-ghost btn-sm" data-onb-spot-ok>' + tr('Compris') + '</button></div>';
  document.body.appendChild(layer);
  const ring = layer.querySelector<HTMLElement>('.onb-spot-ring') as HTMLElement;
  const bubble = layer.querySelector<HTMLElement>('.onb-spot-bubble') as HTMLElement;
  let raf = 0;
  const follow = (): void => {
    if (!el.isConnected) { finish(false); return; }
    placeSpot(ring, bubble, el.getBoundingClientRect(), window.innerHeight);
    raf = requestAnimationFrame(follow);
  };
  const onClick = (e: Event): void => {
    const t = e.target as Node | null;
    if (t && el.contains(t)) finish(true);
    else if (t instanceof Element && t.closest('[data-onb-spot-ok]')) finish(false);
  };
  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') finish(false); };
  const onHash = (): void => finish(false);
  function finish(used: boolean): void {
    cancelAnimationFrame(raf);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('hashchange', onHash);
    layer.remove();
    current = null;
    onDone?.(used);
  }
  current = () => finish(false);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('hashchange', onHash);
  follow();
  el.focus?.({ preventScroll: true });
}
