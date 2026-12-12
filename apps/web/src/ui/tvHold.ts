/* « OK maintenu » en mode TV : sur une carte d'épisode, un appui court lit l'épisode, un appui long (0,5 s) ouvre son menu
 * (Lire, Télécharger, Marquer comme vu, Vu jusqu'ici, Révéler…, ui/ctxmenu.js). Les petits boutons posés sur la carte
 * (« Vu jusqu'ici », coche, téléchargement, « Révéler ») sont masqués en TV : quatre arrêts de plus par épisode à la
 * télécommande, pour des actions rares.
 * Seules les vraies touches comptent : le téléphone télécommande (remote/screen.ts) n'envoie pas de relâchement. */

const HOLD_MS = 500;
/** Cartes qui ont un menu « OK maintenu ». */
const HOLDABLE = '.ep[data-ep]:not(.is-soon) > .ep-main';

interface Hold { el: HTMLElement; timer: number; opened: boolean }
let held: Hold | null = null;

const isTv = (): boolean => document.documentElement.dataset.device === 'tv';

/** OK enfoncé : l'activation attend le relâcher ; au bout de HOLD_MS, le menu s'ouvre. Exporté pour les tests. */
export function onHoldDown(e: KeyboardEvent, trusted = e.isTrusted): void {
  if (e.key !== 'Enter') return;
  if (held) { // répétitions de la touche maintenue : jamais transmises (elles activeraient l'entrée du menu ouvert)
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  const el = e.target;
  if (!trusted || !isTv() || !(el instanceof HTMLElement) || !el.matches(HOLDABLE) || e.ctrlKey || e.metaKey || e.altKey) return;
  e.preventDefault();
  const h: Hold = { el, timer: 0, opened: false };
  h.timer = window.setTimeout(() => {
    h.opened = true;
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  }, HOLD_MS);
  held = h;
}

/** OK relâché : appui court = activation habituelle (lecture). Exporté pour les tests. */
export function onHoldUp(e: KeyboardEvent): void {
  if (e.key !== 'Enter' || !held) return;
  const h = held;
  held = null;
  clearTimeout(h.timer);
  if (!h.opened) h.el.click();
}

let started = false;

export function startTvHold(): void {
  if (started) return;
  started = true;
  // Capture : avant les gestionnaires de la page et du menu.
  document.addEventListener('keydown', onHoldDown, true);
  document.addEventListener('keyup', onHoldUp, true);
}
