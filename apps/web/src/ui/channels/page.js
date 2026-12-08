/* Chaînes YouTube et Twitch (LAST-1738, flag « youtube-twitch ») : pages chargées à la demande.
 *  - #/chaines[/yt|/tw] : suivre des chaînes (adresse, @pseudo, login Twitch, import des abonnements Google Takeout) ;
 *  - #/video/yt/<id>    : une vidéo dans le lecteur officiel YouTube (youtube-nocookie), publicités comprises ;
 *  - #/live/tw/<login>  : un live dans le lecteur officiel Twitch, avec le chat officiel en panneau masquable (touche C) ;
 *  - #/chaines/tv       : mode TV, les vidéos s'enchaînent comme une chaîne ; ▲▼ change de chaîne, ◀▶ de vidéo.
 * Le serveur ne relaie aucune vidéo : tout passe par les lecteurs intégrés des plateformes et leurs règles. */
import { avatarHTML, laterCardHTML, paintAvatars, videoCardHTML } from './cards.js';
import { showStreaming } from './streaming.js';
import {
  browseChannels, followChannel, followMany, getChannels, getLaterVideos, isLaterVideo, isTwitchLogin, isYoutubeVideoId, loadAvatars, loadChannels, loadFeed, MAX_CHANNELS,
  onChannelsChange, parseTakeoutCsv, rememberAvatars, removeLaterVideo, resolveChannel, searchChannels, unfollowChannel, YT_THEMES,
} from '../../data/channels';
import { channelsOn } from '../../data/flags';
import { intlLocale, N_, t as tr } from '../../i18n';
import { removeVideoResume, saveVideoResume, videoResumeAt } from '../../data/videoResume';
import { LI } from '../../player/icons.js';
import { detailEl, toastError } from '../dom.js';
import { teardownFiche } from '../fiche.js';
import { topBar } from '../fragments.js';
import { streamingTabsHTML } from '../hubTabs.js';
import { ICON } from '../icons.js';
import { goBack } from '../router.js';
import { state } from '../state.js';
import { esc } from '../util.js';

/** Nettoyage de la page affichée (lecteurs, écouteurs) : appelé en la quittant. */
let cleanup = null;
const view = { tab: 'yt', msg: '', err: false, busy: false };
/** Recherche et découverte : `q` vide = thème (YouTube) ou lives en français (Twitch). `hits` null = en cours. */
const disc = { q: '', theme: 'sciences', hits: null, twitch: true, failed: false, key: '' };
let discToken = 0;
let typeTimer = 0;

const THEME_LABELS = {
  sciences: N_('Sciences'), jeux: N_('Jeux vidéo'), humour: N_('Humour'), cuisine: N_('Cuisine'), tech: N_('Tech'),
  histoire: N_('Histoire'), cinema: N_('Cinéma'), musique: N_('Musique'), actu: N_('Actualité'), sport: N_('Sport'),
};

/** Une adresse ou un @pseudo se suit directement ; le reste est une recherche par nom. */
const looksLikeLink = (q) => /[/.]|^@/.test(q.trim()) || /^UC[A-Za-z0-9_-]{22}$/.test(q.trim());

export function teardownChannels() {
  if (cleanup) { const f = cleanup; cleanup = null; f(); }
}

function off() {
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
  detailEl.innerHTML = topBar(false) + '<div class="ch-page"><p class="row-msg">' + tr('Les chaînes YouTube et Twitch ne sont pas disponibles pour le moment.') + '</p></div>';
}

// ---------- Mes chaînes ----------

function manageHTML() {
  const list = getChannels();
  const yt = view.tab === 'yt';
  const tab = (id, label) => '<button type="button" class="ch-tab" role="tab" data-ch-tab="' + id + '" aria-selected="' + (view.tab === id) + '">' + label + '</button>';
  const rows = list.length
    ? list.map((c) => '<div class="ch-item">' + avatarHTML(c.id, c.n) + '<div class="ch-item-t"><strong>' + esc(c.n) + '</strong><span class="ch-hint">' + (c.p === 'yt' ? 'YouTube' : 'Twitch') + '</span></div>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-ch-unfollow="' + c.p + ':' + esc(c.id) + '" aria-label="' + esc(tr('Ne plus suivre {name}', { name: c.n })) + '">' + tr('Ne plus suivre') + '</button></div>').join('')
    : '<p class="ch-msg">' + tr('Aucune chaîne pour l’instant.') + '</p>';
  return topBar(false, streamingTabsHTML('chaines')) + '<article class="ch-page" aria-labelledby="ch-h1"><header><h1 id="ch-h1" tabindex="-1">' + tr('Mes chaînes') + '</h1>' +
    '<p class="ch-lead">' + tr('Les nouvelles vidéos et les lives de tes chaînes arrivent sur l’accueil. Tout se lit dans les lecteurs officiels de YouTube et de Twitch : les publicités et les règles des créateurs restent les leurs.') + '</p></header>' +
    '<section class="ch-box" aria-labelledby="ch-add-h"><h2 id="ch-add-h">' + tr('Ajouter une chaîne') + '</h2>' +
    '<div class="ch-tabs" role="tablist">' + tab('yt', 'YouTube') + tab('tw', 'Twitch') + '</div>' +
    '<form class="ch-add ch-search" data-ch-form role="search"><label class="sr-only" for="ch-q">' + (yt ? tr('Cherche une chaîne YouTube, ou colle son lien') : tr('Cherche un streamer Twitch, ou colle son lien')) + '</label>' +
    '<span class="ch-search-f"><span class="ch-search-i" aria-hidden="true">' + ICON.search + '</span>' +
    '<input id="ch-q" class="set-input" name="q" type="search" autocomplete="off" spellcheck="false" placeholder="' + esc(yt ? tr('Cherche une chaîne YouTube, ou colle son lien') : tr('Cherche un streamer Twitch, ou colle son lien')) + '"></span>' +
    '<button type="submit" class="btn btn-primary"' + (view.busy ? ' disabled' : '') + '>' + (view.busy ? tr('Recherche…') : tr('Chercher')) + '</button></form>' +
    '<p class="ch-msg' + (view.err ? ' is-err' : '') + '" role="status">' + esc(view.msg) + '</p>' +
    '<div id="ch-results" class="ch-disc">' + discHTML() + '</div>' +
    (yt
      ? '<div class="ch-add"><span class="btn btn-ghost ch-file">' + tr('Importer mes abonnements YouTube') + '<input type="file" accept=".csv,text/csv" data-ch-import aria-label="' + esc(tr('Importer mes abonnements YouTube')) + '"></span></div>' +
        '<p class="ch-hint">' + tr('Dans Google Takeout, exporte « YouTube et YouTube Music », puis choisis le fichier subscriptions.csv. Il reste sur cet appareil : rien n’est lu sur ton compte Google.') + '</p>'
      : '<p class="ch-hint">' + tr('Les lives de tes streamers apparaissent dans « En direct maintenant » dès qu’ils démarrent.') + '</p>') +
    '</section>' +
    '<section class="ch-box" aria-labelledby="ch-list-h"><h2 id="ch-list-h">' + tr('Chaînes suivies') + ' <span class="ch-hint">' + list.length + ' / ' + MAX_CHANNELS + '</span></h2>' +
    '<div class="ch-list">' + rows + '</div>' +
    (list.length ? '<a class="btn btn-primary" style="align-self:flex-start" href="#/chaines/tv" data-go>' + tr('Lancer le mode TV') + '</a>' : '') +
    '</section>' + laterSectionHTML() + '</article>';
}

