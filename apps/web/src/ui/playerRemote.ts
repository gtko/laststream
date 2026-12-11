/* Lecteur à la télécommande (mode TV : Android TV, TV LG, interface TV forcée sur un ordinateur).
 *
 * Avant : les flèches réglaient toujours la position (gauche / droite) et le volume (haut / bas), même avec un bouton du
 * lecteur sélectionné. Impossible d'atteindre « Audio et sous-titres », « Épisodes » ou « Sources » sans souris.
 * Maintenant, comme sur les applications de TV :
 * - commandes masquées : OK met en pause (ou relance) et affiche les commandes ; une flèche les affiche seulement,
 *   sélection sur Lecture / pause ;
 * - commandes affichées : les flèches passent d'un bouton à l'autre (barre du haut, barre de progression, barre du bas) et
 *   OK active le bouton ; pour avancer ou reculer, on va sur la barre de progression, où gauche / droite font ±10 s ;
 * - Retour referme le panneau ouvert, puis masque les commandes, puis seulement quitte le lecteur.
 * Le volume reste celui de la TV (touches volume de la télécommande). */

import { pickNext, type Box, type Dir } from '../remote/spatial';

type TvFocus = 'none' | 'seek' | 'control';

type TvAction =
  | { type: 'seek'; by: number; reveal: boolean }
  | { type: 'reveal' }
  | { type: 'toggle-play'; reveal: boolean }
  | { type: 'move'; dir: Dir };

const DIRS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

/**
 * Touche de la télécommande dans le lecteur (sans panneau ouvert). `null` : la touche suit le chemin habituel (OK sur un
 * bouton sélectionné, touches média, Retour…). Fonction pure, testée.
 */
export function tvPlayerKey(key: string, ctx: { uiShown: boolean; focus: TvFocus; pending?: boolean }, step: number): TvAction | null {
  const ok = key === 'Enter' || key === 'Select';
  const dir = DIRS[key];
  if (!ok && !dir) return null;
  // Carte qui attend une réponse (reprise, erreur) sans sélection : la première touche la sélectionne, sans rien lancer.
  if (ctx.pending && ctx.focus === 'none') return { type: 'reveal' };
  // Commandes masquées ou rien de sélectionné : comme sur la barre de progression.
  const free = !ctx.uiShown || ctx.focus !== 'control';
  if (ok) return free ? { type: 'toggle-play', reveal: true } : null; // bouton sélectionné : le navigateur le « clique »
  return free ? freeArrow(dir as Dir, step, ctx.focus === 'seek') : { type: 'move', dir: dir as Dir };
}

/**
 * Flèche sans bouton sélectionné : elle affiche seulement les commandes (comme Netflix, on ne recule ni n'avance par
 * erreur). Sur la barre de progression, gauche / droite reculent ou avancent ; haut / bas changent de ligne.
 */
function freeArrow(dir: Dir, step: number, onSeek: boolean): TvAction {
  if (!onSeek) return { type: 'reveal' };
  if (dir === 'left' || dir === 'right') return { type: 'seek', by: dir === 'left' ? -step : step, reveal: true };
  return { type: 'move', dir };
}

/**
 * Étape du bouton Retour dans le lecteur en mode TV : panneau ouvert → le fermer ; commandes affichées → les masquer ;
 * sinon quitter le lecteur. Fonction pure, testée.
 */
export function tvBackStep(ctx: { panelOpen: boolean; uiShown: boolean }): 'panel' | 'hide' | 'leave' {
  if (ctx.panelOpen) return 'panel';
  if (ctx.uiShown) return 'hide';
  return 'leave';
}

export const isTvMode = (): boolean => typeof document !== 'undefined' && document.documentElement.dataset.device === 'tv';

