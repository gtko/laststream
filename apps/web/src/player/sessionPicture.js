/* Image améliorée (LAST-1726) côté session : profil du titre en cours, application au moteur, données du panneau.
 * Le rendu lui-même est dans les moteurs (engines.js) : WebGL2 chargé à la demande dans le navigateur, shaders de la coque
 * avec mpv. */
import '../styles/player-picture.css';
import { state as appState } from '../ui/state.js';
import { isTvDevice } from '../ui/device.js';
import { autoPicture, effectivePicture, mpvPicture, pictureChoice, pictureLabel, storePictureChoice } from './picture';
import { shellHasPictures } from './shell';
import { S } from './sessionState.js';
import { esc } from '../ui/util.js';
import { field, seg } from './panels.js';
import { t } from '../i18n';

/** Genre et année du titre : fiche complète (TMDB) si elle est là, sinon l'élément de catalogue d'où la lecture part. */
function pictureFacts(p) {
  const m = p && p.model;
  const it = p && appState.byKey.get(p.req.key);
  return {
    genreIds: (m && m.genreIds && m.genreIds.length ? m.genreIds : it && it.genreIds) || [],
    year: (m && m.year) || (it && it.year) || '',
  };
}

/** Le moteur en cours sait traiter l'image : navigateur avec WebGL2 (hors TV), ou coque qui connaît les profils. */
function pictureAvailable(p) {
  const e = p && p.engine;
  if (!e) return false;
  if (e.kind === 'mpv') return shellHasPictures();
  if (e.kind === 'html') return typeof WebGL2RenderingContext !== 'undefined' && !isTvDevice();
  return false;
}

/** Profil à appliquer au titre en cours (null : moteur sans traitement d'image). */
function pictureFor(p) {
  return pictureAvailable(p) ? effectivePicture(pictureChoice(), pictureFacts(p)) : null;
}

// ---------- Moteurs ----------
// Le traitement vit ici (chargé avec la session) et non dans engines.js, pour garder le démarrage léger : les moteurs ne
// portent que l'état (`picture`, `pictureNow`, `pic`, `pictureSync`, `backend`).

/** Envoie le profil à la coque (une coque qui ne connaît pas les profils refuserait la propriété : rien n'est envoyé). */
function sendMpv(e, show = true) {
  if (shellHasPictures()) e.ipc.send('mpv-set-prop', ['picture', show ? mpvPicture(e.picture) : '']);
}

/** Navigateur : le rendu WebGL2 (./picture/glPicture) n'est chargé que s'il y a une image à traiter. */
function syncHtml(e) {
  if (!e.picture && !e.pic) { e.pictureNow = 'off'; return Promise.resolve('off'); }
  return import('./picture/glPicture').then((m) => m.syncHtmlPicture(e), () => (e.pictureNow = 'unavailable'));
}

/** Profil voulu par le moteur ('modern' ou null : image d'origine) ; le navigateur le réapplique à chaque nouvelle source. */
function setProfile(e, profile) {
  e.picture = mpvPicture(profile) || null;
  if (e.kind === 'html') e.pictureSync = () => void syncHtml(e);
}

/** Image améliorée (LAST-1726) : applique le profil au moteur et renvoie son état ('on', 'off', 'unavailable'). */
export function setEnginePicture(e, profile) {
  setProfile(e, profile);
  if (e.kind !== 'mpv') return syncHtml(e);
  sendMpv(e);
  return Promise.resolve(enginePictureState(e));
}

/** État réel : avec mpv, le moteur libVLC intégré et les coques anciennes n'ont pas de shaders. */
export function enginePictureState(e) {
  if (e.kind !== 'mpv') return e.pictureNow || 'off';
  if (!e.picture) return 'off';
  return e.backend === 'libvlc' || !shellHasPictures() ? 'unavailable' : 'on';
}

/** Comparer : part de la largeur (0..1) montrée sans traitement, null pour quitter. mpv ne sait pas couper l'image : on
 * bascule l'image entière (1 : avant, 0 : après). */
export function setEngineSplit(e, split) {
  if (e.kind === 'mpv') sendMpv(e, split == null || split < 0.5);
  else if (e.pic) e.pic.setSplit(split);
}

/** Applique le profil au moteur en cours ; l'autre moteur (navigateur après mpv, ou l'inverse) repasse à l'image d'origine. */
export function applyPicture(p) {
  if (!p || !p.engine) return Promise.resolve('off');
  if (S.html && p.engine !== S.html) void setEnginePicture(S.html, null);
  if (p.engine.kind !== 'html' && p.engine.kind !== 'mpv') return Promise.resolve('off');
  return setEnginePicture(p.engine, pictureFor(p));
}

/** Avant le chargement : dans le navigateur, le profil décide si la source est demandée en CORS (lecture des pixels) ; avec
 * mpv, il part avant le loadfile (les shaders sont en place dès la première image). */
export function preparePicture(p, engine, backend) {
  if (!engine) return;
  if (engine.kind === 'mpv') {
    engine.backend = backend || 'mpv';
    setProfile(engine, pictureFor(p));
    sendMpv(engine);
  } else if (engine.kind === 'html') {
    setProfile(engine, typeof WebGL2RenderingContext !== 'undefined' && !isTvDevice() ? effectivePicture(pictureChoice(), pictureFacts(p)) : null);
  }
}