/** Carte d'une chaîne trouvée : image, nom, abonnés ou jeu, bouton Suivre (ou Suivie, qui retire). */
function hitHTML(h, followed) {
  const on = followed.has(h.platform + ':' + h.id);
  return '<div class="ch-hit">' + '<span class="ch-hit-ava' + (h.live ? ' is-live' : '') + '">' + avatarHTML(h.id, h.name, 'ch-ava ch-ava-xl') + '</span>' +
    (h.live ? '<span class="ch-hit-live">' + tr('EN DIRECT') + '</span>' : '') +
    '<strong class="ch-hit-n">' + esc(h.name) + '</strong><span class="ch-hint ch-hit-m">' + esc(h.meta || (h.platform === 'yt' ? 'YouTube' : 'Twitch')) + '</span>' +
    '<button type="button" class="btn btn-sm ' + (on ? 'btn-ghost is-on' : 'btn-primary') + '" data-ch-follow="' + h.platform + ':' + esc(h.id) + '" aria-pressed="' + on + '" aria-label="' +
    esc(on ? tr('Ne plus suivre {name}', { name: h.name }) : tr('Suivre {name}', { name: h.name })) + '">' + (on ? '✓ ' + tr('Suivie') : tr('Suivre')) + '</button></div>';
}

/** Résultats de la recherche, sinon la découverte (thèmes YouTube, lives Twitch en français). */
function discHTML() {
  const yt = view.tab === 'yt';
  const followed = new Set(getChannels().map((c) => c.p + ':' + c.id));
  const title = disc.q ? tr('Résultats pour « {q} »', { q: disc.q }) : yt ? tr('À découvrir') : tr('En direct en français');
  const chips = !disc.q && yt
    ? '<div class="ch-tabs ch-themes" role="tablist" aria-label="' + esc(tr('Thèmes')) + '">' + YT_THEMES.map((id) => '<button type="button" class="ch-tab" role="tab" data-ch-theme="' + id + '" aria-selected="' + (disc.theme === id) + '">' + tr(THEME_LABELS[id]) + '</button>').join('') + '</div>'
    : '';
  let body;
  if (!yt && !disc.twitch) body = '<p class="ch-msg">' + tr('La recherche Twitch n’est pas encore disponible sur ce serveur. Tape le nom exact du streamer puis Entrée pour le suivre.') + '</p>';
  else if (disc.failed) body = '<p class="ch-msg is-err">' + tr('La recherche ne répond pas pour le moment. Réessaie dans un instant, ou colle le lien de la chaîne.') + '</p>';
  else if (disc.hits === null) body = '<div class="ch-hits" aria-busy="true">' + '<span class="ch-hit sk"></span>'.repeat(8) + '</div>';
  else if (!disc.hits.length) body = '<p class="ch-msg">' + (disc.q ? tr('Aucune chaîne trouvée. Essaie un autre nom, ou colle son lien.') : tr('Rien à montrer pour le moment.')) + '</p>';
  else body = '<div class="ch-hits" data-nav>' + disc.hits.map((h) => hitHTML(h, followed)).join('') + '</div>';
  return '<div class="ch-disc-head"><h3>' + esc(title) + '</h3>' + (disc.q ? '<button type="button" class="btn btn-ghost btn-sm" data-ch-clear>' + tr('Effacer') + '</button>' : '') + '</div>' + chips + body;
}

function paintDisc() {
  const slot = detailEl.querySelector('#ch-results');
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
  if (slot) slot.innerHTML = discHTML();
}

/** Charge les chaînes à montrer (recherche `disc.q`, sinon découverte), une seule fois par clé. */
function loadDisc(force = false) {
  const p = view.tab === 'tw' ? 'tw' : 'yt';
  const key = p + '|' + (disc.q ? 'q:' + disc.q.toLowerCase() : p === 'yt' ? 't:' + disc.theme : 'live');
  if (!force && key === disc.key && disc.hits !== null && !disc.failed) { paintDisc(); return; }
  disc.key = key;
  disc.hits = null;
  disc.failed = false;
  paintDisc();
  const mine = ++discToken;
  (disc.q ? searchChannels(disc.q, p) : browseChannels(p, disc.theme)).then((r) => {
    if (mine !== discToken) return;
    disc.hits = r.hits;
    disc.twitch = r.twitch;
    paintDisc();
  }, () => {
    if (mine !== discToken) return;
    disc.failed = true;
    paintDisc();
  });
}

