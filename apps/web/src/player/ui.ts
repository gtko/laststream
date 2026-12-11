/* Interface du lecteur plein écran, dans l'esprit Netflix / Nuvio : barre haute (retour, titre, icônes), boutons centraux,
 * barre de position fine qui s'épaissit au survol, pastilles de saut, carte « épisode suivant » avec compte à rebours,
 * panneaux latéraux (épisodes ; audio et sous-titres sur deux colonnes ; vitesse ; infos), écran de pause.
 * Aucune logique de lecture ici : tout passe par les gestionnaires `h` fournis par session.ts. */
import { esc } from '../ui/util';
import { setOpenState } from '../ui/disclosure.js';
import { LI } from './icons';
import { feedbackAvailable, noteError } from '../data/feedback';
import { clampTooltip } from './thumbs';
import { episodesHtml, head, infoHtml, settingsHtml, tracksHtml } from './panels';
import { bindEpisodeFold } from './epfold';
import { formatClock } from './progress';
import { skipLabel, type SkipSegment } from './skip';
import { createMiniView } from './miniview';
import { createReactionQueue } from './reactionFx';
import { createNoteMenu, createReactPanel, fadeFutureMarkers, nearestMarker, noteFlashEl, renderNoteMarkers } from './notesView';
import { createCinemaIndicator, createCinemaMenu, createCinemaSummary } from './cinemaView';
import { bucketAt } from './playbackSocial';
import { createMarkBar } from './markbar';
import { markCovered } from './backdrop';
import { hasMouse, keyboardFocusInOverlay, isTypingIn, OVERLAY_HOVER_SELECTOR, releaseTvFocus, UI_IDLE_MS, WAKE_EVENT } from './idle';
import { t as tr } from '../i18n';
import { bindGestures, type GestureKind } from './gestures';
import type { CastingInfo, CinemaModel, CueStyle, ErrorAction, FriendChip, HeatBar, LoadingExtra, MissedSummary, NextCard, Note, NoteCluster, PauseInfo, PlayerUIHandlers, ReactOpts, ToastAction, UiChapter, UiLink, UiMark, UiPlayState, UiVideo } from './uiTypes';

const btn = (act: string, icon: string, label: string, extra = '', cls = '') => '<button type="button" class="lp-btn' + (cls ? ' ' + cls : '') + '" data-act="' + act + '" aria-label="' + esc(label) + '" data-tip="' + esc(label) + '"' + extra + '>' + icon + '</button>';
const tbtn = (act: string, icon: string, label: string, extra = '') => '<button type="button" class="lp-tbtn" data-act="' + act + '"' + extra + '>' + icon + '<span>' + esc(label) + '</span></button>';
const PANEL_ALIAS: Record<string, string> = { audio: 'tracks', subtitles: 'tracks', speed: 'settings' };
const REMAIN_KEY = 'laststream.player.remaining';
const MARK_LABEL: Record<string, string> = { intro: tr('Intro'), recap: tr('Récap'), credits: tr('Générique'), postcredits: tr('Scène post-générique'), preview: tr('Aperçu') };
const CINEMA_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9M12.4 3.4l3.1 4M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>';
// Visage dans un cadre de visée : « Qui est à l'écran ? » (LAST-1692).
const WHO_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3"/><circle cx="12" cy="10" r="3"/><path d="M7 18c.8-2.300 2.700-3.500 5-3.500s4.200 1.200 5 3.500"/></svg>';
// Crochets [ ] : début et fin d'un segment à marquer sur la barre.
const MARK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4H5v16h3M16 4h3v16h-3M9 12h6"/></svg>';
const SHARE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v14"/></svg>';
// Smiley de la maquette « Réagir ici » (18 px en bouton plein, 20 px en tactile : voir social-player.css).
const REACT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/></svg>';

function skeleton() {
  return '<video class="lp-video" playsinline></video>' +
    '<div class="lp-subs" aria-hidden="true"></div>' +
    '<div class="lp-pause" hidden><div class="lp-pause-in"><p class="lp-pause-k">' + tr('Vous regardez') + '</p><div class="lp-pause-logo"></div><p class="lp-pause-ep"></p><p class="lp-pause-syn"></p></div></div>' +
    '<div class="lp-bspin" aria-hidden="true"></div>' +
    '<div class="lp-sndwait" role="status">' + tr('Chargement du son…') + '</div>' +
    '<div class="lp-sndnote" role="status" hidden></div>' +
    '<div class="lp-loading" role="status"><div class="lp-load-bg"></div><div class="lp-load-in">' +
      '<div class="lp-lring" aria-hidden="true"><svg viewBox="0 0 64 64"><circle class="lp-lring-bg" cx="32" cy="32" r="28"/><circle class="lp-lring-fg" cx="32" cy="32" r="28" stroke-dasharray="175.9" stroke-dashoffset="132"/></svg></div>' +
      '<div class="lp-load-logo"></div><p class="lp-load-ep"></p><p class="lp-load-msg"></p><p class="lp-load-src"></p><ol class="lp-steps"></ol>' +
      '<button type="button" class="btn btn-primary lp-self" data-act="choose-myself" hidden>' + tr('Choisir moi-même') + '</button>' +
      '<button type="button" class="btn btn-ghost lp-cancel" data-act="close">' + tr('Annuler') + '</button></div></div>' +
    '<div class="lp-cast" role="status" hidden><div class="lp-cast-in">' + LI.cast + '<p class="lp-cast-t"></p><p class="lp-cast-time"></p><div class="lp-cast-actions">' +
      '<button type="button" class="btn btn-ghost" data-act="cast-toggle">' + tr('Pause') + '</button><button type="button" class="btn btn-primary" data-act="cast-here">' + tr('Reprendre ici') + '</button></div></div></div>' +
    '<div class="lp-error" role="alert" hidden><p class="lp-err-title"></p><p class="lp-err-msg"></p><div class="lp-err-actions"></div>' +
      '<div class="lp-err-report" hidden><button type="button" data-act="report-error">' + LI.feedback + tr('Signaler ce problème') + '</button><p>' + tr('Le détail de l’erreur sera joint au message.') + '</p></div></div>' +
    '<div class="lp-top">' +
      btn('close', LI.back, tr('Retour (Échap)'), ' data-role="back"', 'lp-close') +
      '<div class="lp-heading"><p class="lp-title"></p><p class="lp-sub"></p></div>' +
      '<div class="lp-top-r">' + btn('party', LI.people, tr('Watch party'), ' data-role="party" hidden') + btn('minimize', LI.mini, tr('Réduire le lecteur (I)'), ' data-role="mini" hidden') + btn('feedback', LI.feedback, tr('Signaler un problème'), ' data-role="feedback" hidden') + btn('who', WHO_ICON, tr('Qui est à l’écran ?'), ' data-role="who" hidden') + btn('dialog', LI.dialog, tr('Chercher une réplique (D)'), ' data-role="dialog"') + btn('info', LI.info, tr('Infos')) + btn('pip', LI.pip, tr('Image dans l’image (P)'), ' data-role="pip"') + btn('cast', LI.cast, tr('Caster'), ' data-role="cast" hidden') + btn('panel:settings', LI.gear, tr('Réglages (vitesse, options)'), ' data-role="speed"') + '</div>' +
    '</div>' +
    '<div class="lp-center">' +
      btn('back10', LI.back10, tr('Reculer de 10 s'), '', 'lp-big') + btn('toggle-play', LI.play, tr('Lecture / pause (Espace)'), ' data-role="bigplay"', 'lp-big lp-huge') + btn('fwd10', LI.fwd10, tr('Avancer de 10 s'), '', 'lp-big') +
    '</div>' +
    '<div class="lp-ripple lp-ripple-l" hidden>−10 s</div><div class="lp-ripple lp-ripple-r" hidden>+10 s</div>' +
    '<div class="lp-level" hidden aria-hidden="true"><span class="lp-level-t"></span><i class="lp-level-bar"><b></b></i></div>' +
    '<button type="button" class="lp-skip" data-act="skip" hidden></button><button type="button" class="lp-skipno" data-act="skip-wrong" hidden></button>' +
    '<div class="lp-next" hidden></div>' +
    '<div class="lp-endrow" hidden></div>' +
    '<div class="lp-resume" role="dialog" aria-label="' + tr('Reprise') + '" hidden></div>' +
    '<div class="lp-bottom">' +
      '<div class="lp-heat" aria-hidden="true" hidden></div>' +
      '<div class="lp-seek" data-seek role="slider" tabindex="0" aria-label="' + tr('Position') + '" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0">' +
        '<div class="lp-track"><span class="lp-buf"></span><span class="lp-played"></span><span class="lp-marks"></span><span class="lp-chaps"></span><span class="lp-notes"></span></div>' +
        '<span class="lp-thumb"></span><span class="lp-hover" hidden><canvas class="lp-hover-c" hidden></canvas><img class="lp-hover-i" alt="" hidden><b class="lp-hover-t"></b><i class="lp-hover-s"></i><i class="lp-hover-q" hidden></i></span>' +
      '</div>' +
      '<div class="lp-row">' +
        '<div class="lp-grp">' +
          btn('toggle-play', LI.play, tr('Lecture / pause (Espace)'), ' data-role="play"') +
          btn('back10', LI.back10, tr('Reculer de 10 s')) + btn('fwd10', LI.fwd10, tr('Avancer de 10 s')) +
          '<span class="lp-vol">' + btn('mute', LI.vol, tr('Couper le son (M)'), ' data-role="mute"') +
          '<input class="lp-vslider" type="range" min="0" max="100" step="5" value="100" aria-label="' + tr('Volume') + '"></span>' +
          '<button type="button" class="lp-time" data-act="toggle-remaining" aria-label="' + tr('Afficher le temps restant') + '" data-tip="' + tr('Temps écoulé / restant') + '">0:00 / 0:00</button>' +
          '<span class="lp-ends" aria-live="off" hidden></span>' +
        '</div>' +
        '<div class="lp-grp lp-grp-r">' +
          tbtn('next', LI.next, tr('Épisode suivant'), ' data-role="next" hidden') +
          tbtn('panel:episodes', LI.list, tr('Épisodes'), ' data-role="episodes" hidden') +
          btn('mark-open', MARK_ICON, tr('Marquer un segment (intro, récap, générique)'), ' data-role="mark" hidden') +
          tbtn('react', REACT_ICON, tr('Réagir ici'), ' data-role="react" aria-label="' + tr('Réagir ici') + '" data-tip="' + tr('Réagir ici') + '" hidden') +
          btn('share', SHARE_ICON, tr('Partager'), ' data-role="share" hidden') +
          btn('cinema', CINEMA_ICON, tr('Mode cinéma : couper le social'), ' data-role="cinema" hidden aria-haspopup="dialog"') +
          tbtn('panel:tracks', LI.tracks, tr('Audio et sous-titres')) +
          tbtn('source', LI.source, tr('Sources')) +
          btn('fullscreen', LI.full, tr('Plein écran (F)'), ' data-role="full"') +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="lp-watchchip" hidden><span class="lp-wc-av"></span><span class="lp-wc-t"></span><button type="button" class="lp-wc-go" data-act="catch-up"></button></div>' +
    '<aside class="lp-panel" hidden aria-label="' + tr('Panneau') + '"></aside>' +
    '<div class="lp-toast" role="status" aria-live="polite"><span class="lp-toast-t"></span><button type="button" class="lp-toast-a" hidden></button></div>';
}

