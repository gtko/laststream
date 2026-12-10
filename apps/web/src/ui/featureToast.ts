/* Annonce « Badge débloqué » (façon succès Steam) : une à la fois, quelques secondes, en bas à droite, avec un petit feu
 * d'artifice qui monte du bas de l'écran et éclate derrière l'annonce (CSS seul, coupé si l'animation est réduite).
 * Un clic ouvre le tableau des fonctions (#/fonctions). Chargé à la demande au premier déblocage (voir featureTrack.ts). */
import '../styles/featureToast.css';
import { FEATURE_IDS, progressOf, type FeatureId } from '../data/featuresCore';
import { readBadges } from '../data/badgesStore';
import { t as tr } from '../i18n';
import { featureAvailable, featureInfo } from './featureCatalog';
import { esc } from './util';

export const TOAST_MS = 6000;
/** Gerbes du feu d'artifice : position (% de la largeur de l'annonce), hauteur de l'éclat (px), retard (s). */
const BURSTS: ReadonlyArray<readonly [number, number, number]> = [[18, 70, 0], [62, 104, 0.35], [88, 56, 0.7]];
/** Étincelles par gerbe. */
const SPARKS = 14;
const queue: FeatureId[] = [];
let showing = false;

/** Une gerbe : la fusée qui monte, puis les étincelles en cercle (angle et portée en variables CSS). */
function burstHTML([x, h, delay]: readonly [number, number, number], n: number): string {
  let sparks = '';
  for (let i = 0; i < SPARKS; i++) {
    const reach = 34 + ((i * 7 + n * 5) % 4) * 8;
    sparks += '<i style="--a:' + Math.round((360 / SPARKS) * i + n * 11) + 'deg;--r:' + reach + 'px"></i>';
  }
  return '<span class="feat-fw-b feat-fw-' + n + '" style="--x:' + x + '%;--h:' + h + 'px;--t:' + delay + 's"><b></b>' + sparks + '</span>';
}

/** Feu d'artifice décoratif, derrière l'annonce. */
export function fireworksHTML(): string {
  return '<span class="feat-fw" aria-hidden="true">' + BURSTS.map(burstHTML).join('') + '</span>';
}

/** Contenu de l'annonce : badge, « Badge débloqué », nom de la fonction et avancement du tableau. */
export function toastHTML(id: FeatureId): string {
  const f = featureInfo(id);
  const p = progressOf(readBadges(), FEATURE_IDS.filter(featureAvailable));
  return fireworksHTML() +
    '<span class="feat-toast-badge" aria-hidden="true">' + f.icon + '</span><span class="feat-toast-txt"><span class="feat-toast-k">' +
    tr('Badge débloqué') + '</span><span class="feat-toast-t">' + esc(f.title) + '</span><span class="feat-toast-p">' +
    esc(tr('{n} sur {total} · Voir mes badges', { n: p.done, total: p.total })) + '</span></span>';
}

function next(): void {
  const id = queue.shift();
  if (!id) { showing = false; return; }
  showing = true;
  const a = document.createElement('a');
  a.className = 'feat-toast';
  a.href = '#/fonctions';
  a.setAttribute('role', 'status');
  // eslint-disable-next-line laststream/no-html-sink -- gabarit fixe, titre échappé par esc
  a.innerHTML = toastHTML(id);
  document.body.appendChild(a);
  requestAnimationFrame(() => a.classList.add('is-in'));
  setTimeout(() => {
    a.classList.remove('is-in');
    setTimeout(() => { a.remove(); next(); }, 400);
  }, TOAST_MS);
}

/** Annonce un badge (mis en file s'il y en a déjà un à l'écran). */
export function showBadgeToast(id: FeatureId): void {
  queue.push(id);
  if (!showing) next();
}