function setQuery(raw) {
  const q = raw.trim();
  if (looksLikeLink(q)) return;
  const next = q.length >= 2 ? q : '';
  if (next === disc.q) return;
  disc.q = next;
  loadDisc();
}

async function toggleFollow(key) {
  const [p, id] = key.split(':');
  const plat = p === 'tw' ? 'tw' : 'yt';
  if (getChannels().some((c) => c.p === plat && c.id === id)) { await unfollowChannel(plat, id || ''); return; }
  const h = (disc.hits || []).find((x) => x.platform === plat && x.id === id);
  if (!h) return;
  rememberAvatars([h]);
  const ok = await followChannel({ p: plat, id: h.id, n: h.name });
  view.msg = ok ? tr('{name} est suivie.', { name: h.name }) : tr('Tu suis déjà {n} chaînes, le maximum.', { n: MAX_CHANNELS });
  view.err = !ok;
  paintManage('[data-ch-follow="' + key.replace(/"/g, '') + '"]');
}

function laterSectionHTML() {
  const list = getLaterVideos();
  if (!list.length) return '';
  return '<section class="ch-box" aria-labelledby="ch-later-h"><h2 id="ch-later-h">' + tr('Vidéos à regarder plus tard') + '</h2><div class="ch-row" data-nav>' + list.map(laterCardHTML).join('') + '</div></section>';
}

function paintManage(focusSel) {
  if (state.kind !== 'channels') return;
  const keep = detailEl.querySelector('#ch-q');
  const value = keep instanceof HTMLInputElement ? keep.value : '';
  if (!focusSel && keep && document.activeElement === keep) focusSel = '#ch-q';
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc()
  detailEl.innerHTML = manageHTML();
  const q = detailEl.querySelector('#ch-q');
  if (q instanceof HTMLInputElement) q.value = value;
  if (focusSel) detailEl.querySelector(focusSel)?.focus({ preventScroll: true });
  void loadAvatars().then((got) => { if (got && state.kind === 'channels') paintAvatars(detailEl); });
}

async function submitFollow(raw) {
  const q = raw.trim();
  if (!q) return;
  view.busy = true; view.msg = ''; view.err = false;
  paintManage('#ch-q');
  try {
    const ch = await resolveChannel(q, view.tab === 'tw' ? 'tw' : 'yt');
    rememberAvatars([ch]);
    const ok = await followChannel({ p: ch.platform, id: ch.id, n: ch.name });
    view.msg = ok ? tr('{name} est suivie.', { name: ch.name }) : tr('Tu suis déjà {n} chaînes, le maximum.', { n: MAX_CHANNELS });
    view.err = !ok;
    const input = detailEl.querySelector('#ch-q');
    if (ok && input instanceof HTMLInputElement) input.value = '';
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
    view.msg = code === 'invalid_channel' ? tr('Ce lien n’est pas celui d’une chaîne YouTube ou Twitch.') : code === 'channel_not_found' ? tr('Chaîne introuvable. Vérifie le lien ou le pseudo.') : tr('Impossible de trouver cette chaîne pour le moment. Réessaie dans un instant.');
    view.err = true;
  } finally {
    view.busy = false;
    paintManage('#ch-q');
  }
}

async function importCsv(file) {
  try {
    const list = parseTakeoutCsv(await file.text());
    if (!list.length) { view.msg = tr('Aucun abonnement trouvé dans ce fichier.'); view.err = true; paintManage(); return; }
    const added = await followMany(list);
    view.msg = tr('{n} chaînes ajoutées.', { n: added }); view.err = false;
  } catch (err) {
    view.msg = tr('Impossible de lire ce fichier.'); view.err = true;
    toastError(view.msg, err, 'chaines');
  }
  paintManage();
}

function showChannels(tab) {
  teardownChannels();
  teardownFiche();
  state.kind = 'channels';
  document.title = tr('Mes chaînes · Laststream');
  if (!channelsOn()) { off(); return; }
  if (tab === 'yt' || tab === 'tw') view.tab = tab;
  view.msg = '';
  disc.q = '';
  paintManage('#ch-h1');
  loadDisc();
  void loadChannels().then(() => paintManage());
  const unsub = onChannelsChange(() => paintManage());
  const onClick = (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t || !t.closest('.ch-page')) return;
    const tabB = t.closest('[data-ch-tab]');
    if (tabB) {
      view.tab = tabB.getAttribute('data-ch-tab') === 'tw' ? 'tw' : 'yt'; view.msg = ''; disc.q = '';
      paintManage('[data-ch-tab][aria-selected="true"]');
      loadDisc();
      return;
    }
    const theme = t.closest('[data-ch-theme]');
    if (theme) { disc.theme = theme.getAttribute('data-ch-theme') || 'sciences'; loadDisc(); detailEl.querySelector('[data-ch-theme="' + disc.theme + '"]')?.focus({ preventScroll: true }); return; }
    if (t.closest('[data-ch-clear]')) {
      disc.q = '';
      const q = detailEl.querySelector('#ch-q');
      if (q instanceof HTMLInputElement) { q.value = ''; q.focus(); }
      loadDisc();
      return;
    }
    const fol = t.closest('[data-ch-follow]');
    if (fol) {
      void toggleFollow(fol.getAttribute('data-ch-follow') || '').catch((err) => toastError(tr('Impossible de modifier tes chaînes.'), err, 'chaines'));
      return;
    }
    const un = t.closest('[data-ch-unfollow]');
    if (un) {
      const [p, id] = (un.getAttribute('data-ch-unfollow') || '').split(':');
      void unfollowChannel(p === 'tw' ? 'tw' : 'yt', id || '').catch((err) => toastError(tr('Impossible de modifier tes chaînes.'), err, 'chaines'));
    }
  };
  const onSubmit = (e) => {
    const form = e.target instanceof Element ? e.target.closest('[data-ch-form]') : null;
    if (!form) return;
    e.preventDefault();
    const q = form.querySelector('#ch-q');
    if (!(q instanceof HTMLInputElement) || view.busy) return;
    clearTimeout(typeTimer);
    // Un lien, un @pseudo, ou un nom Twitch exact quand la recherche Twitch n'est pas disponible : suivi direct.
    if (looksLikeLink(q.value) || (view.tab === 'tw' && !disc.twitch)) void submitFollow(q.value);
    else { disc.q = ''; setQuery(q.value); }
  };
  const onInput = (e) => {
    if (!(e.target instanceof HTMLInputElement) || e.target.id !== 'ch-q') return;
    const value = e.target.value;
    clearTimeout(typeTimer);
    typeTimer = window.setTimeout(() => setQuery(value), 350);
  };
  const onChange = (e) => {
    const input = e.target instanceof HTMLInputElement && e.target.matches('[data-ch-import]') ? e.target : null;
    const file = input?.files?.[0];
    if (file) void importCsv(file);
  };
  detailEl.addEventListener('click', onClick);
  detailEl.addEventListener('submit', onSubmit);
  detailEl.addEventListener('change', onChange);
  detailEl.addEventListener('input', onInput);
  cleanup = () => {
    unsub();
    clearTimeout(typeTimer);
    discToken++;
    detailEl.removeEventListener('input', onInput);
    detailEl.removeEventListener('click', onClick);
    detailEl.removeEventListener('submit', onSubmit);
    detailEl.removeEventListener('change', onChange);
  };
}

