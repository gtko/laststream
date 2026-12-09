/* Pavé tactile du téléphone télécommande : un seul grand carré sous le pouce, qui marche des deux façons.
 * - Toucher : le bord du pavé vaut une flèche (haut, bas, gauche, droite), le centre vaut OK. Garder le doigt sur un bord
 *   répète la flèche, comme une touche de télécommande maintenue.
 * - Glisser : chaque tranche de glissé (STEP px) déplace d'un cran dans le sens du geste, sans lever le doigt ; on parcourt
 *   une rangée entière d'un seul geste.
 * Les décisions (zone touchée, sens du glissé) sont des fonctions pures, testées ; attachTouchpad ne fait que les brancher. */

export type Dir = 'up' | 'down' | 'left' | 'right';
export type PadAction = Dir | 'ok';

/** Rayon du centre « OK », en part de la demi-largeur du pavé (le rond du milieu est dessiné à cette taille). */
export const OK_RADIUS = 0.42;
/** Distance de glissé qui vaut un cran. */
export const STEP = 34;
/** Glissé minimal pour qu'un toucher ne soit plus un simple appui (petit tremblement du doigt toléré). */
const SLOP = 12;
/** Appui long sur un bord : délai avant la répétition, puis cadence. */
export const REPEAT_DELAY = 380;
export const REPEAT_EVERY = 110;

/** Zone touchée, d'après la position normalisée depuis le centre du pavé (-1 à 1 sur chaque axe). */
export function zoneAt(nx: number, ny: number): PadAction {
  if (Math.max(Math.abs(nx), Math.abs(ny)) < OK_RADIUS) return 'ok';
  if (Math.abs(nx) > Math.abs(ny)) return nx > 0 ? 'right' : 'left';
  return ny > 0 ? 'down' : 'up';
}

/** Sens d'un glissé (axe dominant), ou null tant qu'il reste sous `min`. */
export function swipeDir(dx: number, dy: number, min = STEP): Dir | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < min) return null;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'down' : 'up';
}

/** Point de départ du prochain cran : l'origine avance d'un cran dans le sens joué, l'autre axe est recalé sur le doigt. */
export function advance(origin: { x: number; y: number }, at: { x: number; y: number }, dir: Dir): { x: number; y: number } {
  if (dir === 'left' || dir === 'right') return { x: origin.x + (dir === 'right' ? STEP : -STEP), y: at.y };
  return { x: at.x, y: origin.y + (dir === 'down' ? STEP : -STEP) };
}

interface Press { id: number; x: number; y: number; origin: { x: number; y: number }; swiped: boolean; repeated: boolean; zone: PadAction }

/**
 * Branche le pavé : `act` reçoit chaque flèche ou OK. Les boutons du pavé (flèches et OK, pour le clavier et les lecteurs
 * d'écran) gardent leur clic ; un clic qui suit un toucher déjà traité ici est ignoré. Rend la fonction de débranchement.
 */
export function attachTouchpad(pad: HTMLElement, act: (a: PadAction, repeat: boolean) => void): () => void {
  let press: Press | null = null;
  let holdTimer = 0;
  let lastPointerUp = 0;

  const stopHold = (): void => { clearTimeout(holdTimer); clearInterval(holdTimer); holdTimer = 0; };
  const show = (zone: PadAction | null): void => { if (zone) pad.dataset.press = zone; else delete pad.dataset.press; };

  const down = (e: PointerEvent): void => {
    if (press || e.button > 0) return;
    const r = pad.getBoundingClientRect();
    const zone = zoneAt(((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1, ((e.clientY - r.top) / Math.max(1, r.height)) * 2 - 1);
    const p: Press = { id: e.pointerId, x: e.clientX, y: e.clientY, origin: { x: e.clientX, y: e.clientY }, swiped: false, repeated: false, zone };
    press = p;
    try { pad.setPointerCapture(e.pointerId); } catch (_) { /* pointeur déjà relâché */ }
    show(zone);
    if (zone !== 'ok') {
      holdTimer = window.setTimeout(() => {
        p.repeated = true;
        act(zone, true);
        holdTimer = window.setInterval(() => act(zone, true), REPEAT_EVERY);
      }, REPEAT_DELAY);
    }
  };

  const move = (e: PointerEvent): void => {
    if (!press || e.pointerId !== press.id) return;
    const at = { x: e.clientX, y: e.clientY };
    if (!press.swiped && swipeDir(at.x - press.x, at.y - press.y, SLOP) === null) return;
    if (!press.swiped) { press.swiped = true; stopHold(); show(null); }
    const dir = swipeDir(at.x - press.origin.x, at.y - press.origin.y);
    if (!dir) return;
    press.origin = advance(press.origin, at, dir);
    act(dir, false);
  };

  const up = (e: PointerEvent, cancelled: boolean): void => {
    if (!press || e.pointerId !== press.id) return;
    const p = press;
    press = null;
    stopHold();
    show(null);
    lastPointerUp = Date.now();
    if (!cancelled && !p.swiped && !p.repeated) act(p.zone, false);
  };

  const click = (e: MouseEvent): void => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-pad-key]') : null;
    if (!b || Date.now() - lastPointerUp < 600) return;
    act(b.dataset.padKey as PadAction, false);
  };

  const onUp = (e: PointerEvent): void => up(e, false);
  const onCancel = (e: PointerEvent): void => up(e, true);
  pad.addEventListener('pointerdown', down);
  pad.addEventListener('pointermove', move);
  pad.addEventListener('pointerup', onUp);
  pad.addEventListener('pointercancel', onCancel);
  pad.addEventListener('click', click);
  return () => {
    stopHold();
    pad.removeEventListener('pointerdown', down);
    pad.removeEventListener('pointermove', move);
    pad.removeEventListener('pointerup', onUp);
    pad.removeEventListener('pointercancel', onCancel);
    pad.removeEventListener('click', click);
  };
}
