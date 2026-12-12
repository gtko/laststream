/* Télécommande du lecteur TV en direct (mode TV) : l'interface masquée zappe, l'interface visible se parcourt aux flèches.
 * La décision par touche est dans tvControls (tvRemoteAction, pure) ; ce module l'applique au DOM du lecteur. */
import { spatialMove, type Dir } from '../remote/spatial';
import { tvRemoteAction } from './tvControls';

const DIRS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

export const isTvUi = (): boolean => document.documentElement.dataset.device === 'tv';

/** Bouton qui reçoit le focus quand l'interface revient : lecture / pause, sinon la croix. */
export function focusPlayerMain(root: HTMLElement | null): void {
  if (!root) return;
  const b = [root.querySelector<HTMLElement>('[data-pplay]'), root.querySelector<HTMLElement>('.player-top [data-pclose]')]
    .find((x) => x && !x.hidden && x.getClientRects().length > 0);
  if (b) b.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
}

/** Élément focalisé s'il est dans le lecteur et affiché, sinon null. */
function focusedIn(root: HTMLElement): HTMLElement | null {
  const a = document.activeElement;
  return a instanceof HTMLElement && root.contains(a) && a.getClientRects().length > 0 ? a : null;
}

/*
 * Curseur du volume à la télécommande : il ne garde plus gauche / droite d'office (on ne pouvait plus en ressortir vers
 * la gauche). Focalisé, il se traverse comme un bouton ; OK passe en réglage (← → changent le volume), puis OK, Retour,
 * haut ou bas valident et rendent les flèches à la navigation. Marqué par data-tv-edit (style dans player-ui.css).
 */
const isVolume = (a: Element | null): a is HTMLInputElement => a instanceof HTMLInputElement && a.matches('[data-pvol]');
export const isVolumeEditing = (a: Element | null): boolean => isVolume(a) && a.dataset.tvEdit === '1';
export function setVolumeEditing(a: HTMLInputElement, on: boolean): void {
  if (on) a.dataset.tvEdit = '1';
  else delete a.dataset.tvEdit;
}
const BACK_KEYS = new Set(['Escape', 'Backspace', 'BrowserBack', 'GoBack']);

/** Touche sur le curseur du volume : true / false comme playerRemoteKey, undefined si ce n'est pas son affaire. */
function volumeKey(a: HTMLElement | null, key: string): boolean | undefined {
  if (!isVolume(a)) return undefined;
  const editing = isVolumeEditing(a);
  if (key === 'Enter') { setVolumeEditing(a, !editing); return true; }
  if (!editing) return undefined;
  if (key === 'ArrowLeft' || key === 'ArrowRight') return false; // le curseur règle lui-même la valeur
  if (BACK_KEYS.has(key)) { setVolumeEditing(a, false); return true; }
  setVolumeEditing(a, false); // haut / bas : on valide et la flèche part au voisin
  return undefined;
}

/** Flèche, interface visible : bouton voisin (le curseur du volume en réglage garde gauche / droite, voir volumeKey). */
function moveInPlayer(root: HTMLElement, key: string): boolean {
  const a = focusedIn(root);
  if (!a) { focusPlayerMain(root); return true; }
  const dir = DIRS[key];
  if (dir) spatialMove(dir);
  return true;
}

/**
 * Touche de télécommande sur le lecteur : true si traitée, false pour la laisser au champ (curseur du volume),
 * null pour la suite du clavier du lecteur (Échap, raccourcis). `wasHidden` : interface masquée avant la touche.
 */
export function playerRemoteKey(...[root, e, wasHidden, zap]: [root: HTMLElement | null, e: KeyboardEvent, wasHidden: boolean, zap: (delta: number) => void]): boolean | null {
  if (!root || e.ctrlKey || e.metaKey || e.altKey) return null;
  if (!wasHidden) {
    const v = volumeKey(focusedIn(root), e.key);
    if (v !== undefined) return v;
  }
  const ra = tvRemoteAction(e.key, wasHidden);
  if (ra === 'prev' || ra === 'next') { zap(ra === 'prev' ? -1 : 1); return true; }
  if (ra === 'wake') {
    if (!focusedIn(root)) focusPlayerMain(root);
    return true;
  }
  return ra === 'move' ? moveInPlayer(root, e.key) : null;
}