// ---------- Lecteurs officiels ----------

let ytApi = null;
/** API IFrame officielle de YouTube, chargée une fois à la première vidéo. */
function loadYoutubeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  ytApi ??= new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { if (typeof prev === 'function') prev(); resolve(window.YT); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => { ytApi = null; reject(new Error('youtube_api')); };
    document.head.appendChild(s);
  });
  return ytApi;
}

/** Lecteur YouTube dans `host` ; `onEnd` à la fin de la vidéo. Renvoie le lecteur (ou null si l'API n'a pas pu charger). */
async function youtubePlayer(host, id, { onEnd, onReady, onState, vars } = {}) {
  try {
    const YT = await loadYoutubeApi();
    if (!host.isConnected) return null;
    const div = document.createElement('div');
    host.replaceChildren(div);
    return new YT.Player(div, {
      videoId: id,
      host: 'https://www.youtube-nocookie.com',
      playerVars: { autoplay: 1, rel: 0, playsinline: 1, origin: location.origin, ...vars },
      events: {
        onReady: (e) => onReady?.(e.target),
        onStateChange: (e) => { onState?.(e.data); if (e.data === 0) onEnd?.(); },
      },
    });
  } catch {
    // API bloquée (bloqueur, réseau) : simple lecteur intégré, sans enchaînement automatique.
    // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
    if (host.isConnected) host.innerHTML = '<iframe src="https://www.youtube-nocookie.com/embed/' + esc(id) + '?autoplay=1&rel=0&playsinline=1" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen title="YouTube"></iframe>';
    return null;
  }
}

const CC_KEY = 'laststream.ch.cc';
const ccPref = () => { try { return localStorage.getItem(CC_KEY) === '1'; } catch { return false; } };
const lpBtn = (act, icon, label, extra = '', cls = '') => '<button type="button" class="lp-btn' + (cls ? ' ' + cls : '') + '" data-yt="' + act + '" aria-label="' + esc(label) + '" data-tip="' + esc(label) + '"' + extra + '>' + icon + '</button>';
const clock = (sec) => {
  const t = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const ss = String(t % 60).padStart(2, '0');
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + ss : m + ':' + ss;
};
const CC_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 10.5a2 2 0 1 0 0 3M16 10.5a2 2 0 1 0 0 3"/></svg>';

/**
 * Masquage automatique des barres (comme le lecteur des films) : visibles au mouvement, au toucher, au clavier et en pause.
 * Renvoie { wake, stop }.
 */
function idleBars(root, paused) {
  let timer = 0;
  const wake = () => {
    root.classList.add('is-ui');
    clearTimeout(timer);
    timer = window.setTimeout(() => { if (!paused() && !root.contains(document.activeElement && document.activeElement.closest('.lp-bottom'))) root.classList.remove('is-ui'); }, 3200);
  };
  root.addEventListener('pointermove', wake);
  root.addEventListener('pointerdown', wake);
  root.addEventListener('focusin', wake);
  wake();
  return { wake, stop: () => { clearTimeout(timer); root.removeEventListener('pointermove', wake); root.removeEventListener('pointerdown', wake); root.removeEventListener('focusin', wake); } };
}

/**
 * Vidéo YouTube dans le lecteur officiel (API IFrame, publicités comprises), habillée comme le lecteur des films : retour et titre
 * en haut, barre de lecture et boutons en bas (classes lp-* de player.css), sous-titres YouTube en bas de l'image. La position
 * est gardée pour « Reprendre la lecture ».
 */
