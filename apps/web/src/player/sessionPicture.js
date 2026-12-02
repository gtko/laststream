/* Image améliorée (LAST-1726) côté session : profil du titre en cours, application au moteur, données du panneau.
 * Le rendu lui-même est dans les moteurs (engines.js) : WebGL2 chargé à la demande dans le navigateur, shaders de la coque
 * avec mpv. */
import '../styles/player-picture.css';
import { state as appState } from '../ui/state.js';
import { isTvDevice } from '../ui/device.js';
import { autoPicture, effectivePicture, pictureChoice, pictureLabel, storePictureChoice } from './picture';
import { shellHasPictures } from './shell';
import { S } from './sessionState.js';
import { esc } from '../ui/util.js';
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
  if (!e || !e.setPicture) return false;
  if (e.kind === 'mpv') return shellHasPictures();
  if (e.kind === 'html') return typeof WebGL2RenderingContext !== 'undefined' && !isTvDevice();
  return false;
}

/** Profil à appliquer au titre en cours (null : moteur sans traitement d'image). */
function pictureFor(p) {
  return pictureAvailable(p) ? effectivePicture(pictureChoice(), pictureFacts(p)) : null;
}

/** Applique le profil au moteur en cours ; l'autre moteur (navigateur après mpv, ou l'inverse) repasse à l'image d'origine. */
export function applyPicture(p) {
  if (!p || !p.engine) return Promise.resolve('off');
  if (S.html && p.engine !== S.html) S.html.setPicture(null);
  if (!p.engine.setPicture) return Promise.resolve('off');
  return Promise.resolve(p.engine.setPicture(pictureFor(p)));
}

/** Avant le chargement dans le navigateur : le profil décide si la source est demandée en CORS (lecture des pixels). */
export function preparePicture(p, engine) {
  if (engine && engine.kind === 'html') engine.picture = typeof WebGL2RenderingContext !== 'undefined' && !isTvDevice() ? effectivePicture(pictureChoice(), pictureFacts(p)) : null;
}

/** Données de la section Image du panneau Réglages. */
export function picturePanel(p) {
  const available = pictureAvailable(p);
  const choice = pictureChoice();
  const auto = autoPicture(pictureFacts(p));
  const profile = effectivePicture(choice, pictureFacts(p));
  const state = available && p.engine.pictureState ? p.engine.pictureState() : 'off';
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
  if (!p || !p.engine || !p.engine.setPictureSplit || compare) return;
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
    engine.setPictureSplit(pos);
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
    engine.setPictureSplit(what === 'before' ? 1 : 0);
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
  try { engine.setPictureSplit(null); } catch (_) { /* moteur déjà fermé */ }
  el.remove();
  if (S.ui) S.ui.root.classList.remove('is-comparing');
}
