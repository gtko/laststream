/* « OK maintenu » en mode TV, partout où l'application a un menu (variante A, choisie par gregoire le 2026-12-12) :
 * vignettes, épisodes, chaînes, acteurs, bandeau, émissions. Un appui court garde l'action habituelle (au relâcher),
 * un appui long (0,5 s) ouvre le menu de l'élément (ui/ctxmenu.ts), ancré à côté de lui. Pendant l'appui, un contour se
 * remplit autour de l'élément (ui/holdRing.ts) : le geste se voit. La légende des touches (ui/keyLegend.ts) le rappelle.
 * Les petits boutons des cartes d'épisode sont masqués en TV : leurs actions sont dans ce menu.
 * « Ma liste » triée à la main garde son propre OK maintenu (déplacer une affiche, ui/listReorder.ts).
 * Seules les vraies touches comptent : le téléphone télécommande (remote/screen.ts) n'envoie pas de relâchement. */
import { hasCtxMenu } from './ctxProbe';
import { hideHoldRing, showHoldRing } from './holdRing';

export const HOLD_MS = 500;
/** Activés nativement par Entrée (clic) : l'appui court les reclique, comme le navigateur l'aurait fait. */
const NATIVE_ENTER = 'button, a[href], summary, input[type="checkbox"], input[type="radio"], input[type="button"], input[type="submit"]';

/** Activés immédiatement à l'appui (0 ms, sans attente du relâcher) : boutons simples, CTA Lecture, onglets, pastilles. */
const INSTANT_OK = '[data-reorder], .ep.is-soon, [role="tab"], .pill, .f-round, .tvr-i, .btn:not(.ep-main), [data-play]:not(.ep-main), [data-heroplay]';

interface Hold { el: HTMLElement; timer: number; opened: boolean; down: KeyboardEvent }
let held: Hold | null = null;

const isTv = (): boolean => document.documentElement.dataset.device === 'tv';

/** L'élément a-t-il un menu « OK maintenu » ? Exporté pour la légende et les tests. */
export function holdable(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  // Boutons ordinaires, CTA Lecture, onglets et pastilles : court-circuit O(1), activation immédiate sur keydown (0 ms).
  if (el.matches(INSTANT_OK) || el.closest('[data-reorder], .ep.is-soon')) return false;
  return hasCtxMenu(el);
}

/** OK enfoncé : l'activation attend le relâcher ; au bout de HOLD_MS, le menu s'ouvre. Exporté pour les tests. */
export function onHoldDown(e: KeyboardEvent, trusted = e.isTrusted): void {
  if (e.key !== 'Enter') return;
  if (held) { // répétitions de la touche maintenue : jamais transmises (elles activeraient l'entrée du menu ouvert)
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
    // Sans coordonnées : le menu se place à côté de l'élément (ctxmenu.ts).
    h.el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  }, HOLD_MS);
  held = h;
  showHoldRing(h.el, HOLD_MS);
}

/** Appui court : rejoue la touche pour la page (non réelle, donc ignorée ici), puis le clic natif si rien ne l'a prise. */
function activate(h: Hold): void {
  const d = h.down;
  const replay = new KeyboardEvent('keydown', { key: 'Enter', code: d.code, keyCode: 13, which: 13, bubbles: true, cancelable: true } as KeyboardEventInit);
  const free = h.el.dispatchEvent(replay);
  if (free && h.el.isConnected && h.el.matches(NATIVE_ENTER)) h.el.click();
}

/** OK relâché : appui court = activation habituelle. Exporté pour les tests. */
export function onHoldUp(e: KeyboardEvent): void {
  if (e.key !== 'Enter' || !held) return;
  const h = held;
  held = null;
  clearTimeout(h.timer);
  hideHoldRing();
  if (!h.opened) activate(h);
}

/** Focus parti ailleurs pendant l'appui (navigation, fenêtre) : rien ne s'ouvre. */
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
  // Capture : avant les gestionnaires de la page et du menu.
  document.addEventListener('keydown', onHoldDown, true);
  document.addEventListener('keyup', onHoldUp, true);
  window.addEventListener('blur', cancelHold);
}
