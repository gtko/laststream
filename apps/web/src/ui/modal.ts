/* Port du prototype (voir tools/port-prototype.mjs). */
import { getDetail } from './catalog';
import { modal, modalBody, modalBox, modalClose, toast } from './dom.js';
import { heroVideoSync } from './heroVideo';
import { closeHover } from './hover';
import { noCaptions, stopPreview, ytSrc } from './preview';
import { guardAmbient, hideTrailerButtons } from './trailerFallback';
import { attachTrailerRemote, tvTrailerParams } from './trailerRemote';
import { state } from './state.js';
import { esc } from './util';
import { pushLayer } from './backStack.js';
import { t as tr } from '../i18n';
import type { Json } from '../data/lt';

const dlg = modal as HTMLElement;
const box = modalBox as HTMLElement;
const body = modalBody as HTMLElement;
const closeBtn = modalClose as HTMLElement;

let stopGuard: (() => void) | null = null;
/** Entrée d'historique de la fenêtre ouverte : le retour du téléphone la ferme (LAST-499). */
let releaseBack: (() => void) | null = null;

export async function openTrailer(it: Json, opener?: Element | null) {
  const d = await getDetail(it);
  if (!d || !d.trailer) { toast(tr('Bande-annonce indisponible')); return; }
  openVideo(d.trailer, tr('Bande-annonce : {name}', { name: it.name }), opener, d.trailerVO, d, it.key);
}

/**
 * Détail (ou fiche) dont la bande-annonce principale est cette vidéo : sert de repli si elle est indisponible. Une vidéo
 * « Bonus » n'a pas de repli (elle est seulement mémorisée en échec).
 */
function ownerOf(key: string) {
  const has = (d: Json) => !!d && Array.isArray(d.trailers) && d.trailer === key;
  if (has(state.model)) return state.model;
  for (const d of state.details.values()) if (has(d)) return d;
  return null;
}

/**
 * Lecteur avec son, sans sous-titres imposés (`_vo` n'est plus lu). `d` : détail du
 * titre (sinon retrouvé d'après la clé) ; si YouTube refuse la vidéo, la candidate suivante est lancée, et à défaut la
 * fenêtre se ferme. `titleKey` : clé du titre, dont les boutons « Bande-annonce » partent quand plus rien n'est lisible.
 */
export function openVideo(...[key, title, opener, _vo = false, d = null, titleKey = '']: [key: string, title: string, opener?: Element | null, _vo?: boolean, d?: Json, titleKey?: string]) {
  // Jamais de sous-titres imposés, même en VO (LAST-1716) : la personne peut toujours les activer avec les commandes.
  const srcOf = (k: string) => ytSrc(k, 'autoplay=1&rel=0&modestbranding=1&playsinline=1&cc_load_policy=0&enablejsapi=1' + tvTrailerParams() + '&origin=' +
    encodeURIComponent(location.origin));
  if (stopGuard) { stopGuard(); stopGuard = null; }
  openModal(
    '<h2 id="modal-title" class="sr-only">' + esc(title) + '</h2>' +
    '<div class="video"><iframe src="' + esc(srcOf(key)) + '" title="' + esc(title) +
    '" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>',
    opener, '');
  const iframe = body.querySelector('iframe');
  if (!iframe) return;
  const unCaps = noCaptions(iframe, true);
  const owner = d || ownerOf(key);
  const tried = [key];
  const unguard = guardAmbient(iframe, owner, key, {
    srcFor: srcOf,
    onSwap: (next: { key: string }) => { tried.push(next.key); },
    onExhausted: () => {
      hideTrailerButtons(document.body, tried);
      // jsdom n'a pas `CSS.escape` : échappement des guillemets et barres obliques inverses pour le sélecteur d'attribut.
      if (titleKey) document.querySelectorAll('[data-trailer="' + String(titleKey).replace(/["\\]/g, '\\$&') + '"]').forEach((b) => b.remove());
      closeModal();
      if (!document.activeElement || document.activeElement === document.body) document.body.focus({ preventScroll: true });
      toast(tr('Bande-annonce indisponible'));
    },
  });
  // Mode TV : barre Lecture / progression pilotée à la télécommande (l'iframe YouTube ne prend plus la sélection).
  const unRemote = attachTrailerRemote(body, iframe, closeBtn);
  stopGuard = () => { unguard(); unCaps(); unRemote(); };
}

export function openModal(html: string, opener?: Element | null, cls?: string) {
  stopPreview();
  closeHover();
  if (dlg.hidden) {
    state.modalFocus = (opener || document.activeElement) as HTMLElement | null;
    releaseBack = pushLayer(() => closeModal());
  }
  box.className = 'modal' + (cls ? ' ' + cls : '');
  body.innerHTML = html; // eslint-disable-line laststream/no-html-sink -- gabarits des appelants, textes échappés par esc
  dlg.hidden = false;
  document.body.classList.add('modal-open');
  heroVideoSync();
  closeBtn.focus();
}

export function closeModal(silent?: boolean) {
  if (dlg.hidden) return;
  dlg.hidden = true;
  if (releaseBack) { releaseBack(); releaseBack = null; }
  if (stopGuard) { stopGuard(); stopGuard = null; }
  body.innerHTML = ''; // arrête la lecture de l'iframe
  document.body.classList.remove('modal-open');
  const t = state.modalFocus;
  state.modalFocus = null;
  heroVideoSync();
  if (!silent && t && t.isConnected) t.focus();
}

export function focusables() {
  return Array.from(dlg.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], iframe, [tabindex]:not([tabindex="-1"])'));
}
