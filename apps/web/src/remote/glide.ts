/* Défilement doux qui se laisse rattraper :
 * - Sur TV (data-device="tv"), les rangées horizontales (.row, .cast-row, .vid-row, .f-posters, .wk-track) glissent par
 *   transform: translate3d(-Xpx, 0, 0) sur le compositeur GPU (ancrage fixe à gauche façon Netflix, zéro scrollLeft ni
 *   évènement scroll).
 * - Pour la page (vertical) et les autres zones : ressort amorti (amortissement critique) dans rAF, borne `max` calculée
 *   une seule fois au départ (pas de lecture de layout juste après écriture à 60 Hz). Mouvements réduits : saut direct. */

type Axis = 'left' | 'top';
interface Run { target: number; pos: number; v: number; raf: number; last: number; bounded: boolean }

/** Raideur du ressort (rad/s) : la cible est atteinte en ~0,4 s, sans la dépasser. */
const OMEGA = 13;
/** Sans image depuis ce délai, une animation est tenue pour arrêtée. */
const STALE_MS = 250;
/** Rangées horizontales animées par translate3d sur TV. */
const TV_RAIL_SEL = '.row, .cast-row, .vid-row, .f-posters, .wk-track';
const RAIL_TRANSITION = 'transform 220ms cubic-bezier(0.2, 0, 0, 1)';
const runs = new WeakMap<Element, Partial<Record<Axis, Run>>>();

let cachedMqFn: typeof window.matchMedia | undefined;
let cachedMq: MediaQueryList | null = null;

function reduced(): boolean {
  const fn = typeof matchMedia === 'function' ? matchMedia : undefined;
  if (!fn) return false;
  if (fn !== cachedMqFn) {
    cachedMqFn = fn;
    cachedMq = fn('(prefers-reduced-motion: reduce)');
  }
  return !!cachedMq?.matches;
}

const isTv = (): boolean => typeof document !== 'undefined' && document.documentElement.dataset.device === 'tv';
const isTvGpuRail = (el: Element): el is HTMLElement => isTv() && el instanceof HTMLElement && el.matches(TV_RAIL_SEL);

const read = (el: Element, axis: Axis): number => (axis === 'top' ? el.scrollTop : el.scrollLeft);
function write(el: Element, axis: Axis, v: number): void {
  if (axis === 'top') el.scrollTop = v;
  else el.scrollLeft = v;
}

function maxScrollOf(el: Element, axis: Axis): number {
  return axis === 'top' ? Math.max(0, el.scrollHeight - el.clientHeight) : Math.max(0, el.scrollWidth - el.clientWidth);
}

/** Prépare une rangée TV pour le glissement GPU translate3d (parent rogné sur X sans couper l'anneau de focus sur Y). */
function prepareTvRail(el: HTMLElement): void {
  if (el.dataset.tvRailPrep === '1') return;
  el.dataset.tvRailPrep = '1';
  // Les deux axes : overflow-y: hidden (feuille de style) faisait calculer « visible » en « auto » sur X, la rangée restait
  // une boîte de défilement qui partait avec le translate3d et rognait les cartes.
  el.style.overflow = 'visible';
  // Pas de « contain: paint » sur une rangée glissée : il rogne sur la boîte de la rangée, qui part avec le translate3d.
  // Les cartes au-delà de sa largeur d'origine disparaissaient (rangée vide ou coupée net sur grand écran).
  el.style.contain = 'layout style';
  const parent = el.parentElement;
  if (parent && parent !== document.body && parent !== document.documentElement) {
    // La rangée déborde du parent de sa réserve d'anneau (--ring-room, marge négative). overflow-x: clip est obligatoire :
    // un simple clip-path ne retire pas le contenu glissé de la zone défilable, la page entière défilait alors de côté
    // (menu et textes coupés à gauche, rangées coupées à droite). Pour garder l'anneau de focus de la carte du bord, le
    // parent est élargi de cette réserve (marge négative + padding égal) : son contenu ne bouge pas, sa zone de rognage
    // couvre la rangée entière. Une seule lecture de géométrie par rangée.
    const pr = parent.getBoundingClientRect();
    const rr = el.getBoundingClientRect();
    const cs = getComputedStyle(parent);
    const l = Math.max(0, Math.round(pr.left - rr.left));
    const r = Math.max(0, Math.round(rr.right - pr.right));
    if (l) { parent.style.marginLeft = (parseFloat(cs.marginLeft) - l) + 'px'; parent.style.paddingLeft = (parseFloat(cs.paddingLeft) + l) + 'px'; }
    if (r) { parent.style.marginRight = (parseFloat(cs.marginRight) - r) + 'px'; parent.style.paddingRight = (parseFloat(cs.paddingRight) + r) + 'px'; }
    parent.style.overflowX = 'clip';
  }
}

