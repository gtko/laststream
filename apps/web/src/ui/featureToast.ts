/* Annonce « Badge débloqué » (façon succès Steam) : une à la fois, quelques secondes, en bas à droite. Un clic ouvre le
 * tableau des fonctions (#/fonctions). Chargé à la demande au premier déblocage (voir featureTrack.ts). */
import '../styles/featureToast.css';
import type { FeatureId } from '../data/featuresCore';
import { t as tr } from '../i18n';
import { featureInfo } from './featureCatalog';
import { esc } from './util';

export const TOAST_MS = 5000;
const queue: FeatureId[] = [];
let showing = false;

function next(): void {
  const id = queue.shift();
  if (!id) { showing = false; return; }
  showing = true;
  const f = featureInfo(id);
  const a = document.createElement('a');
  a.className = 'feat-toast';
  a.href = '#/fonctions';
  a.setAttribute('role', 'status');
  // eslint-disable-next-line laststream/no-html-sink -- gabarit fixe, titre échappé par esc
  a.innerHTML = '<span class="feat-toast-badge" aria-hidden="true">' + f.icon + '</span><span class="feat-toast-txt"><span class="feat-toast-k">' +
    tr('Badge débloqué') + '</span><span class="feat-toast-t">' + esc(f.title) + '</span></span>';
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
