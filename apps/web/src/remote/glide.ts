/* Défilement doux qui se laisse rattraper : un ressort amorti (amortissement critique) tire la position vers sa cible.
 * Une nouvelle cible en cours de route (touche maintenue, un pas toutes les 110 ms) garde la vitesse acquise : le
 * mouvement reste continu, au lieu de relancer une animation du navigateur depuis l'arrêt à chaque pas (saccades en
 * montant ou en descendant d'une traite). Mouvements réduits (réglage du système) : saut direct. */

type Axis = 'left' | 'top';
interface Run { target: number; pos: number; v: number; raf: number; last: number }

/** Raideur du ressort (rad/s) : la cible est atteinte en ~0,4 s, sans la dépasser. */
const OMEGA = 13;
/** Sans image depuis ce délai, une animation est tenue pour arrêtée. */
const STALE_MS = 250;
const runs = new WeakMap<Element, Partial<Record<Axis, Run>>>();

const reduced = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const read = (el: Element, axis: Axis): number => (axis === 'top' ? el.scrollTop : el.scrollLeft);
function write(el: Element, axis: Axis, v: number): void {
  if (axis === 'top') el.scrollTop = v;
  else el.scrollLeft = v;
}

/** Un pas du ressort amorti (Euler semi-implicite, pas borné à 32 ms). Fonction pure, testée. */
export function springStep(s: { pos: number; v: number }, target: number, dtMs: number): { pos: number; v: number } {
  const dt = Math.min(Math.max(dtMs, 0), 32) / 1000;
  const v = s.v + (OMEGA * OMEGA * (target - s.pos) - 2 * OMEGA * s.v) * dt;
  return { pos: s.pos + v * dt, v };
}

/** Fait glisser le défilement de `el` (la page : document.scrollingElement) vers `value` sur un axe. */
export function glideTo(el: Element, axis: Axis, value: number): void {
  const all = runs.get(el) ?? {};
  runs.set(el, all);
  const run = all[axis];
  if (reduced()) {
    if (run) cancelAnimationFrame(run.raf);
    delete all[axis];
    write(el, axis, value);
    return;
  }
  // Déjà en route : seule la cible change, la vitesse reste. Animation figée (onglet caché, images suspendues) : relancée.
  if (run && performance.now() - run.last < STALE_MS) { run.target = value; return; }
  if (run) cancelAnimationFrame(run.raf);
  const r: Run = { target: value, pos: read(el, axis), v: 0, raf: 0, last: performance.now() };
  all[axis] = r;
  const stop = (): void => { delete all[axis]; };
  const frame = (now: number): void => {
    if (all[axis] !== r) return; // remplacée par une animation relancée
    // Défilement venu d'ailleurs (molette, doigt) : on repart de là où est la page.
    if (Math.abs(read(el, axis) - r.pos) > 2) { r.pos = read(el, axis); r.v = 0; }
    const next = springStep(r, r.target, now - r.last);
    r.last = now;
    r.pos = next.pos;
    r.v = next.v;
    if (Math.abs(r.target - r.pos) < 0.5 && Math.abs(r.v) < 5) { write(el, axis, r.target); stop(); return; }
    write(el, axis, r.pos);
    // Bord atteint (la page ne peut aller plus loin) : arrêt.
    if (Math.abs(read(el, axis) - r.pos) > 2) { stop(); return; }
    r.raf = requestAnimationFrame(frame);
  };
  r.raf = requestAnimationFrame(frame);
}