/** Remplace le contenu d'un bouton-icône seulement s'il diffère : pas de nœuds SVG recréés à chaque relevé. */
const iconOf = new WeakMap<Element, string>();
function setIcon(el: Element, html: string) {
  if (iconOf.get(el) === html) return;
  iconOf.set(el, html);
  el.innerHTML = html; // eslint-disable-line laststream/no-html-sink -- icône SVG statique interne
}

export function createPlayerUI(h: PlayerUIHandlers) {
  const root = document.createElement('div');
  root.className = 'lp is-ui';
  root.id = 'lsplayer';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', tr('Lecteur vidéo'));
  root.hidden = true;
  root.innerHTML = skeleton(); // eslint-disable-line laststream/no-html-sink -- gabarit fixe, libellés traduits
  document.body.appendChild(root);
  const q = <T extends HTMLElement = HTMLElement>(s: string): T => root.querySelector(s) as T;
  const mini = createMiniView(root, { state: h.miniState, action: (act: string, d?: unknown) => h.action(act, d), layout: (video, lay) => h.miniLayout(video, lay) });
  const video = q<UiVideo>('.lp-video');
  const panel = q('.lp-panel');
  const seek = q('[data-seek]');
  const vs = q<HTMLInputElement>('.lp-vslider');
  const reactBtn = q('[data-role="react"]');
  // Bulles des notes (lecture) et popover « Réagir ici » (saisie) : ni l'un ni l'autre ne touche aux contrôles.
  const flash = document.createElement('div');
  flash.className = 'lp-nf-box';
  flash.setAttribute('role', 'status');
  flash.setAttribute('aria-live', 'polite');
  // Réactions emoji des amis : grands emojis flottants au-dessus de la vidéo, en file (LAST-1614).
  const fx = document.createElement('div');
  fx.className = 'lp-rx';
  fx.setAttribute('aria-hidden', 'true');
  const fxQueue = createReactionQueue(({ emoji, name }) => {
    const item = document.createElement('div');
    item.className = 'lp-rx-i';
    item.style.setProperty('--rx-x', 8 + Math.round(Math.random() * 78) + '%');
    const e = document.createElement('span');
    e.className = 'lp-rx-e';
    e.textContent = emoji;
    const w = document.createElement('span');
    w.className = 'lp-rx-w';
    w.textContent = name;
    item.append(e, w);
    fx.append(item);
    setTimeout(() => item.remove(), 4300);
  });
  let reactPos = 0;
  const flashTimers = new Set<ReturnType<typeof setTimeout>>();
  const react = createReactPanel({
    onPick: (kind, body, also) => { const pos = reactPos; api.closeReact(true); h.react({ pos, kind, body, also }); },
    onCancel: () => api.closeReact(true),
  });
  /** Rend le focus au marqueur de la note à `pos` ; si elle n'existe plus (note supprimée), au marqueur le plus proche, sinon au bouton de lecture. */
  function focusNoteMarker(pos: string) {
    const target = nearestMarker([...root.querySelectorAll<HTMLElement>('.lp-note')], pos);
    const fallback = target || q('[data-role="play"]') || seek;
    fallback.focus({ preventScroll: true });
  }
  const noteMenu = createNoteMenu({
    onEdit: (id, kind, body) => h.editNote(id, kind, body),
    onDelete: (id) => h.deleteNote(id),
    onClose: (back) => api.closeNoteMenu(back),
  });
  const cinemaBtn = q('[data-role="cinema"]');
  const cinemaMenu = createCinemaMenu({
    onSwitch: (on) => h.cinema('switch', on),
    onDuration: (d) => h.cinema('duration', d),
    onToggle: (el) => h.cinema('toggle', el),
    onClose: () => api.closeCinemaMenu(true),
  });
  const markBtn = q('[data-role="mark"]');
  const mark = createMarkBar({
    getTime: () => (last ? last.time : 0),
    getDuration: () => (last ? last.duration : 0),
    onSend: (kind, start, end) => h.markSend(kind, start, end),
    onScrub: (t) => {
      if (!last || !last.duration) return;
      showHover(t / last.duration, t);
      clearTimeout(previewTimer);
      previewTimer = setTimeout(hideHover, 1300);
    },
    onScrubEnd: (t) => { hideHover(); h.seekTo(t); },
    onClose: (back) => { wake(); syncOpeners(); if (back && !root.hidden && !markBtn.hidden) markBtn.focus({ preventScroll: true }); },
  });
  // La couche des poignées est une sœur de la barre (les enfants d'un slider ARIA sont ignorés des lecteurs d'écran).
  const seekWrap = document.createElement('div');
  seekWrap.className = 'lp-seekwrap';
  seek.replaceWith(seekWrap);
  seekWrap.append(seek, mark.layer);
  root.append(mark.pop);
  const cinemaInd = createCinemaIndicator();
  const cinemaSum = createCinemaSummary(() => { cinemaSum.hide(); }, (pos) => h.seekTo(pos));
  const heat = q('.lp-heat');
  root.append(fx, flash, react.el, noteMenu.el, cinemaMenu.el, cinemaInd.el, cinemaSum.el);
  // Le panneau s’arrête au-dessus de la barre de contrôles : sa hauteur réelle est lue par le CSS (--lp-bar-h).
  const bottomBar = q('.lp-bottom');
  const syncBarHeight = (): void => root.style.setProperty('--lp-bar-h', bottomBar.offsetHeight + 'px');
  if (typeof globalThis.ResizeObserver === 'function') new globalThis.ResizeObserver(syncBarHeight).observe(bottomBar);
  let panelName: string | null = null;
  let focusCol = 'audio';
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let dragging = false;
  let last: UiPlayState | null = null;
  let remaining = false;
  try { remaining = globalThis.localStorage.getItem(REMAIN_KEY) === '1'; } catch (_) { /* ignoré */ }
  let lastTap = { t: 0, side: '' };
  let pauseTimer: ReturnType<typeof setTimeout> | undefined;
  let pauseInfo: PauseInfo | null = null;
  let markList: UiMark[] = [];
  /** Chapitres automatiques (LAST-1737) : { from, to (fractions), label, quote }. */
  let chapList: UiChapter[] = [];

  // ---------- Surcouches : masquage après UI_IDLE_MS d'inactivité (horloge unique, voir idle.ts) ----------
  function wake() {
    root.classList.add('is-ui');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (panelName || !last || last.paused || dragging || document.activeElement === vs || react.isOpen() || noteMenu.isOpen() || mark.isOpen() || cinemaMenu.isOpen() || !q('.lp-resume').hidden || !q('.lp-error').hidden) return;
      if (isTypingIn(root, document.activeElement) || keyboardFocusInOverlay(root, document.activeElement) || (hasMouse() && root.querySelector(':is(' + OVERLAY_HOVER_SELECTOR + '):hover'))) { wake(); return; }
      api.hideControls();
    }, UI_IDLE_MS);
  }
  root.addEventListener('mousemove', wake);
  // Commandes visibles au moment où le doigt se pose (avant le réveil ci-dessous) : un toucher les masque seulement si elles
  // étaient déjà là ; sinon le réveil au pointerdown puis le clic les faisaient clignoter sans jamais rester (recette LAST-1755).
  let uiAtDown = false;
  root.addEventListener('pointerdown', () => { uiAtDown = root.classList.contains('is-ui'); }, true);
  root.addEventListener('pointerdown', wake);
  root.addEventListener('touchstart', wake, { passive: true });
  root.addEventListener(WAKE_EVENT, wake);

  // ---------- Clics, double-touche ----------
  const side = (e: MouseEvent) => {
    const r = root.getBoundingClientRect();
    const f = (e.clientX - r.left) / r.width;
    return f < 0.35 ? 'l' : f > 0.65 ? 'r' : 'c';
  };
  function ripple(s: string) {
    const el = q(s === 'l' ? '.lp-ripple-l' : '.lp-ripple-r');
    el.hidden = false;
    el.classList.remove('is-on');
    void el.offsetWidth;
    el.classList.add('is-on');
    setTimeout(() => { el.hidden = true; }, 600);
  }
  /** Zone de l'image (vidéo, sous-titres, écran de pause), hors boutons et panneaux : touches et gestes. */
  const onImage = (t: Element) => t === video || t.classList.contains('lp-av') || !!t.closest('.lp-av') || t.classList.contains('lp-subs') || t.classList.contains('lp-pause') || t.classList.contains('lp-pause-in') || t.classList.contains('lp-center');
  // Gestes tactiles (LAST-1755) : glisser à droite pour le volume, à gauche pour la luminosité (si l'appareil la règle).
  const level = q('.lp-level');
  let levelTimer: ReturnType<typeof setTimeout> | undefined;
  const gestures = bindGestures(root, (t) => !root.classList.contains('is-mini') && !panelName && onImage(t), {
    available: () => !!last && !!h.deviceLevel,
    brightness: () => !!h.canBrightness && h.canBrightness(),
    get: (kind) => h.deviceLevel(kind),
    set: (kind, v) => h.setDeviceLevel(kind, v),
    show: (kind: GestureKind, v: number) => {
      clearTimeout(levelTimer);
      level.hidden = false;
      level.dataset.kind = kind;
      q('.lp-level-t').textContent = (kind === 'brightness' ? tr('Luminosité') : tr('Volume')) + ' · ' + Math.round(v * 100) + ' %';
      q('.lp-level-bar b').style.width = Math.round(v * 100) + '%';
    },
    end: () => { clearTimeout(levelTimer); levelTimer = setTimeout(() => { level.hidden = true; }, 700); },
  });
  root.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    // Mini-lecteur : un contrôle de la vignette agit, le reste de la vignette ramène au plein lecteur.
    if (root.classList.contains('is-mini')) {
      const m = t.closest<HTMLButtonElement>('[data-act]');
      if (m && !m.disabled) h.action(m.dataset.act as string, m.dataset); else h.action('expand');
      return;
    }
    wake();
    const a = t.closest<HTMLButtonElement>('[data-act]');
    if (a && !a.disabled) {
      const act = a.dataset.act as string;
      if (act.startsWith('panel:')) { api.togglePanel(act.slice(6)); return; }
      if (act === 'toggle-remaining') { remaining = !remaining; try { globalThis.localStorage.setItem(REMAIN_KEY, remaining ? '1' : '0'); } catch (_) { /* ignoré */ } if (last) api.update(last); return; }
      h.action(act, a.dataset);
      return;
    }
    if (!onImage(t)) return;
    if (gestures.justGestured()) return; // fin d'un glissement volume / luminosité : pas une touche
    if (panelName) { api.closePanel(); return; }
    const s = side(e);
    const touch = (e as PointerEvent).pointerType === 'touch';
    const now = Date.now();
    const dbl = now - lastTap.t < 320 && lastTap.side === s;
    lastTap = { t: now, side: s };
    if (touch) {
      if (dbl && s !== 'c') { h.action(s === 'l' ? 'back10' : 'fwd10'); ripple(s); lastTap = { t: 0, side: '' }; }
      else if (dbl) { h.action('toggle-play'); lastTap = { t: 0, side: '' }; }
      else if (uiAtDown && root.classList.contains('is-ui') && last && !last.paused) root.classList.remove('is-ui');
      return;
    }
    // Double-clic : plein écran, et le premier clic (lecture / pause) est annulé pour ne pas laisser le film en pause.
    if (dbl) { h.action('toggle-play'); h.action('fullscreen'); lastTap = { t: 0, side: '' }; return; }
    h.action('toggle-play');
  });

  // ---------- Barre de position ----------
  const frac = (e: MouseEvent) => {
    const r = seek.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  const hover = q('.lp-hover');
  const hoverT = q('.lp-hover-t');
  const hoverS = q('.lp-hover-s');
  const hoverQ = q('.lp-hover-q');
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let loadTimer: ReturnType<typeof setTimeout> | undefined;
  // Animations d'ouverture / de fermeture (player.css : lp-in, lp-out). Chaque fin repose sur animationend, avec un repli minuté.
  const ENTER_MS = 320;
  const CLOSE_MS = 260;
  let closeDone: ((ok: boolean) => void) | null = null; // résolution de la promesse de hide() en cours
  const reduced = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  /** Appelle `done` une seule fois, à la fin de l'animation en cours sur le lecteur ou au repli. Renvoie l'annulation. */
  function afterAnim(ms: number, done: () => void) {
    let fin = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const end = (e?: Event) => {
      if (fin || (e && e.target !== root)) return;
      fin = true;
      clearTimeout(t);
      root.removeEventListener('animationend', end);
      done();
    };
    t = setTimeout(end, ms);
    root.addEventListener('animationend', end);
    return () => { fin = true; clearTimeout(t); root.removeEventListener('animationend', end); };
  }
  let cancelEnter: (() => void) | null = null, cancelClose: (() => void) | null = null;
  function settleClose(ok: boolean) {
    if (cancelClose) { cancelClose(); cancelClose = null; }
    root.classList.remove('is-closing');
    const d = closeDone;
    closeDone = null;
    if (d) d(ok);
  }
  /** Cadre d'aperçu au-dessus de la barre, à la fraction `f` : image (si disponible), heure et nom du segment. */
  function showHover(f: number, time: number) {
    if (!last || !last.duration) return;
    const r = seek.getBoundingClientRect();
    const seg = markList.find((m) => f >= m.from && f <= m.to);
    const chap = chapList.find((c) => f >= c.from && f < c.to) || (f >= 1 ? chapList[chapList.length - 1] : undefined);
    hover.hidden = false;
    hoverT.textContent = formatClock(time);
    hoverS.textContent = chap ? chap.label : seg ? MARK_LABEL[seg.kind] as string : '';
    hoverQ.textContent = chap && chap.quote ? '« ' + chap.quote + ' »' : '';
    hoverQ.hidden = !hoverQ.textContent;
    showChapter(chap);
    hover.style.left = clampTooltip(f * r.width, r.width, hover.offsetWidth || 120) + 'px';
    if (h.thumb) h.thumb(time);
  }
  /** Chapitre survolé éclairé sur la barre. */
  function showChapter(chap: UiChapter | null | undefined) {
    const hl = q('.lp-chap-hl');
    if (!hl) return;
    hl.hidden = !chap;
    if (chap) { hl.style.left = chap.from * 100 + '%'; hl.style.width = (chap.to - chap.from) * 100 + '%'; }
  }
  function hideHover() {
    hover.hidden = true;
    showChapter(null);
    if (h.thumbCancel) h.thumbCancel();
  }
  function previewSeek(f: number) {
    q('.lp-played').style.width = f * 100 + '%';
    q('.lp-thumb').style.left = f * 100 + '%';
  }
  seek.addEventListener('pointermove', (e) => {
    if (!last || !last.duration) return;
    const f = frac(e);
    showHover(f, f * last.duration);
    if (dragging) previewSeek(f);
  });
  seek.addEventListener('pointerleave', () => { if (!dragging) hideHover(); });
  seek.addEventListener('pointerdown', (e) => {
    if (!last || !last.duration) return;
    dragging = true;
    seek.setPointerCapture(e.pointerId);
    previewSeek(frac(e));
  });
  seek.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    hideHover();
    if (last && last.duration) h.seekTo(frac(e) * last.duration);
  });
  seek.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.stopPropagation(); h.action(e.key === 'ArrowLeft' ? 'back10' : 'fwd10'); e.preventDefault(); }
  });
  vs.addEventListener('input', () => h.setVolume(Number(vs.value) / 100));
  vs.addEventListener('keydown', (e) => { if (e.key.startsWith('Arrow')) e.stopPropagation(); });

  // ---------- Panneaux (HTML dans panels.ts) ----------
  const focusKeyOf = (el: HTMLElement) => (el.dataset ? [el.dataset.act, el.dataset.id, el.dataset.key, el.dataset.val, el.dataset.by, el.dataset.rate, el.dataset.season, el.dataset.episode, el.tagName === 'SELECT' || el.tagName === 'INPUT' ? el.tagName : '', el.dataset.kind, el.dataset.seen].join('|') : '');

  function renderPanel() {
    if (!panelName || panelName === 'sources') return;
    const d = h.panelData(panelName) as never;
    const html = panelName === 'tracks' ? tracksHtml(d) : panelName === 'episodes' ? episodesHtml(d) : panelName === 'settings' ? settingsHtml(d) : infoHtml(d);
    const keep = Array.from(panel.querySelectorAll<HTMLElement>('.lp-list, .lp-scroll, .lp-col')).map((l) => l.scrollTop);
    const act = document.activeElement && panel.contains(document.activeElement) ? document.activeElement as HTMLInputElement : null;
    const focusKey = act ? focusKeyOf(act) : null;
    const caret = act && act.matches('.lp-search') ? act.selectionStart : null;
    panel.innerHTML = html; // eslint-disable-line laststream/no-html-sink -- HTML des panneaux (panels.ts), textes échappés par esc()
    panel.className = 'lp-panel' + (panelName === 'tracks' ? ' is-wide' : panelName === 'episodes' ? ' is-eps' : '');
    syncBarHeight();
    panel.querySelectorAll('.lp-list, .lp-scroll, .lp-col').forEach((l, i) => { if (keep[i]) l.scrollTop = keep[i]; });
    if (focusKey) {
      const again = Array.from(panel.querySelectorAll<HTMLInputElement>('button:not([disabled]), select, input')).find((b) => focusKeyOf(b) === focusKey);
      if (again) {
        again.focus({ preventScroll: true });
        if (caret !== null && again.setSelectionRange) again.setSelectionRange(caret, caret);
      }
    }
  }
  panel.addEventListener('change', (e) => {
    if (e.target instanceof HTMLSelectElement) h.action('season', { season: e.target.value });
  });
  panel.addEventListener('input', (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement && t.dataset.input) h.action(t.dataset.input, { q: t.value });
  });
  panel.addEventListener('toggle', (e) => {
    if (e.target instanceof HTMLDetailsElement) h.action('style-open', { open: e.target.open ? '1' : '0' });
  }, true);

  // Boutons d'ouverture de la barre : `aria-expanded` et style actif suivent ce qu'ils ont ouvert (ODY-217).
  const openerBtns = Array.from(root.querySelectorAll<HTMLElement>('[data-act^="panel:"], [data-act="info"], [data-act="dialog"], [data-act="source"], [data-act="mark-open"], [data-act="react"], [data-act="cinema"]'));
  function syncOpeners() {
    for (const b of openerBtns) {
      const act = b.dataset.act as string;
      let open = false;
      if (act.startsWith('panel:')) open = panelName === (PANEL_ALIAS[act.slice(6)] || act.slice(6));
      else if (act === 'info') open = panelName === 'info';
      else if (act === 'dialog') open = panelName === 'dialog';
      else if (act === 'source') open = panelName === 'sources';
      else if (act === 'mark-open') open = mark.isOpen();
      else if (act === 'react') open = react.isOpen();
      else if (act === 'cinema') open = cinemaMenu.isOpen();
      setOpenState(b, open);
    }
  }
  syncOpeners();

  const api = {
    root,
    video,
    thumbCanvas: q<HTMLCanvasElement>('.lp-hover-c'),
    thumbImg: q<HTMLImageElement>('.lp-hover-i'),
    /** Aperçu au clavier : montre le cadre à `time` un instant (saut de 10 s, flèches sur la barre). */
    previewTime(time: number, ms = 1300) {
      if (!last || !last.duration) return;
      showHover(Math.min(1, Math.max(0, time / last.duration)), time);
      clearTimeout(previewTimer);
      previewTimer = setTimeout(hideHover, ms);
    },
    get panel() { return panelName; },
    /** Ouverture : fondu + léger zoom depuis la page ; la page n'est masquée (body.lp-covered) qu'une fois le lecteur opaque. */
    show() {
      const wasHidden = root.hidden;
      settleClose(false); // réouverture pendant la fermeture : la fermeture est abandonnée
      root.hidden = false;
      root.classList.add('is-ui');
      if (wasHidden && !mini.active) {
        root.classList.add('is-entering');
        if (cancelEnter) cancelEnter();
        cancelEnter = afterAnim(ENTER_MS, () => { cancelEnter = null; root.classList.remove('is-entering'); markCovered(); });
      } else if (!root.classList.contains('is-entering')) markCovered();
      wake();
    },
    /**
     * Fermeture : le lecteur redevient opaque (#000), la page réapparaît dessous et il s'efface en fondu. Résout `true` une fois
     * masqué (`instant` : fermeture depuis la miniature, sans animation), `false` si un show() a repris la main entre-temps (l'appelant ne doit alors rien défaire).
     */
    hide(instant = false) {
      const finish = () => { root.hidden = true; root.classList.remove('is-closing'); };
      api.closeMark(false); api.closePanel(true); api.setPauseScreen(null); api.closeReact(false); api.closeNoteMenu(false); flash.replaceChildren(); fxQueue.clear(); fx.replaceChildren();
      if (cancelEnter) { cancelEnter(); cancelEnter = null; root.classList.remove('is-entering'); }
      if (root.hidden) return Promise.resolve(true);
      root.classList.remove('is-mpv', 'is-video');
      document.body.classList.remove('lp-covered');
      if (instant || mini.active || reduced()) { finish(); return Promise.resolve(true); }
      settleClose(false);
      root.classList.add('is-closing');
      return new Promise((resolve) => {
        closeDone = resolve;
        cancelClose = afterAnim(CLOSE_MS, () => { cancelClose = null; finish(); closeDone = null; resolve(true); });
      });
    },
    isOpen: () => !root.hidden,
    wake, hideControls() { clearTimeout(hideTimer); root.classList.remove('is-ui'); releaseTvFocus(root); },
    focusFirst() { const c = q('[data-role="play"]'); if (c) c.focus({ preventScroll: true }); },
    /** Bouton « Signaler un problème » : visible seulement si le feedback a une destination (Sentry ou forum). */
    syncFeedback() { q('[data-role="feedback"]').hidden = !feedbackAvailable(); },
    setHeading(title?: string, sub?: string) { q('.lp-title').textContent = title || ''; q('.lp-sub').textContent = sub || ''; mini.setTitle(title as string, sub); },
    /** Mini-lecteur : vignette en bas à droite (ou barre mobile) à la place du plein écran. */
    setMini(on: boolean) {
      if (on) { api.closeMark(false); api.closePanel(true); mini.enter(); } else mini.leave();
    },
    /** Reprend la géométrie du mini-lecteur (moteur mpv choisi ou quitté pendant la réduction). */
    relayoutMini() { mini.relayout(); },
    isMini: () => mini.active,
    /** « Watch party » : compte connecté seulement (la visibilité des salons publics se règle dans le panneau). */
    setPartyAvailable(ok: boolean) { q('[data-role="party"]').hidden = !ok; },
    /** Le bouton « Réduire » n'existe pas partout (lecteur natif Android : le PiP système suffit). */
    setMiniAvailable(ok: boolean) {
      q('[data-role="mini"]').hidden = !ok;
      const back = q('[data-role="back"]');
      // Retour : le lecteur décide (lecture en cours réduite, sinon fermée) ; sans réduction possible, il ferme.
      back.dataset.act = ok ? 'leave' : 'close';
      back.setAttribute('aria-label', tr('Retour (Échap)'));
      back.dataset.tip = tr('Retour (Échap)');
    },
    /**
     * Chargeur. `extra` : { logo, backdrop, episode, source, steps, step, cancel }. Avec `steps`, l'anneau se remplit à chaque
     * étape (sources trouvées, choix, préparation du lien) ; sans, il tourne.
     */
    setLoading(title?: string | null, msg?: string | null, extra?: LoadingExtra) {
      const el = q('.lp-loading');
      clearTimeout(loadTimer);
      if (!title && !msg) {
        // Sortie en fondu : la carte disparaît, puis les contrôles prennent la place.
        if (!el.hidden) {
          el.classList.add('is-out');
          loadTimer = setTimeout(() => { el.hidden = true; el.classList.remove('is-out'); }, 380);
        }
        return;
      }
      el.classList.remove('is-out');
      el.hidden = false;
      const e = (extra || {}) as Required<LoadingExtra>;
      // Le titre en texte est déjà dans la barre haute : la carte n'affiche que le logo, s'il y en a un.
      q('.lp-load-logo').innerHTML = e.logo ? '<img src="' + esc(e.logo) + '" alt="' + esc(title || '') + '">' : ''; // eslint-disable-line laststream/no-html-sink -- adresse et titre échappés par esc()
      q('.lp-load-ep').textContent = e.episode || '';
      q('.lp-load-msg').textContent = msg || '';
      q('.lp-load-src').textContent = e.source || '';
      q('.lp-load-bg').style.backgroundImage = e.backdrop ? 'url("' + e.backdrop + '")' : '';
      const steps = e.steps || [];
      q('.lp-steps').innerHTML = steps.map((t, i) => '<li class="' + (i < e.step ? 'is-done' : i === e.step ? 'is-active' : '') + '">' + (i < e.step ? LI.check : '<i></i>') + '<span>' + esc(t) + '</span></li>').join(''); // eslint-disable-line laststream/no-html-sink -- étapes échappées par esc()
      el.classList.toggle('is-det', steps.length > 0);
      q('.lp-lring-fg').style.strokeDashoffset = String(steps.length ? 175.9 * (1 - (e.step + 0.6) / steps.length) : 132);
      q('.lp-cancel').hidden = !e.cancel;
      q('.lp-self').hidden = !e.slow;
    },
    /** Recherche d'épisode : focus du champ à l'ouverture, de la loupe à la fermeture. */
    focusEpSearch(open: boolean) {
      const el = panel.querySelector<HTMLElement>(open ? '.lp-search' : '[data-act="ep-search"]');
      if (el) el.focus({ preventScroll: true });
    },
    /** Fait défiler la liste d'épisodes jusqu'à l'épisode donné (0 : aucun) et lui donne le focus. */
    revealEpisode(n?: number | null) {
      const row = n ? panel.querySelector<HTMLElement>('.lp-ep-row[data-ep="' + n + '"] .lp-ep') : null;
      if (!row) return;
      row.scrollIntoView({ block: 'center' });
      row.focus({ preventScroll: true });
    },
    setError(title: string | null, msg?: string, actions?: ErrorAction[]) {
      const el = q('.lp-error');
      el.hidden = !title;
      if (!title) return;
      q('.lp-err-title').textContent = title;
      q('.lp-err-msg').textContent = msg || '';
      q('.lp-err-actions').innerHTML = (actions as ErrorAction[]).map((a, i) => '<button type="button" class="btn ' + (i === 0 ? 'btn-primary' : 'btn-ghost') + '" data-act="' + esc(a.act) + '">' + esc(a.label) + '</button>').join(''); // eslint-disable-line laststream/no-html-sink -- actions échappées par esc()
      // Erreur interceptée : notée pour le feedback (LAST-1654), avec un lien « Signaler ce problème » s'il a une destination.
      noteError({ where: 'player', title, message: msg || '' });
      q('.lp-err-report').hidden = !feedbackAvailable();
      root.classList.add('is-ui');
      const f = root.querySelector<HTMLElement>('.lp-err-actions button');
      if (f) f.focus({ preventScroll: true });
    },
    /** `st` : état du moteur (voir engines.ts). */
    update(st: UiPlayState, marks?: UiMark[]) {
      const resumed = !!last && last.paused && !st.paused;
      last = st;
      mini.update(st);
      const dur = st.duration || 0;
      const pct = dur ? Math.min(100, (st.time / dur) * 100) : 0;
      if (!dragging) {
        q('.lp-played').style.width = pct + '%';
        q('.lp-thumb').style.left = pct + '%';
      }
      let bufEnd = st.time;
      for (const [s, e] of st.buffered as Array<[number, number]>) if (st.time >= s - 0.3 && st.time <= e) bufEnd = e;
      q('.lp-buf').style.width = dur ? Math.min(100, (bufEnd / dur) * 100) + '%' : '0%';
      q('.lp-time').textContent = remaining && dur ? '−' + formatClock(Math.max(0, dur - st.time)) + ' / ' + formatClock(dur) : formatClock(st.time) + ' / ' + formatClock(dur);
      seek.setAttribute('aria-valuemax', String(Math.round(dur)));
      seek.setAttribute('aria-valuenow', String(Math.round(st.time)));
      seek.setAttribute('aria-valuetext', tr('{time} sur {dur}', { time: formatClock(st.time), dur: formatClock(dur) }));
      for (const sel of ['[data-role="play"]', '[data-role="bigplay"]']) {
        const b = q(sel);
        const stt = st.paused ? 'paused' : 'playing';
        if (b.dataset.state !== stt) { b.dataset.state = stt; b.innerHTML = st.paused ? LI.play : LI.pause; } // eslint-disable-line laststream/no-html-sink -- icône SVG statique interne
      }
      // Icônes réécrites seulement quand elles changent (cette fonction tourne ≈ 3 fois par seconde pendant des heures).
      setIcon(q('[data-role="mute"]'), st.muted || st.volume === 0 ? LI.mute : LI.vol);
      if (document.activeElement !== vs) vs.value = String(Math.round((st.muted ? 0 : st.volume) * 100));
      root.classList.toggle('is-buffering', !!st.buffering);
      root.classList.toggle('is-sound-wait', !!st.soundWait);
      root.classList.toggle('is-paused', !!st.paused);
      setIcon(q('[data-role="full"]'), (st.fullscreen !== undefined ? st.fullscreen : document.fullscreenElement === root) ? LI.fullExit : LI.full);
      q('[data-role="pip"]').classList.toggle('is-active', !!st.pip);
      if (st.paused) root.classList.add('is-ui');
      else if (resumed) wake();
      // Écran de pause : après 8 s à l'arrêt (hors panneau ouvert et hors « Qui est à l'écran ? », qui montre l'image).
      const who = root.classList.contains('is-who');
      if (st.paused && pauseInfo && !panelName && !who) {
        if (!pauseTimer) pauseTimer = setTimeout(() => { if (last && last.paused && !panelName && !root.classList.contains('is-who')) q('.lp-pause').hidden = false; }, 8000);
      } else {
        clearTimeout(pauseTimer);
        pauseTimer = undefined;
        q('.lp-pause').hidden = true;
      }
      if (marks) api.setMarks(marks);
    },
    /** `loading` : seuls retour, titre et « Sources » restent visibles ; `ready` : les contrôles apparaissent puis se masquent seuls. */
    setPhase(phase: string) {
      root.classList.toggle('is-loading', phase === 'loading');
      root.classList.toggle('is-ready', phase === 'ready');
      if (phase === 'ready') wake();
      else { root.classList.add('is-ui'); clearTimeout(hideTimer); }
    },
    /** Informations de l'écran de pause : { logo, title, episode, synopsis, backdrop } ou null. */
    setPauseScreen(info: PauseInfo | null) {
      pauseInfo = info;
      const el = q('.lp-pause');
      if (!info) { clearTimeout(pauseTimer); pauseTimer = undefined; el.hidden = true; return; }
      el.style.backgroundImage = info.backdrop ? 'linear-gradient(90deg, rgba(0,0,0,.88) 0%, rgba(0,0,0,.55) 60%, rgba(0,0,0,.35) 100%), url("' + info.backdrop + '")' : '';
      q('.lp-pause-logo').innerHTML = info.logo ? '<img src="' + esc(info.logo) + '" alt="' + esc(info.title) + '">' : '<span>' + esc(info.title) + '</span>'; // eslint-disable-line laststream/no-html-sink -- logo et titre échappés par esc()
      q('.lp-pause-ep').textContent = info.episode || '';
      q('.lp-pause-syn').textContent = info.synopsis || '';
    },
    setMarks(marks: UiMark[]) {
      const el = q('.lp-marks');
      const key = JSON.stringify(marks);
      if (el.dataset.key === key) return;
      el.dataset.key = key;
      markList = marks;
      el.innerHTML = marks.map((m) => '<i class="lp-mark lp-mark-' + m.kind + '" title="' + MARK_LABEL[m.kind] + '" style="left:' + m.from * 100 + '%;width:' + Math.max(0.4, (m.to - m.from) * 100) + '%"></i>').join(''); // eslint-disable-line laststream/no-html-sink -- gabarit local, valeurs numériques et libellés fixes
    },
    /**
     * Chapitres automatiques (LAST-1737) : `list` = { from, to } en fractions de la durée, `label`, `quote` ; la barre est
     * coupée à chaque changement de scène et l'aperçu au survol nomme la scène. Liste vide : barre d'origine.
     */
    setChapters(list: UiChapter[]) {
      const el = q('.lp-chaps');
      const key = JSON.stringify(list);
      if (el.dataset.key === key) return;
      el.dataset.key = key;
      chapList = list;
      el.replaceChildren();
      for (const c of list.slice(1)) {
        const cut = document.createElement('i');
        cut.className = 'lp-chap-cut';
        cut.style.left = c.from * 100 + '%';
        el.append(cut);
      }
      if (list.length) {
        const hl = document.createElement('b');
        hl.className = 'lp-chap-hl';
        hl.hidden = true;
        el.append(hl);
      }
    },
    /** Marqueurs des notes sur la piste (groupes de `clusterNotes`) ; un clic amène la lecture à la note. */
    setNoteMarkers(clusters: NoteCluster[]) {
      const own = {
        mine: (n: Note) => n.author.pid === h.myPid(),
        onMenu: (anchor: HTMLButtonElement, notes: Note[]) => {
          if (noteMenu.isOpen() && noteMenu.anchorPos() === anchor.dataset.pos) { api.closeNoteMenu(false); return; }
          api.closeMark(false); api.closePanel(true); api.closeReact(false); api.closeCinemaMenu(false);
          wake();
          noteMenu.open(anchor, notes, root);
          syncOpeners();
        },
      };
      const layer = q('.lp-notes');
      // Le rendu remplace tous les repères : le focus d'un repère (clavier, lecteur d'écran) est rendu au même repère, ou au plus proche.
      const keep = layer.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.pos : null;
      renderNoteMarkers(layer, clusters, (pos) => h.seekTo(pos), own);
      if (keep != null) focusNoteMarker(keep);
      if (noteMenu.isOpen()) noteMenu.refresh(clusters.flatMap((c) => c.notes));
    },
    /** « Réagir ici » n'apparaît qu'avec le social disponible (jamais pour un profil enfant). */
    setNotesAvailable(ok: boolean) {
      reactBtn.hidden = !ok;
      if (!ok) api.closeReact(false);
    },
    /** Le marquage de segment n'existe qu'avec un épisode identifié et un serveur configuré. */
    setMarkAvailable(ok: boolean) {
      markBtn.hidden = !ok;
      if (!ok) api.closeMark(false);
    },
    /** Ouvre le marquage sur la barre : poignées de début et de fin, type, Envoyer. */
    openMark() {
      api.closeNoteMenu(false);
      if (!last || !Number.isFinite(last.duration) || last.duration <= 0) return;
      api.closePanel(true);
      api.closeReact(false);
      api.closeCinemaMenu(false);
      wake();
      mark.open(last.time);
      syncOpeners();
    },
    closeMark(back?: boolean) { mark.close(!!back); },
    isMarkOpen: () => mark.isOpen(),
    isReactOpen: () => react.isOpen(),
    /** Bulle brève à la lecture d'une note : elle disparaît seule après ~4 s et ne capte pas les clics. */
    showNoteFlash(note: Note) {
      if (note.kind === 'emoji') { fxQueue.push({ emoji: note.body, name: note.author.handle.name }); return; }
      const node = noteFlashEl(note);
      flash.append(node);
      while (flash.childElementCount > 3) (flash.firstElementChild as Element).remove();
      const t = setTimeout(() => { flashTimers.delete(t); node.remove(); }, 4000);
      flashTimers.add(t);
    },
    /** Popover « Réagir ici » pour la position `pos` (secondes), figée à l'ouverture. */
    openReact(pos: number, opts?: ReactOpts) {
      api.closeNoteMenu(false);
      reactPos = pos;
      api.closeMark(false);
      api.closePanel(true);
      api.closeCinemaMenu(false);
      wake();
      react.open(formatClock(pos), opts);
      syncOpeners();
    },
    // ---------- Social v3 : carte de chaleur, anti-spoiler, puce « regarde aussi », mode cinéma ----------
    /** Carte de chaleur au-dessus de la barre : barres { h (0..1), level (0..3) } ; liste vide = masquée. */
    setHeat(bars: HeatBar[]) {
      heat.replaceChildren();
      heat.hidden = !bars.length;
      for (const b of bars) {
        const i = document.createElement('i');
        i.className = 'lp-heat-b lv' + b.level;
        i.style.height = Math.max(2, Math.round(b.h * 22)) + 'px';
        heat.append(i);
      }
    },
    /** Position de lecture sur la carte (les tranches suivantes sont estompées si antiSpoiler) et marqueurs estompés. */
    setSocialTime(time: number, duration: number, antiSpoiler: boolean) {
      fadeFutureMarkers(q('.lp-notes'), time, antiSpoiler);
      const bars = heat.children;
      const at = antiSpoiler ? bucketAt(time, duration, bars.length) : bars.length;
      for (let i = 0; i < bars.length; i++) (bars[i] as Element).classList.toggle('is-future', antiSpoiler && i > at);
    },
    /** Classes de masquage du social (mode cinéma ou « messages seulement ») : voir social-player.css. */
    setSocialHidden(hidden: ReadonlySet<string>) {
      for (const k of ['notes', 'markers', 'friendsPresence']) root.classList.toggle('lp-hide-' + k, hidden.has(k));
    },
    /** « X regarde aussi · 1:12:20 [Se caler sur elle] » ; null = retirée. */
    setFriendChip(info: FriendChip | null) {
      const chip = q('.lp-watchchip');
      if (!info) { chip.hidden = true; return; }
      const first = chip.hidden;
      chip.hidden = false;
      const av = q('.lp-wc-av');
      av.textContent = info.initial;
      av.style.background = info.color;
      const t = q('.lp-wc-t');
      t.textContent = '';
      t.append(info.name + (info.more ? ' et ' + info.more + (info.more > 1 ? ' autres' : ' autre') : '') + ' ' + tr('regarde{v} aussi ·', { v: (info.more ? 'nt' : '') }) + ' ', Object.assign(document.createElement('b'), { textContent: formatClock(info.pos) }));
      const go = q('.lp-wc-go');
      go.textContent = tr('Se caler sur elle');
      go.setAttribute('aria-label', tr('Se caler sur {name} à {pos}', { name: info.name, pos: formatClock(info.pos) }));
      go.dataset.pos = String(info.pos);
      if (first) { chip.classList.add('is-in'); wake(); }
    },
    setSocialButtons({ cinema, share }: { cinema: boolean; share: boolean }) {
      cinemaBtn.hidden = !cinema;
      q('[data-role="share"]').hidden = !share;
      if (!cinema) api.closeCinemaMenu(false);
    },
    setCinemaActive(on: boolean) {
      cinemaBtn.classList.toggle('is-active', on);
      cinemaBtn.setAttribute('aria-pressed', String(on));
      cinemaBtn.setAttribute('aria-label', on ? tr('Mode cinéma actif') : tr('Mode cinéma : couper le social'));
    },
    setCinemaIndicator(count: number | null) { cinemaInd.set(count); },
    openCinemaMenu(model: CinemaModel) { api.closeMark(false); api.closePanel(true); api.closeReact(false); api.closeNoteMenu(false); wake(); cinemaMenu.open(model); syncOpeners(); },
    renderCinemaMenu(model: CinemaModel) { cinemaMenu.render(model); },
    closeCinemaMenu(back?: boolean) {
      if (!cinemaMenu.isOpen()) return;
      cinemaMenu.close();
      syncOpeners();
      if (back && !root.hidden) cinemaBtn.focus({ preventScroll: true });
    },
    isCinemaMenuOpen: () => cinemaMenu.isOpen(),
    showCinemaSummary(s: MissedSummary) { wake(); cinemaSum.show(s); },
    hideCinemaSummary() { cinemaSum.hide(); },
    /** Ferme le menu Modifier / Supprimer ; `back` rend le focus au marqueur de la note. */
    closeNoteMenu(back?: boolean) {
      if (!noteMenu.isOpen()) return;
      const pos = noteMenu.anchorPos();
      noteMenu.close();
      syncOpeners();
      if (back && !root.hidden) focusNoteMarker(pos);
    },
    /** Ferme le popover ; `back` rend le focus au bouton « Réagir ici ». */
    closeReact(back?: boolean) {
      if (!react.isOpen()) return;
      react.close();
      syncOpeners();
      if (back && !root.hidden) reactBtn.focus({ preventScroll: true });
    },
    setSeries(isSeries: boolean, hasNext: boolean) {
      q('[data-role="episodes"]').hidden = !isSeries;
      q('[data-role="next"]').hidden = !hasNext;
    },
    setPipAvailable(ok: boolean) { q('[data-role="pip"]').hidden = !ok; },
    /** « Qui est à l'écran ? » : lecteur web avec un casting illustré (voir sessionWho.ts). */
    setWhoAvailable(ok: boolean) { q('[data-role="who"]').hidden = !ok; },
    /** Bouton « Caster » : un appareil Chromecast est visible et la source est lue dans la page. */
    setCastAvailable(ok: boolean) { q('[data-role="cast"]').hidden = !ok; },
    /** Écran de diffusion : { label, time, duration, paused, backdrop } pendant la lecture sur le téléviseur, null sinon. */
    setCasting(c: CastingInfo | null) {
      const el = q('.lp-cast');
      const was = !el.hidden;
      root.classList.toggle('is-casting', !!c);
      q('[data-role="cast"]').classList.toggle('is-active', !!c);
      el.hidden = !c;
      if (!c) return;
      q('.lp-cast-t').textContent = c.label;
      q('.lp-cast-time').textContent = c.duration > 0 ? formatClock(c.time) + ' / ' + formatClock(c.duration) : formatClock(c.time);
      q('[data-act="cast-toggle"]').textContent = c.paused ? tr('Lecture') : tr('Pause');
      el.style.backgroundImage = c.backdrop ? 'linear-gradient(rgba(0,0,0,.78), rgba(0,0,0,.78)), url("' + c.backdrop + '")' : '';
      // Focus prêt pour la télécommande et le clavier à l'ouverture de l'écran.
      if (!was && !panelName) q('[data-act="cast-here"]').focus({ preventScroll: true });
    },
    setSkip(seg: Pick<SkipSegment, 'kind' | 'inferred'> | null) {
      const b = q('.lp-skip');
      if (!seg) { b.hidden = true; q('.lp-skipno').hidden = true; return; }
      const wasHidden = b.hidden;
      const key = seg.kind + (seg.inferred ? '?' : '');
      if (wasHidden || b.dataset.kind !== key) { b.dataset.kind = key; b.innerHTML = LI.skip + '<span>' + esc(skipLabel(seg)) + '</span>'; } // eslint-disable-line laststream/no-html-sink -- libellé échappé par esc()
      const no = q('.lp-skipno');
      no.hidden = !seg.inferred;
      no.textContent = seg.kind === 'intro' ? tr('Ce n’est pas l’intro') : seg.kind === 'recap' ? tr('Ce n’est pas le récap') : tr('Ce n’est pas ça');
      b.hidden = false;
      // Focus prêt pour la télécommande (Entrée) dès l'apparition, sans voler le focus d'un panneau ou d'une fenêtre ouverts.
      if (wasHidden && !panelName && !document.querySelector('#modal:not([hidden])')) b.focus({ preventScroll: true });
    },
    /** « Fin à 23 h 52 » à côté du temps (LAST-1703) ; texte vide : masqué. Réécrit seulement quand la minute change. */
    setEndsAt(text: string) {
      const el = q('.lp-ends');
      if (el.textContent !== text) el.textContent = text;
      el.hidden = !text;
    },
    /** Carte « épisode suivant » : { title, still, countdown, ratio, kicker?, playLabel?, note?, late? }. `late` : rappel du soir, « On continue » / « Arrêter là ». */
    setNextCard(card: NextCard | null) {
      const el = q('.lp-next');
      if (!card) { el.hidden = true; el.dataset.key = ''; el.classList.remove('is-late'); return; }
      const key = [card.title, card.still, card.countdown, card.kicker, card.note].join('|');
      const lateNew = !!card.late && !el.classList.contains('is-late');
      if (el.dataset.key !== key) {
        el.dataset.key = key;
        const r = 20;
        const c = 2 * Math.PI * r;
        const ring = card.countdown !== null
          ? '<span class="lp-ring" aria-label="' + tr('Lancement dans {countdown} secondes', { countdown: card.countdown }) + '"><svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="' + r + '" class="lp-ring-bg"/><circle cx="24" cy="24" r="' + r + '" class="lp-ring-fg" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + (c * (1 - card.ratio)).toFixed(1) + '" transform="rotate(-90 24 24)"/></svg><b>' + card.countdown + '</b></span>'
          : '';
        el.innerHTML = '<span class="lp-next-still">' + (card.still ? '<img src="' + esc(card.still) + '" alt="">' : '') + ring + '</span>' + // eslint-disable-line laststream/no-html-sink -- textes de la carte échappés par esc()
          '<div class="lp-next-body"><p class="lp-next-k">' + esc(card.kicker || tr('Épisode suivant')) + '</p><p class="lp-next-t">' + esc(card.title) + '</p>' +
          (card.note ? '<p class="lp-next-note">' + esc(card.note) + '</p>' : '') +
          '<div class="lp-next-actions"><button type="button" class="btn btn-primary" data-act="next" aria-label="' + esc(card.late ? tr('On continue avec l’épisode suivant') : tr('Lire maintenant') + ' ' + (card.playLabel ? tr('la partie suivante') : tr('l’épisode suivant'))) + '">' + LI.next + esc(card.playLabel || tr('Lire maintenant')) + '</button>' +
          (card.late
            ? '<button type="button" class="btn btn-ghost" data-act="close" aria-label="' + tr('Arrêter là pour ce soir') + '">' + tr('Arrêter là') + '</button>'
            : '<button type="button" class="btn btn-ghost" data-act="next-dismiss" aria-label="' + tr('Regarder le générique') + '">' + tr('Générique') + '</button>') + '</div></div>';
      }
      el.classList.toggle('is-late', !!card.late);
      el.hidden = false;
      // Rappel du soir : « On continue » prêt pour la télécommande (OK), sans voler le focus d'un panneau ou d'une fenêtre.
      if (lateNew && !panelName && !document.querySelector('#modal:not([hidden])')) { const b = el.querySelector<HTMLElement>('[data-act="next"]'); if (b) b.focus({ preventScroll: true }); }
    },
    /** Films, au générique : « Plus d'infos » et « Recommandés ». */
    setEndRow(show: boolean) {
      const el = q('.lp-endrow');
      if (!show) { el.hidden = true; return; }
      if (el.hidden) el.innerHTML = '<p class="lp-next-k">' + tr('Terminé ?') + '</p><div><button type="button" class="btn btn-primary" data-act="more-info">' + tr('Plus d’infos') + '</button><button type="button" class="btn btn-ghost" data-act="recs">' + tr('Recommandés') + '</button><button type="button" class="btn btn-ghost" data-act="end-dismiss">' + tr('Regarder le générique') + '</button></div>';
      el.hidden = false;
    },
    setResume(pos: number | null) {
      const el = q('.lp-resume');
      if (pos === null) { el.hidden = true; return; }
      el.innerHTML = '<p>' + tr('Tu en étais à <strong>{pos}</strong>', { pos: formatClock(pos) }) + '</p><div><button type="button" class="btn btn-primary" data-act="resume">' + tr('Reprendre à {pos}', { pos: formatClock(pos) }) + '</button><button type="button" class="btn btn-ghost" data-act="restart">' + tr('Recommencer') + '</button></div>'; // eslint-disable-line laststream/no-html-sink -- gabarit fixe, heure formatée
      el.hidden = false;
      const b = el.querySelector<HTMLElement>('[data-act="resume"]');
      if (b) b.focus({ preventScroll: true });
    },
    /** Sous-titre à l'écran. `bottomHtml` : second sous-titre (mode apprentissage) : la langue apprise (`htmlText`) en haut,
     * plus petite et en italique, la langue principale dessous. */
    setCue(htmlText: string, cue: unknown, bottomHtml = '') {
      const el = q('.lp-subs'), style = cue as CueStyle;
      const dual = !!(htmlText && bottomHtml);
      el.className = 'lp-subs bg-' + style.background + ' c-' + style.color + (dual ? ' is-dual' : '');
      el.style.setProperty('--subs-pos', style.position + '%');
      el.style.setProperty('--subsize', String(style.size / 100));
      const key = htmlText + '\u0000' + bottomHtml;
      if (el.dataset.html === key) return;
      el.dataset.html = key;
      if (dual) el.innerHTML = '<span class="lp-sub-top">' + htmlText + '</span><span class="lp-sub-bot">' + bottomHtml + '</span>'; // eslint-disable-line laststream/no-html-sink -- cues échappées par cueHtml (subs.ts)
      else { const one = htmlText || bottomHtml; el.innerHTML = one ? '<span>' + one + '</span>' : ''; } // eslint-disable-line laststream/no-html-sink -- cues échappées par cueHtml (subs.ts)
    },
    /** Note persistante sur l'image (ex. « Son DTS non pris en charge ») ; `link` { label, href } ajoute un lien ; vide : masquée. */
    setSoundNote(text?: string, link?: UiLink) {
      const el = q('.lp-sndnote');
      el.textContent = text || '';
      if (text && link) {
        const a = document.createElement('a');
        a.href = link.href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = link.label;
        el.append(' · ', a);
      }
      el.hidden = !text;
    },
    /** Message bref ; `action` { label, run } ajoute un bouton (ex. « Annuler »). */
    toast(msg: string, ms = 3200, action?: ToastAction) {
      const t = q('.lp-toast');
      q('.lp-toast-t').textContent = msg;
      const a = q<HTMLButtonElement>('.lp-toast-a');
      a.hidden = !action;
      a.onclick = action ? () => { t.classList.remove('is-on'); action.run(); } : null;
      if (action) a.textContent = action.label;
      t.classList.add('is-on');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => t.classList.remove('is-on'), ms);
    },
    togglePanel(name: string) {
      const real = PANEL_ALIAS[name] || name;
      const explicit = name === 'audio' || name === 'subtitles';
      if (explicit) focusCol = name === 'audio' ? 'audio' : 'subs';
      if (panelName === real) { if (explicit) api.focusColumn(focusCol); else api.closePanel(); } else api.openPanel(name);
    },
    openPanel(name: string) {
      const real = PANEL_ALIAS[name] || name;
      api.closeMark(false);
      if (name === 'audio' || name === 'subtitles') focusCol = name === 'audio' ? 'audio' : 'subs';
      panelName = real;
      panel.hidden = false;
      root.classList.add('has-panel', 'is-ui');
      h.panelOpened(real);
      renderPanel();
      syncOpeners();
      if (real === 'tracks') api.focusColumn(focusCol);
      else {
        const first = panel.querySelector<HTMLElement>('.is-on') || panel.querySelector<HTMLElement>('button:not([disabled])');
        if (first) first.focus({ preventScroll: true });
      }
    },
    focusColumn(col: string) {
      const c = panel.querySelector('[data-col="' + col + '"]');
      const t = c && (c.querySelector<HTMLElement>('.lp-opt.is-on') || c.querySelector<HTMLElement>('button:not([disabled])'));
      if (t) t.focus({ preventScroll: true });
    },
    /** Panneau dont le contenu est fourni par l'appelant (sélecteur de sources) ; renvoie l'élément hôte. */
    mountPanel(name: string, title: string) {
      panelName = name;
      panel.hidden = false;
      panel.className = 'lp-panel is-wide is-host';
      syncBarHeight();
      root.classList.add('has-panel', 'is-ui');
      panel.innerHTML = head(title) + '<div class="lp-host"></div>'; // eslint-disable-line laststream/no-html-sink -- titre échappé par head()
      syncOpeners();
      return panel.querySelector('.lp-host') as HTMLElement;
    },
    refreshPanel() { if (panelName) renderPanel(); },
    closePanel(silent?: boolean) {
      if (!panelName) return;
      const was = panelName;
      panelName = null;
      panel.hidden = true;
      panel.innerHTML = '';
      panel.className = 'lp-panel';
      root.classList.remove('has-panel');
      syncOpeners();
      if (!silent) { api.focusFirst(); if (h.panelClosed) h.panelClosed(was); }
    },
    /** Déplacement au clavier / à la télécommande dans le panneau ouvert. */
    navPanel(dir: string) {
      if (panelName === 'sources') return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>('button:not([disabled]), select'));
      if (!items.length) return;
      const cur = document.activeElement as HTMLElement | null;
      const i = items.indexOf(cur as HTMLElement);
      const step = dir === 'up' || dir === 'left' ? -1 : 1;
      const horizontal = cur && (cur.classList.contains('lp-chip') || cur.tagName === 'SELECT');
      if (horizontal && (dir === 'left' || dir === 'right')) {
        const sib = items[i + step];
        if (sib && sib.classList.contains('lp-chip')) sib.focus();
        return;
      }
      if (dir === 'left' || dir === 'right') {
        if (panelName === 'tracks' && cur) {
          const col = cur.closest<HTMLElement>('[data-col]');
          const want = dir === 'left' ? 'audio' : 'subs';
          if (col && col.dataset.col !== want) { api.focusColumn(want); return; }
          if (dir === 'right') return;
        }
        if (dir === 'left') api.closePanel();
        return;
      }
      // Haut / bas : reste dans la colonne courante pour le panneau à deux colonnes.
      const colEl = panelName === 'tracks' && cur ? cur.closest('[data-col]') : null;
      const scope = colEl ? Array.from(colEl.querySelectorAll<HTMLElement>('button:not([disabled])')) : items;
      const j = scope.indexOf(cur as HTMLElement);
      (scope[(j + step + scope.length) % scope.length] as HTMLElement).focus();
    },
  };
  panel.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-act]') : null;
    if (b && b.dataset.act === 'panel-close') { e.stopPropagation(); api.closePanel(); }
  });
  bindEpisodeFold(panel);
  return api;
}
