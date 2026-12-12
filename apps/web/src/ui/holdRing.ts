/* Contour qui se remplit pendant un appui maintenu (variante A, choisie par gregoire le 2026-12-12) : OK maintenu à la
 * télécommande (ui/tvHold.ts), appui long au doigt (ui/ctxmenu.ts). Le menu s'ouvre quand le tour est complet ; lâcher
 * avant garde l'action normale. Tracé en SVG (trait pointillé animé), sans @property ni masque : les vieilles TV LG
 * (Chromium 68) l'affichent aussi. Styles en ligne : le module est dans le démarrage, sans feuille à charger.
 * Le contour n'apparaît qu'après RING_DELAY_MS d'appui : un toucher ou un OK bref (≈ 100 ms) ne fait plus clignoter de cercle
 * blanc puis orange (gregoire, 2026-12-12). Il se remplit ensuite sur le temps restant : le menu s'ouvre toujours au même moment. */

const SVG = 'http://www.w3.org/2000/svg';
/** Écart entre la carte et le contour, épaisseur du trait (px). */
const GAP = 5;
const STROKE = 4;

/** Appui minimal avant d'afficher le contour (ms) : au-delà d'un toucher ou d'un clic bref. Exporté pour les tests. */
export const RING_DELAY_MS = 200;

let ring: SVGSVGElement | null = null;
let pending: ReturnType<typeof setTimeout> | undefined;

/** Longueur d'un rectangle arrondi : côtés droits + quatre quarts de cercle. Exportée pour les tests. */
export function roundRectLength(w: number, h: number, r: number): number {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  return 2 * (w + h) - (8 - 2 * Math.PI) * rr;
}

function rect(w: number, h: number, rx: number, stroke: string): SVGRectElement {
  const el = document.createElementNS(SVG, 'rect');
  el.setAttribute('x', String(STROKE / 2));
  el.setAttribute('y', String(STROKE / 2));
  el.setAttribute('width', String(w));
  el.setAttribute('height', String(h));
  el.setAttribute('rx', String(rx));
  el.setAttribute('fill', 'none');
  el.setAttribute('stroke', stroke);
  el.setAttribute('stroke-width', String(STROKE));
  return el;
}

/** Pose le contour autour de `el` après RING_DELAY_MS d'appui ; il est plein au bout de `ms` (comptés depuis l'appui). */
export function showHoldRing(el: Element, ms: number): void {
  hideHoldRing();
  const delay = Math.min(RING_DELAY_MS, ms);
  pending = setTimeout(() => { pending = undefined; draw(el, ms - delay); }, delay);
}

function draw(el: Element, ms: number): void {
  if (!el.isConnected || ms <= 0) return;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const w = r.width + GAP * 2;
  const h = r.height + GAP * 2;
  const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
  const rx = Math.min(radius + GAP, w / 2, h / 2);
  const len = roundRectLength(w, h, rx);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'hold-ring');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', String(w + STROKE));
  svg.setAttribute('height', String(h + STROKE));
  svg.style.cssText = 'position:fixed;left:' + (r.left - GAP - STROKE / 2) + 'px;top:' + (r.top - GAP - STROKE / 2) +
    'px;z-index:390;pointer-events:none;overflow:visible';
  svg.appendChild(rect(w, h, rx, 'rgba(255,255,255,0.22)'));
  const bar = rect(w, h, rx, 'var(--accent, #ff5a36)');
  bar.setAttribute('stroke-linecap', 'round');
  bar.style.strokeDasharray = String(len);
  bar.style.strokeDashoffset = String(len);
  bar.style.transition = 'stroke-dashoffset ' + ms + 'ms linear';
  svg.appendChild(bar);
  document.body.appendChild(svg);
  ring = svg;
  // Deux images : la position de départ est peinte avant la transition.
  requestAnimationFrame(() => requestAnimationFrame(() => { if (ring === svg) bar.style.strokeDashoffset = '0'; }));
}

export function hideHoldRing(): void {
  clearTimeout(pending);
  pending = undefined;
  if (ring) ring.remove();
  ring = null;
}