function showVideo(id) {
  teardownChannels();
  teardownFiche();
  state.kind = 'channel-video';
  if (!channelsOn() || !isYoutubeVideoId(id)) { off(); return; }
  document.title = 'YouTube · Laststream';
  const later = isLaterVideo(id);
  const laterLabel = later ? tr('Retirer de « À regarder plus tard »') : tr('À regarder plus tard');
  const start = videoResumeAt(id);
  const known = getLaterVideos().find((x) => x.id === id);
  const meta = { t: known?.t || '', c: known?.c || '' };
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
  detailEl.innerHTML = '<div class="lp ch-lp is-ui" role="dialog" aria-modal="true" aria-label="YouTube"><div class="ch-frame" data-ch-frame></div>' +
    '<div class="ch-catch" data-yt="toggle" aria-hidden="true"></div>' +
    '<div class="lp-top">' + lpBtn('back', LI.back, tr('Retour (Échap)'), '', 'lp-close') +
      '<div class="lp-heading"><p class="lp-title" data-ch-title>' + esc(meta.t || 'YouTube') + '</p><p class="lp-sub" data-ch-sub>' + esc(meta.c || tr('Lecteur officiel YouTube')) + '</p></div>' +
      '<div class="lp-top-r">' + lpBtn('later', ICON.clock, laterLabel, ' data-ch-later="' + esc(id) + '" data-ch-t="' + esc(meta.t) + '" data-ch-c="' + esc(meta.c) + '" aria-pressed="' + later + '"') +
      '<a class="lp-btn" href="https://www.youtube.com/watch?v=' + esc(id) + '" target="_blank" rel="noopener noreferrer" aria-label="' + esc(tr('Ouvrir sur YouTube')) + '" data-tip="' + esc(tr('Ouvrir sur YouTube')) + '">' + LI.expand + '</a></div></div>' +
    '<div class="lp-center">' + lpBtn('toggle', LI.play, tr('Lecture / pause (Espace)'), ' data-role="bigplay"', 'lp-big lp-huge') + '</div>' +
    '<div class="lp-bottom"><div class="lp-seek" data-yt-seek role="slider" tabindex="0" aria-label="' + esc(tr('Position')) + '" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0">' +
      '<div class="lp-track"><span class="lp-buf"></span><span class="lp-played"></span></div><span class="lp-thumb"></span></div>' +
      '<div class="lp-row"><div class="lp-grp">' + lpBtn('toggle', LI.pause, tr('Lecture / pause (Espace)'), ' data-role="play"') +
        lpBtn('back10', LI.back10, tr('Reculer de 10 s')) + lpBtn('fwd10', LI.fwd10, tr('Avancer de 10 s')) +
        '<span class="lp-vol">' + lpBtn('mute', LI.vol, tr('Couper le son (M)'), ' data-role="mute"') +
        '<input class="lp-vslider" type="range" min="0" max="100" step="5" value="100" aria-label="' + esc(tr('Volume')) + '"></span>' +
        '<span class="lp-time" data-yt-time>0:00 / 0:00</span></div>' +
      '<div class="lp-grp lp-grp-r">' + lpBtn('cc', CC_ICON, tr('Sous-titres (C)'), ' aria-pressed="' + ccPref() + '"', ccPref() ? 'is-active' : '') +
        lpBtn('full', LI.full, tr('Plein écran (F)'), ' data-role="full"') + '</div></div></div></div>';
  const root = detailEl.querySelector('.ch-lp');
  const frame = detailEl.querySelector('[data-ch-frame]');
  const q = (sel) => root.querySelector(sel);
  let player = null;
  let alive = true;
  let playing = false;
  let saveAt = 0;
  const bars = idleBars(root, () => !playing);
  const save = () => {
    if (!player || typeof player.getCurrentTime !== 'function') return;
    const dur = player.getDuration() || 0;
    if (dur > 0) saveVideoResume({ id, t: meta.t, c: meta.c, pos: player.getCurrentTime() || 0, dur });
  };
  const paint = () => {
    if (!player || typeof player.getCurrentTime !== 'function') return;
    const cur = player.getCurrentTime() || 0;
    const dur = player.getDuration() || 0;
    const pct = dur ? Math.min(100, (cur / dur) * 100) : 0;
    const played = q('.lp-played');
    const thumb = q('.lp-thumb');
    const buf = q('.lp-buf');
    if (played) played.style.width = pct + '%';
    if (thumb) thumb.style.left = pct + '%';
    if (buf && typeof player.getVideoLoadedFraction === 'function') buf.style.width = Math.min(100, player.getVideoLoadedFraction() * 100) + '%';
    const time = q('[data-yt-time]');
    if (time) time.textContent = clock(cur) + ' / ' + clock(dur);
    const seek = q('[data-yt-seek]');
    if (seek) { seek.setAttribute('aria-valuemax', String(Math.round(dur))); seek.setAttribute('aria-valuenow', String(Math.round(cur))); seek.setAttribute('aria-valuetext', clock(cur)); }
    if (Date.now() - saveAt > 5000) { saveAt = Date.now(); save(); }
  };
  const tick = window.setInterval(paint, 500);
  const setPlaying = (on) => {
    playing = on;
    root.classList.toggle('is-paused', !on);
    // eslint-disable-next-line laststream/no-html-sink -- icônes fixes (player/icons.js)
    root.querySelectorAll('[data-yt="toggle"] svg').forEach((svg) => { svg.outerHTML = on ? LI.pause : LI.play; });
    if (!on) { bars.wake(); save(); }
  };
  const toggle = () => { if (!player) return; if (player.getPlayerState() === 1) player.pauseVideo(); else player.playVideo(); };
  const seekBy = (d) => { if (player) { player.seekTo(Math.max(0, (player.getCurrentTime() || 0) + d), true); paint(); } };
  const paintVol = () => {
    if (!player) return;
    const muted = player.isMuted();
    const b = q('[data-yt="mute"]');
    // eslint-disable-next-line laststream/no-html-sink -- icônes fixes (player/icons.js)
    if (b) b.innerHTML = muted ? LI.mute : LI.vol;
    const sl = q('.lp-vslider');
    if (sl instanceof HTMLInputElement) sl.value = String(muted ? 0 : player.getVolume());
  };
  const setCc = (on) => {
    try { localStorage.setItem(CC_KEY, on ? '1' : '0'); } catch { /* réglage gardé pour cette vidéo */ }
    const b = q('[data-yt="cc"]');
    if (b) { b.setAttribute('aria-pressed', String(on)); b.classList.toggle('is-active', on); }
    if (!player) return;
    try { if (on) player.loadModule('captions'); else player.unloadModule('captions'); } catch { /* sous-titres indisponibles */ }
  };
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void root.requestFullscreen?.().catch(() => undefined);
  };
  void youtubePlayer(frame, id, {
    vars: { controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, cc_load_policy: ccPref() ? 1 : 0, hl: intlLocale().slice(0, 2), start },
    onReady: (p) => {
      if (!alive) return;
      player = p;
      const data = typeof p.getVideoData === 'function' ? p.getVideoData() : null;
      if (data && data.title) {
        meta.t = data.title;
        meta.c = data.author || meta.c;
        const t = q('[data-ch-title]');
        const s = q('[data-ch-sub]');
        if (t) t.textContent = data.title;
        if (s) s.textContent = meta.c || 'YouTube';
        document.title = data.title + ' · Laststream';
        root.querySelectorAll('[data-ch-later]').forEach((b) => { b.setAttribute('data-ch-t', meta.t); b.setAttribute('data-ch-c', meta.c); });
      }
      paintVol();
      paint();
    },
    onState: (st) => { if (st === 1) setPlaying(true); else if (st === 2 || st === 0) setPlaying(false); },
    // Une vidéo vue en entier quitte « À regarder plus tard » et « Reprendre la lecture », comme un film.
    onEnd: () => { void removeLaterVideo(id).catch(() => undefined); removeVideoResume(id); },
  }).then((p) => { if (!alive) { try { p?.destroy(); } catch { /* */ } } else if (p) player = p; else root.classList.add('is-fallback'); });
  const seekAt = (clientX) => {
    const track = q('.lp-track');
    if (!player || !track) return;
    const r = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    player.seekTo(ratio * (player.getDuration() || 0), true);
    paint();
  };
  const onClick = (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    const b = t.closest('[data-yt]');
    if (t.closest('[data-yt-seek]')) { seekAt(e.clientX); return; }
    if (!b) return;
    const act = b.getAttribute('data-yt');
    if (act === 'back') goBack();
    else if (act === 'toggle') toggle();
    else if (act === 'back10') seekBy(-10);
    else if (act === 'fwd10') seekBy(10);
    else if (act === 'mute' && player) { if (player.isMuted()) player.unMute(); else player.mute(); setTimeout(paintVol, 50); }
    else if (act === 'cc') setCc(b.getAttribute('aria-pressed') !== 'true');
    else if (act === 'full') fullscreen();
  };
  const onInput = (e) => {
    if (!(e.target instanceof HTMLInputElement) || !e.target.matches('.lp-vslider') || !player) return;
    const v = Number(e.target.value);
    player.setVolume(v);
    if (v > 0 && player.isMuted()) player.unMute();
    if (v === 0) player.mute();
    setTimeout(paintVol, 50);
  };
  const onKey = (e) => {
    const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && !e.target.matches('.lp-vslider'));
    if (typing) return;
    bars.wake();
    const k = e.key;
    if (k === 'Escape' || k === 'Backspace') { e.preventDefault(); if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined); else goBack(); }
    else if ((k === ' ' || k === 'k' || k === 'K') && !(e.target instanceof Element && e.target.closest('button,a'))) { e.preventDefault(); toggle(); }
    else if (k === 'ArrowLeft' || k === 'j' || k === 'J') { e.preventDefault(); seekBy(-10); }
    else if (k === 'ArrowRight' || k === 'l' || k === 'L') { e.preventDefault(); seekBy(10); }
    else if (k === 'm' || k === 'M') q('[data-yt="mute"]')?.click();
    else if (k === 'f' || k === 'F') fullscreen();
    else if (k === 'c' || k === 'C') q('[data-yt="cc"]')?.click();
  };
  document.addEventListener('keydown', onKey);
  root.addEventListener('click', onClick);
  root.addEventListener('input', onInput);
  q('[data-yt="back"]')?.focus({ preventScroll: true });
  cleanup = () => {
    alive = false;
    save();
    clearInterval(tick);
    bars.stop();
    document.removeEventListener('keydown', onKey);
    if (document.fullscreenElement === root) void document.exitFullscreen().catch(() => undefined);
    try { player?.destroy(); } catch { /* lecteur déjà parti */ }
  };
}