/** Glisse une rangée TV par transform: translate3d sur le compositeur GPU (zéro scrollLeft). */
export function setTvRailX(el: HTMLElement, value: number, instant = false): number {
  prepareTvRail(el);
  const viewW = Math.min(el.clientWidth || innerWidth, el.parentElement?.clientWidth || innerWidth);
  const rawMax = Math.max(0, el.scrollWidth - viewW);
  const clamped = Math.round(Math.max(0, rawMax > 0 ? Math.min(rawMax, value) : value));
  const sign = document.documentElement.dir === 'rtl' ? 1 : -1;
  el.dataset.railX = String(clamped);
  el.style.transition = instant || reduced() ? 'none' : RAIL_TRANSITION;
  el.style.transform = clamped === 0 ? 'translate3d(0px, 0, 0)' : 'translate3d(' + (sign * clamped) + 'px, 0, 0)';
  if (el.scrollLeft !== 0) el.scrollLeft = 0;
  return clamped;
}

/** Un pas du ressort amorti (Euler semi-implicite, pas borné à 32 ms). Fonction pure, testée. */
export function springStep(s: { pos: number; v: number }, target: number, dtMs: number): { pos: number; v: number } {
  const dt = Math.min(Math.max(dtMs, 0), 32) / 1000;
  const v = s.v + (OMEGA * OMEGA * (target - s.pos) - 2 * OMEGA * s.v) * dt;
  return { pos: s.pos + v * dt, v };
}

/** Fait glisser le défilement de `el` (la page : document.scrollingElement) vers `value` sur un axe. */
export function glideTo(el: Element, axis: Axis, value: number): void {
  if (axis === 'left' && isTvGpuRail(el)) {
    setTvRailX(el, value, false);
    return;
  }
  const all = runs.get(el) ?? {};
  runs.set(el, all);
  const run = all[axis];
  const rawMax = maxScrollOf(el, axis);
  const bounded = rawMax > 0;
  const target = bounded ? Math.max(0, Math.min(rawMax, value)) : Math.max(0, value);
  if (reduced()) {
    if (run) cancelAnimationFrame(run.raf);
    delete all[axis];
    write(el, axis, target);
    return;
  }
  // Déjà en route : seule la cible change, la vitesse reste. Animation figée (onglet caché, images suspendues) : relancée.
  if (run && performance.now() - run.last < STALE_MS) { run.target = target; run.bounded = bounded; return; }
  if (run) cancelAnimationFrame(run.raf);
  const r: Run = { target, pos: read(el, axis), v: 0, raf: 0, last: performance.now(), bounded };
  all[axis] = r;
  const stop = (): void => { delete all[axis]; };
  const frame = (now: number): void => {
    if (all[axis] !== r) return; // remplacée par une animation relancée
    // Défilement venu d'ailleurs (molette, doigt) : on repart de là où est la page.
    const cur = read(el, axis);
    if (Math.abs(cur - r.pos) > 2) { r.pos = cur; r.v = 0; }
    const next = springStep(r, r.target, now - r.last);
    r.last = now;
    r.pos = next.pos;
    r.v = next.v;
    if (Math.abs(r.target - r.pos) < 0.5 && Math.abs(r.v) < 5) { write(el, axis, r.target); stop(); return; }
    write(el, axis, r.pos);
    // Borne inconnue (boîte simulée en test sans scrollHeight) : contrôle du bord atteint ; sinon zéro lecture post-écriture.
    if (!r.bounded && Math.abs(read(el, axis) - r.pos) > 2) { stop(); return; }
    r.raf = requestAnimationFrame(frame);
  };
  r.raf = requestAnimationFrame(frame);
}