/** Commandes du lecteur qu'on parcourt à la télécommande : barre du haut, progression, barre du bas, cartes (passer l'intro…). */
const CONTROLS = '.lp-top button, .lp-seek, .lp-bottom button, .lp-skip, .lp-skipno, .lp-next button, .lp-endrow button, .lp-resume button, .lp-error button, .lp-watchchip button';
/** Cartes qui attendent une réponse : la sélection y va d'abord (reprise, erreur, épisode suivant, passer l'intro). */
const PRIORITY = ['.lp-resume button', '.lp-error button', '.lp-next button', '.lp-endrow button', '.lp-skip'];

const box = (el: Element): Box => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; };

function shown(el: HTMLElement): boolean {
  if (el.closest('[hidden], [inert], .lp-center') || (el as HTMLButtonElement).disabled) return false;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  const cs = getComputedStyle(el);
  return cs.display !== 'none' && cs.visibility !== 'hidden';
}

/** Commandes atteignables, dans l'ordre de la page. */
function tvControls(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(CONTROLS)].filter(shown);
}

/** Où est la sélection dans le lecteur. */
export function tvFocusOf(root: HTMLElement): TvFocus {
  const a = document.activeElement;
  if (!(a instanceof HTMLElement) || !root.contains(a)) return 'none';
  if (a.matches('.lp-seek')) return 'seek';
  return a.matches(CONTROLS) && shown(a) ? 'control' : 'none';
}

const focusVisible = (el: HTMLElement): void => el.focus({ preventScroll: true, focusVisible: true } as FocusOptions);

/** Carte qui attend une réponse (reprise, erreur…) affichée. */
export function pendingCard(root: HTMLElement): boolean {
  return [...root.querySelectorAll<HTMLElement>('.lp-resume button, .lp-error button')].some(shown);
}

/** Sélection de départ : une carte qui attend une réponse, sinon Lecture / pause, sinon la première commande. */
export function focusDefault(root: HTMLElement): void {
  const first = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)].find(shown);
  const target = PRIORITY.map(first).find(Boolean) ?? first('.lp-row [data-role="play"]') ?? tvControls(root)[0];
  if (target) focusVisible(target);
}

/** Déplace la sélection vers la commande voisine ; rien au bord. Vrai si la sélection a bougé. */
export function moveTvFocus(root: HTMLElement, dir: Dir): boolean {
  const all = tvControls(root);
  const cur = document.activeElement instanceof HTMLElement ? all.indexOf(document.activeElement) : -1;
  if (cur < 0) { focusDefault(root); return true; }
  // De la barre de progression vers le bas : Lecture / pause, au début de la barre du bas (pas le bouton aligné sur son centre).
  if (dir === 'down' && all[cur]?.matches('.lp-seek')) {
    const play = all.find((el) => el.matches('.lp-row [data-role="play"]'));
    if (play) { focusVisible(play); return true; }
  }
  const from = box(all[cur] as HTMLElement);
  // Gauche / droite restent sur la même ligne (la barre de progression, très large, n'est pas « à droite » d'un bouton).
  const sameLine = (b: Box) => b.top < from.top + from.height && b.top + b.height > from.top;
  const others = all.filter((el, i) => i !== cur && (dir === 'up' || dir === 'down' || sameLine(box(el))));
  const i = pickNext(from, others.map(box), dir);
  if (i < 0) return false;
  focusVisible(others[i] as HTMLElement);
  return true;
}

/** Ce que fait une touche de la télécommande dans le lecteur, une fois choisie par tvPlayerKey. */
export interface TvPlayerOps { ready: boolean; togglePlay(): void; seekBy(by: number): void; wake(): void }

export function runTvAction(root: HTMLElement, action: TvAction, ops: TvPlayerOps): void {
  ops.wake();
  if (action.type === 'move') { moveTvFocus(root, action.dir); return; }
  if (action.type === 'seek') {
    if (ops.ready) ops.seekBy(action.by);
    if (tvFocusOf(root) !== 'seek') root.querySelector<HTMLElement>('.lp-seek')?.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
    return;
  }
  if (action.type === 'toggle-play' && ops.ready) ops.togglePlay();
  if (tvFocusOf(root) === 'none') focusDefault(root);
}