const CHAT_KEY = 'laststream.ch.chat';
const chatShown = () => { try { return localStorage.getItem(CHAT_KEY) !== '0'; } catch { return true; } };

function twitchFrames(login) {
  const parent = encodeURIComponent(location.hostname || 'localhost');
  return {
    player: 'https://player.twitch.tv/?channel=' + encodeURIComponent(login) + '&parent=' + parent + '&autoplay=true',
    chat: 'https://www.twitch.tv/embed/' + encodeURIComponent(login) + '/chat?parent=' + parent + '&darkpopout',
  };
}

function showLive(login) {
  teardownChannels();
  teardownFiche();
  state.kind = 'channel-live';
  if (!channelsOn() || !isTwitchLogin(login)) { off(); return; }
  const name = getChannels().find((c) => c.p === 'tw' && c.id === login)?.n || login;
  document.title = name + ' · Twitch · Laststream';
  const urls = twitchFrames(login);
  const shown = chatShown();
  const chatLabel = (on) => (on ? tr('Masquer le chat (C)') : tr('Afficher le chat (C)'));
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
  detailEl.innerHTML = '<div class="ch-watch ch-live" role="dialog" aria-modal="true" aria-label="Twitch"><div class="lp ch-lp ch-stage is-ui"><div class="ch-frame">' +
    '<iframe src="' + esc(urls.player) + '" allow="autoplay; fullscreen" allowfullscreen title="' + esc(tr('Live de {name}', { name })) + '"></iframe></div>' +
    // Zone du haut : réveille la barre au survol (l'iframe Twitch garde ses propres contrôles en bas).
    '<div class="ch-wake" aria-hidden="true"></div>' +
    '<div class="lp-top">' + lpBtn('back', LI.back, tr('Retour (Échap)'), ' data-ch-back', 'lp-close') +
      '<div class="lp-heading"><p class="lp-title">' + esc(name) + '</p><p class="lp-sub"><span class="ch-live-dot" aria-hidden="true"></span>' + tr('En direct sur Twitch') + '</p></div>' +
      '<div class="lp-top-r">' + lpBtn('chat', LI.dialog, chatLabel(shown), ' data-ch-chat aria-pressed="' + shown + '"', shown ? 'is-active' : '') + '</div></div></div>' +
    '<aside class="ch-chat" aria-label="' + esc(tr('Chat du live')) + '"' + (shown ? '' : ' hidden') + '><div class="ch-chat-h"><strong>' + tr('Chat') + '</strong><span>' + tr('Chat officiel Twitch') + '</span>' +
    '<button type="button" class="ch-round" data-ch-chat aria-label="' + esc(tr('Masquer le chat')) + '">' + ICON.close + '</button></div>' +
    (shown ? '<iframe src="' + esc(urls.chat) + '" title="' + esc(tr('Chat du live')) + '"></iframe>' : '') + '</aside></div>';
  const stage = detailEl.querySelector('.ch-lp');
  const bars = idleBars(stage, () => false);
  stage.querySelector('.ch-wake')?.addEventListener('pointerenter', bars.wake);
  const toggleChat = () => {
    const aside = detailEl.querySelector('.ch-chat');
    if (!aside) return;
    const on = aside.hidden;
    aside.hidden = !on;
    // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
    if (on && !aside.querySelector('iframe')) aside.insertAdjacentHTML('beforeend', '<iframe src="' + esc(urls.chat) + '" title="' + esc(tr('Chat du live')) + '"></iframe>');
    try { localStorage.setItem(CHAT_KEY, on ? '1' : '0'); } catch { /* réglage gardé pour cette page */ }
    const b = detailEl.querySelector('.lp-top [data-ch-chat]');
    if (b) { b.setAttribute('aria-pressed', String(on)); b.classList.toggle('is-active', on); b.setAttribute('aria-label', chatLabel(on)); b.setAttribute('data-tip', chatLabel(on)); }
  };
  const onKey = (e) => {
    const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
    if (typing) return;
    if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); goBack(); } else if (e.key === 'c' || e.key === 'C') { e.preventDefault(); toggleChat(); }
  };
  const onClick = (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    if (t.closest('[data-ch-back]')) goBack();
    else if (t.closest('[data-ch-chat]')) toggleChat();
  };
  document.addEventListener('keydown', onKey);
  detailEl.addEventListener('click', onClick);
  detailEl.querySelector('[data-ch-back]')?.focus({ preventScroll: true });
  cleanup = () => {
    bars.stop();
    document.removeEventListener('keydown', onKey);
    detailEl.removeEventListener('click', onClick);
  };
}