/** Données de la section Image du panneau Réglages. */
export function picturePanel(p) {
  const available = pictureAvailable(p);
  const choice = pictureChoice();
  const auto = autoPicture(pictureFacts(p));
  const profile = effectivePicture(choice, pictureFacts(p));
  const state = available ? enginePictureState(p.engine) : 'off';
  let hint;
  if (choice === 'auto') {
    hint = t('Auto : {profile}', { profile: pictureLabel(auto.profile) }) + (auto.reason ? ' (' + auto.reason + ')' : '') + '. ';
  } else hint = '';
  if (profile === 'anime') hint += t('Traits redessinés et image agrandie par Anime4K, aplats lissés.');
  else if (profile === 'film') hint += t('Bruit et grain atténués, aplats lissés, image plus nette et couleurs ravivées.');
  else hint += t('Image d’origine, sans traitement.');
  if (state === 'unavailable') hint = t('Indisponible pour cette source : l’image reste d’origine.');
  return { available, choice, profile, state, hint, canCompare: available && state === 'on' };
}

/** Icône Comparer : image coupée en deux par un curseur. */
const COMPARE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 3v18"/><path d="M12 5h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-7Z" fill="currentColor" opacity=".35"/></svg>';

/** Bloc « Améliorer l’image » de la section Image (vide si le moteur ne sait pas traiter l'image). */
export function pictureHtml(pic) {
  if (!pic || !pic.available) return '';
  return '<div class="lp-pic-set">' + field(t('Améliorer l’image'), seg('picture', 'val', [['auto', t('Auto')], ['anime', t('Anime ancien')], ['film', t('Film ancien')], ['modern', t('Moderne')]], pic.choice)) +
    '<p class="lp-hint">' + esc(pic.hint) + '</p>' +
    (pic.canCompare ? '<button type="button" class="lp-more" data-act="picture-compare">' + COMPARE_ICON + t('Comparer avant / après') + '</button>' : '') + '</div>';
}

/** Choix de la personne (« auto » ou un profil), mémorisé sur l'appareil puis appliqué. */
export function choosePicture(choice) {
  storePictureChoice(choice);
  return applyPicture(S.P);
}

// ---------- Comparer avant / après ----------

let compare = null;

export const isComparing = () => !!compare;

/**
 * Comparer : dans le navigateur, un curseur coupe l'image (avant à gauche, après à droite) ; avec mpv, qui ne sait pas
 * couper l'image, deux boutons basculent l'image entière.
 */
export function openCompare() {
  const p = S.P;
  if (!p || !p.engine || (p.engine.kind !== 'html' && p.engine.kind !== 'mpv') || compare) return;
  const engine = p.engine;
  const split = engine.kind === 'html';
  const root = S.ui.root;
  const el = document.createElement('div');
  el.className = 'lp-cmp' + (split ? ' is-split' : ' is-toggle');
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', t('Comparer avant / après'));
  const label = esc(pictureLabel(effectivePicture(pictureChoice(), pictureFacts(p))));
  // eslint-disable-next-line laststream/no-html-sink -- gabarit fixe, libellé du profil échappé par esc
  el.innerHTML = (split
    ? '<div class="lp-cmp-line" role="slider" tabindex="0" aria-label="' + t('Position du curseur avant / après') + '" aria-valuemin="0" aria-valuemax="100"><span class="lp-cmp-knob" aria-hidden="true">‹ ›</span></div>' +
      '<span class="lp-cmp-tag is-l">' + t('Avant') + '</span><span class="lp-cmp-tag is-r">' + t('Après') + ' · ' + label + '</span>'
    : '<div class="lp-cmp-seg" role="group"><button type="button" class="lp-chip" data-cmp="before" aria-pressed="false">' + t('Avant') + '</button>' +
      '<button type="button" class="lp-chip is-on" data-cmp="after" aria-pressed="true">' + t('Après') + ' · ' + label + '</button></div>') +
    '<button type="button" class="lp-chip lp-cmp-done" data-cmp="done">' + t('Terminer') + '</button>';
  root.appendChild(el);
  let pos = 0.5;
  const line = el.querySelector('.lp-cmp-line');
  const place = (x) => {
    pos = Math.max(0.02, Math.min(0.98, x));
    setEngineSplit(engine, pos);
    if (line) { line.style.left = (pos * 100).toFixed(2) + '%'; line.setAttribute('aria-valuenow', String(Math.round(pos * 100))); }
  };
  const fromEvent = (e) => { const r = root.getBoundingClientRect(); place((e.clientX - r.left) / r.width); };
  let dragging = false;
  el.addEventListener('pointerdown', (e) => {
    if (!split || (e.target instanceof Element && e.target.closest('button'))) return;
    dragging = true;
    el.setPointerCapture(e.pointerId);
    fromEvent(e);
    e.preventDefault();
  });
  el.addEventListener('pointermove', (e) => { if (dragging) fromEvent(e); });
  el.addEventListener('pointerup', () => { dragging = false; });
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    const b = e.target instanceof Element ? e.target.closest('[data-cmp]') : null;
    if (!b) return;
    const what = b.getAttribute('data-cmp');
    if (what === 'done') { closeCompare(); return; }
    setEngineSplit(engine, what === 'before' ? 1 : 0);
    el.querySelectorAll('[data-cmp="before"], [data-cmp="after"]').forEach((x) => {
      const on = x === b;
      x.classList.toggle('is-on', on);
      x.setAttribute('aria-pressed', String(on));
    });
  });
  if (line) line.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); place(pos + (e.key === 'ArrowLeft' ? -0.05 : 0.05)); }
  });
  compare = { el, engine };
  if (split) place(0.5);
  root.classList.add('is-comparing');
  const focus = line || el.querySelector('[data-cmp="before"]');
  if (focus) focus.focus();
}

export function closeCompare() {
  if (!compare) return;
  const { el, engine } = compare;
  compare = null;
  try { setEngineSplit(engine, null); } catch (_) { /* moteur déjà fermé */ }
  el.remove();
  if (S.ui) S.ui.root.classList.remove('is-comparing');
}
