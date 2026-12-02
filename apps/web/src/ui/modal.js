/* Port du prototype (voir tools/port-prototype.mjs). */
import { getDetail } from './catalog.js';
import { modal, modalBody, modalBox, modalClose, toast } from './dom.js';
import { heroVideoSync } from './heroVideo.js';
import { closeHover } from './hover.js';
import { noCaptions, stopPreview, ytSrc } from './preview.js';
import { guardAmbient, hideTrailerButtons } from './trailerFallback.js';
import { state } from './state.js';
import { esc } from './util.js';
import { pushLayer } from './backStack.js';
import { t as tr } from '../i18n';

let stopGuard = null;
/** Entrée d'historique de la fenêtre ouverte : le retour du téléphone la ferme (LAST-499). */
let releaseBack = null;

export async function openTrailer(it, opener) {
  const d = await getDetail(it);
  if (!d || !d.trailer) { toast(tr('Bande-annonce indisponible')); return; }
  openVideo(d.trailer, tr('Bande-annonce : {name}', { name: it.name }), opener, d.trailerVO, d, it.key);
}

/**
 * Détail (ou fiche) dont la bande-annonce principale est cette vidéo : sert de repli si elle est indisponible. Une vidéo
 * « Bonus » n'a pas de repli (elle est seulement mémorisée en échec).
 */
function ownerOf(key) {
  const has = (d) => !!d && Array.isArray(d.trailers) && d.trailer === key;
  if (has(state.model)) return state.model;
  for (const d of state.details.values()) if (has(d)) return d;
  return null;
}

/**
 * Lecteur avec son, sans sous-titres imposés (`_vo` n'est plus lu). `d` : détail du
 * titre (sinon retrouvé d'après la clé) ; si YouTube refuse la vidéo, la candidate suivante est lancée, et à défaut la
 * fenêtre se ferme. `titleKey` : clé du titre, dont les boutons « Bande-annonce » partent quand plus rien n'est lisible.
 */
export function openVideo(key, title, opener, _vo = false, d = /** @type {any} */ (null), titleKey = '') {
  // Jamais de sous-titres imposés, même en VO (LAST-1716) : la personne peut toujours les activer avec les commandes.
  const srcOf = (k) => ytSrc(k, 'autoplay=1&rel=0&modestbranding=1&playsinline=1&cc_load_policy=0&enablejsapi=1&origin=' +
    encodeURIComponent(location.origin));
  if (stopGuard) { stopGuard(); stopGuard = null; }
  openModal(
    '<h2 id="modal-title" class="sr-only">' + esc(title) + '</h2>' +
    '<div class="video"><iframe src="' + esc(srcOf(key)) + '" title="' + esc(title) +
    '" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>',
    opener, '');
  const iframe = modalBody.querySelector('iframe');
  if (!iframe) return;
  const unCaps = noCaptions(iframe, true);
  const owner = d || ownerOf(key);
  const tried = [key];
  const unguard = guardAmbient(iframe, owner, key, {
    srcFor: srcOf,
    onSwap: (next) => { tried.push(next.key); },
    onExhausted: () => {
      hideTrailerButtons(document.body, tried);
      // jsdom n'a pas `CSS.escape` : échappement des guillemets et barres obliques inverses pour le sélecteur d'attribut.
      if (titleKey) document.querySelectorAll('[data-trailer="' + String(titleKey).replace(/["\\]/g, '\\$&') + '"]').forEach((b) => b.remove());
      closeModal();
      if (!document.activeElement || document.activeElement === document.body) document.body.focus({ preventScroll: true });
      toast(tr('Bande-annonce indisponible'));
    },
  });
  stopGuard = () => { unguard(); unCaps(); };
}

export function openModal(html, opener, cls) {
  stopPreview();
  closeHover();
  if (modal.hidden) {
    state.modalFocus = opener || document.activeElement;
    releaseBack = pushLayer(() => closeModal());
  }
  modalBox.className = 'modal' + (cls ? ' ' + cls : '');
  modalBody.innerHTML = html;
  modal.hidden = false;
  document.body.classList.add('modal-open');
  heroVideoSync();
  modalClose.focus();
}

export function closeModal(silent) {
  if (modal.hidden) return;
  modal.hidden = true;
  if (releaseBack) { releaseBack(); releaseBack = null; }
  if (stopGuard) { stopGuard(); stopGuard = null; }
  modalBody.innerHTML = ''; // arrête la lecture de l'iframe
  document.body.classList.remove('modal-open');
  const t = state.modalFocus;
  state.modalFocus = null;
  heroVideoSync();
  if (!silent && t && t.isConnected) t.focus();
}

export function focusables() {
  return Array.from(modal.querySelectorAll('button:not([disabled]), a[href], iframe, [tabindex]:not([tabindex="-1"])'));
}