// ---------- Mode TV ----------

/** Chaînes du mode TV : « Mes abonnements » (tout, du plus récent), « En direct », puis une par chaîne YouTube suivie. */
export function tvChannels(feed) {
  const out = [];
  if (feed.videos.length) out.push({ name: tr('Mes abonnements'), items: feed.videos.map((v) => ({ kind: 'yt', ...v })) });
  if (feed.lives.length) out.push({ name: tr('En direct'), items: feed.lives.map((l) => ({ kind: 'tw', ...l, id: l.login })) });
  const byChannel = new Map();
  for (const v of feed.videos) {
    if (!byChannel.has(v.channelId)) byChannel.set(v.channelId, { name: v.channel, items: [] });
    byChannel.get(v.channelId).items.push({ kind: 'yt', ...v });
  }
  for (const ch of byChannel.values()) if (ch.items.length > 1) out.push(ch);
  return out;
}

function showTv() {
  teardownChannels();
  teardownFiche();
  state.kind = 'channel-tv';
  if (!channelsOn()) { off(); return; }
  document.title = tr('Mode TV · Laststream');
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
  detailEl.innerHTML = '<div class="ch-tv" role="dialog" aria-modal="true" aria-label="' + esc(tr('Mode TV')) + '"><div class="ch-frame" data-ch-frame></div>' +
    '<div class="ch-tv-ui" data-ch-ui></div></div>';
  const root = detailEl.querySelector('.ch-tv');
  const frame = detailEl.querySelector('[data-ch-frame]');
  const ui = detailEl.querySelector('[data-ch-ui]');
  const tv = { chans: [], c: 0, i: 0, player: null, idle: 0, alive: true };

  const current = () => tv.chans[tv.c]?.items[tv.i];
  const paintUi = () => {
    const ch = tv.chans[tv.c];
    const it = current();
    if (!ch || !it) {
      // eslint-disable-next-line laststream/no-html-sink -- texte fixe
      ui.innerHTML = '<div class="ch-tv-empty"><div><p>' + tr('Rien à enchaîner pour l’instant : suis des chaînes pour remplir le mode TV.') + '</p><p><a class="btn btn-primary" href="#/chaines" data-go>' + tr('Ajouter des chaînes') + '</a></p></div></div>' +
        '<button type="button" class="ch-round ch-tv-close" data-ch-back aria-label="' + esc(tr('Quitter le mode TV')) + '">' + ICON.close + '</button>';
      return;
    }
    const next = ch.items.slice(tv.i + 1, tv.i + 5);
    // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() et cards.js
    ui.innerHTML = '<nav class="ch-tv-nav" aria-label="' + esc(tr('Chaînes')) + '"><h2>' + tr('CHAÎNES') + '</h2>' +
      tv.chans.map((x, n) => '<button type="button" class="ch-tv-ch" data-ch-tv="' + n + '"' + (n === tv.c ? ' aria-current="true"' : '') + '><b>' + (n + 1) + '</b><span><strong>' + esc(x.name) + '</strong><small>' + esc(x.items[n === tv.c ? tv.i : 0]?.title || '') + '</small></span></button>').join('') +
      '</nav><button type="button" class="ch-round ch-tv-close" data-ch-back aria-label="' + esc(tr('Quitter le mode TV')) + '">' + ICON.close + '</button>' +
      '<div class="ch-tv-low"><div><p>' + esc((it.channel || '') + ' · ' + ch.name) + '</p><h1>' + esc(it.title || it.channel || '') + '</h1></div>' +
      '<div class="ch-tv-next">' + next.map((v) => (v.kind === 'yt' ? videoCardHTML(v, { noLater: true, noNew: true }) : '')).join('') +
      '<div class="ch-tv-keys"><span><b>▲ ▼</b> ' + tr('changer de chaîne') + '</span><span><b>◀ ▶</b> ' + tr('vidéo précédente, suivante') + '</span><span><b>OK</b> ' + tr('pause') + ' · <b>Échap</b> ' + tr('quitter') + '</span></div></div></div>';
  };
  const wake = () => {
    root.classList.remove('is-idle');
    clearTimeout(tv.idle);
    tv.idle = setTimeout(() => root.classList.add('is-idle'), 5000);
  };
  const play = () => {
    try { tv.player?.destroy(); } catch { /* déjà parti */ }
    tv.player = null;
    const it = current();
    paintUi();
    wake();
    if (!it) { frame.replaceChildren(); return; }
    if (it.kind === 'tw') {
      const urls = twitchFrames(it.login);
      // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
      frame.innerHTML = '<iframe src="' + esc(urls.player) + '" allow="autoplay; fullscreen" allowfullscreen title="Twitch"></iframe>';
      return;
    }
    void youtubePlayer(frame, it.id, { onEnd: () => step(1) }).then((p) => { if (tv.alive) tv.player = p; else try { p?.destroy(); } catch { /* */ } });
  };
  const step = (d) => {
    const ch = tv.chans[tv.c];
    if (!ch) return;
    tv.i = (tv.i + d + ch.items.length) % ch.items.length;
    play();
  };
  const zap = (d) => {
    if (!tv.chans.length) return;
    tv.c = (tv.c + d + tv.chans.length) % tv.chans.length;
    tv.i = 0;
    play();
  };
  const togglePause = () => {
    const p = tv.player;
    if (!p || typeof p.getPlayerState !== 'function') return;
    if (p.getPlayerState() === 1) p.pauseVideo(); else p.playVideo();
  };
  const onKey = (e) => {
    wake();
    if (e.key === 'ArrowUp') { e.preventDefault(); zap(-1); } else if (e.key === 'ArrowDown') { e.preventDefault(); zap(1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); } else if (e.key === 'Enter' || e.key === ' ') { if (!(e.target instanceof Element && e.target.closest('button,a'))) { e.preventDefault(); togglePause(); } } else if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); goBack(); }
  };
  const onClick = (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    if (t.closest('[data-ch-back]')) { goBack(); return; }
    const ch = t.closest('[data-ch-tv]');
    if (ch) { tv.c = Number(ch.getAttribute('data-ch-tv')) || 0; tv.i = 0; play(); return; }
    const card = t.closest('.ch-tv-next [data-ch-video]');
    if (card) {
      e.preventDefault();
      e.stopPropagation();
      const idx = tv.chans[tv.c]?.items.findIndex((x) => x.id === card.getAttribute('data-ch-video'));
      if (idx >= 0) { tv.i = idx; play(); }
    }
  };
  document.addEventListener('keydown', onKey);
  detailEl.addEventListener('click', onClick, true);
  root.addEventListener('pointermove', wake);
  cleanup = () => {
    tv.alive = false;
    clearTimeout(tv.idle);
    document.removeEventListener('keydown', onKey);
    detailEl.removeEventListener('click', onClick, true);
    try { tv.player?.destroy(); } catch { /* déjà parti */ }
  };
  ui.innerHTML = '<div class="ch-tv-empty"><p role="status">' + tr('Chargement de tes chaînes…') + '</p></div>';
  void loadChannels().then(() => loadFeed()).then((feed) => {
    if (!tv.alive) return;
    tv.chans = tvChannels(feed);
    play();
  }, (err) => {
    if (!tv.alive) return;
    toastError(tr('Impossible de charger tes chaînes.'), err, 'chaines');
    tv.chans = [];
    paintUi();
  });
}

/** Espace Streaming (#/streaming[/live|/videos|/plus-tard]). */
function openStreaming(tab) {
  teardownChannels();
  teardownFiche();
  if (!channelsOn()) { off(); return; }
  cleanup = showStreaming(tab || 'pour-toi', tvChannels);
}

/** Adresse du routeur (#/chaines(/yt|/tw|/tv), #/video/yt/<id>, #/live/tw/<login>) vers la vue qui lui correspond. */
export function showRoute(h) {
  const [, a, b, c] = h.split('/');
  if (a === 'streaming') openStreaming(b || '');
  else if (a === 'video') showVideo(c);
  else if (a === 'live') showLive(c);
  else if (b === 'tv') showTv();
  else showChannels(b || '');
}
