/* Actions de l'utilisateur : transport, plein écran, épisodes, panneau des sources, boutons, touches et données des panneaux. */
import { isConfigured } from '../data/config';
import { postLt } from '../data/lt';
import { pushPrefs } from '../data/auth';
import { setLangPrefs, wantedSubLang } from '../data/langPrefs';
import { getSkipPref } from '../data/prefs';
import { userStore } from '../data/userStore';
import { addonVideoOf } from './addonRequest';
import { openSourcePicker } from '../sources/picker.js';
import { IMG } from '../ui/constants.js';
import { levelProbeSupported } from './audiolevel.js';
import { APP_DOWNLOAD_URL } from './appDownload';
import { CONVERSION_LABEL } from './engine';
import { filterEpisodes, firstUnseen } from './episodes';
import { manualSubPlan } from './langAnnounce';
import { secondaryChoices } from './langPolicy';
import { keyToAction, stepVolume } from './keys';
import { MINI_ON_EXIT_KEY, miniOnExitEnabled } from './mini';
import { isOfflineView } from './offlinePlay';
import { remember } from './memory';
import { backStep, setShellFullscreen, setShellPip } from './shell';
import { activeSkip, buildSubmission } from './skip';
import { dropOwnMark, ownMarksKey, saveOwnMark } from './ownMarks';
import { setOwnSegments } from './sessionMarkers.js';
import { serverBase } from './server';
import { normalizeSubStyle, writeSubStyle } from './subs';
import { rateChoice } from './subsync';
import { groupAudioTracks, sectionSubtitleTracks } from './trackgroups';
import { partyBridge } from '../party/bridge';
import { togglePartyPanel } from '../ui/partypanel.js';
import { toggleOpen } from '../ui/disclosure.js';
import { playBest } from './session.js';
import { closePlayer } from './sessionClose.js';
import { streamInstead } from './sessionFailover.js';
import { chooseResume, continueWith, ensureEpisodes } from './sessionOpen.js';
import { externalAction } from './externalScreen.js';
import { castAction, castSeekBy, castTogglePlay, endCasting, isCasting } from './sessionCast.js';
import { AUDIO_MODE_LABEL, playView } from './sessionPlay.js';
import { catchUp, openReactHere, shareHere, toggleCinemaMenu } from './sessionSocial.js';
import { clipOpen, closeClip } from './sessionClip.js';
import { S, activeLangPrefs, audioPreference, AUTOPIP_KEY, AUTOSYNC_MIN, AUTOSYNC_TARGET, headingFor, langPrefsOf, miniState, nextRef, originalLangOf, storeGet, storeSet, THUMBS_KEY } from './sessionState.js';
import { nightStored, storeNight } from './nightPref';
import { choosePicture, closeCompare, isComparing, openCompare, pictureHtml, picturePanel } from './sessionPicture.js';
import { cancelAddonThumb, thumbSourceOf } from './sessionThumbs.js';
import { recentError } from '../data/feedback';
import { refreshUI, saveProgress } from './sessionTick.js';
import { chapterKey, chaptersOn, toggleChapters } from './chapterHub.js';
import { allSubtitleTracks, clearSecondary, effectiveSubMode, ensureExternalSubs, finishAutoSync, forceTranscoding, saveSync, selectSecondary, selectSubtitle, startAutoSync, stopAutoSync, trackContext, transcodeAction } from './sessionTracks.js';
import { closeWho, isWhoOpen, openPerson, playerCast, toggleWho, toggleWhoAuto, whoAutoEnabled, whoAvailable, whoKey } from './sessionWho.js';
import { isMusicOpen, musicKey, toggleMusic } from './sessionMusic.js';
import { canMinimize, expandPlayer, leavePlayer, minimizePlayer, rememberVolume } from './sessionUi.js';
import { t as tr, intlLocale } from '../i18n';


// ---------- Actions ----------

/** Actions qui changent ce qui est lu : elles mettent fin à la diffusion Chromecast. */
const CAST_ENDS = new Set(['choose-myself', 'stream', 'next', 'episode', 'retry', 'force-hls', 'audio', 'resume', 'restart']);

/** Salon : seul l'hôte change d'épisode ; un invité qui essaie est prévenu. La lecture (pause, reprise, saut) est partagée. */
function guestBlocked() {
  if (!partyBridge.guestLocked()) return false;
  S.ui.toast(tr('Seul l’hôte du salon change d’épisode'), 1800);
  return true;
}

export function seekTo(t) {
  if (!S.P || !S.P.view || !S.P.engine || isCasting()) return;
  S.P.engine.seek(t);
  S.P.watch.reset(Date.now());
  S.P.skipped = null;
}

function seekBy(d) {
  if (!S.P || !S.P.view || !S.P.engine) return;
  if (isCasting()) { castSeekBy(d); return; } // diffusion : le saut se fait sur le téléviseur
  const st = S.P.engine.state();
  const to = Math.min(st.duration || Infinity, Math.max(0, st.time + d));
  seekTo(to);
  S.ui.toast((d > 0 ? '+' : '−') + Math.abs(d) + ' s', 900);
  S.ui.previewTime(to);
}

export function togglePlay() {
  if (!S.P || !S.P.view || !S.P.engine) return;
  if (isCasting()) { castTogglePlay(); return; } // diffusion : lecture / pause sur le téléviseur
  const st = S.P.engine.state();
  if (st.paused) S.P.engine.play(); else { S.P.engine.pause(); saveProgress(true); }
}

async function toggleFullscreen() {
  // Dans la coque, c'est la fenêtre qui passe en plein écran (mpv est dessous), pas un élément de la page.
  if (S.shell) { S.shellFullscreen = !S.shellFullscreen; setShellFullscreen(S.shell, S.shellFullscreen); refreshUI(); return; }
  // iPhone : pas d'API plein écran pour un élément. <video> passe au plein écran natif d'iOS ; AVPlayer (canvas) occupe déjà toute la
  // fenêtre : seul Safari garde ses barres, que l'app installée sur l'écran d'accueil n'a pas (conseil donné une fois).
  if (typeof S.ui.root.requestFullscreen !== 'function') { iosFullscreen(); return; }
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await S.ui.root.requestFullscreen();
  } catch (_) { S.ui.toast(tr('Plein écran indisponible')); }
}

let standaloneHint = false;
function iosFullscreen() {
  const p = S.P;
  const v = S.ui.video;
  if (p && p.engine && p.engine.kind === 'html' && v && typeof v.webkitEnterFullscreen === 'function') {
    try { v.webkitEnterFullscreen(); return; } catch (_) { /* repli ci-dessous */ }
  }
  const standalone = (globalThis.navigator && globalThis.navigator.standalone === true) || (globalThis.matchMedia && globalThis.matchMedia('(display-mode: standalone)').matches);
  if (!standalone && !standaloneHint) {
    standaloneHint = true;
    S.ui.toast(tr('Le lecteur occupe déjà tout l’écran. Pour masquer les barres de Safari : Partager → Sur l’écran d’accueil, puis ouvre Laststream depuis son icône.'), 8000);
  }
}

async function togglePip() {
  // Coque Windows : mpv est sous la page, donc c'est la fenêtre entière qui devient une petite fenêtre au premier plan.
  if (S.shell && S.P && S.P.engine.kind === 'mpv') { setShellPip(S.shell, !S.shellPip); return; }
  if (!S.P || !S.P.view || !S.P.engine.supportsPip()) { S.ui.toast(tr('Image dans l’image indisponible ici')); return; }
  try { await S.P.engine.togglePip(); } catch (_) { S.ui.toast(tr('Image dans l’image refusée par le navigateur')); }
}

/** Sélecteur de sources dans un panneau du lecteur : recherche initiale sans résultat, lecture automatique désactivée, changement de source. */
export function showSourcesPanel(reasons = []) {
  const p = S.P;
  if (!p) return;
  if (S.nativeEng && p.engine === S.nativeEng) S.nativeEng.closeNow(); // le panneau web passe par-dessus : l'activité native se ferme
  if (p.addon && !p.views.length) { S.ui.toast(tr('Aucune source trouvée pour ce titre'), 3500); closePlayer(); return; } // le sélecteur chercherait via IMDb
  expandPlayer();
  S.ui.setLoading(null);
  S.ui.root.classList.remove('is-searching');
  const host = S.ui.mountPanel('sources', tr('Sources'));
  openSourcePicker(p.req, null, {
    host, views: p.views, pending: p.pending || [], imdb: p.imdb, currentIndex: p.view ? p.view.index : null, notice: reasons, originalLang: originalLangOf(p), lp: langPrefsOf(p),
    onPick: (view, views) => {
      if (!S.P || S.P.token !== p.token) return;
      // Choix manuel : la bascule salon et son filtre de repli ne s'appliquent plus, ni la bascule d'office vers une source
      // au son lisible (voir autoSwitch dans sessionPlay.js).
      p.fallbackFilter = null;
      p.manualPick = true;
      S.ui.closePanel(true);
      p.views = views;
      p.ranked = [...views];
      if (!p.view) { p.req.imdb = p.req.imdb || p.imdb; continueWith(view, { resume: p.resumeMode || 'ask' }); return; }
      if (view.index === p.view.index) { S.ui.focusFirst(); return; }
      if (p.casting) endCasting(p, 'pause'); // la nouvelle source part de la position du téléviseur
      const st = p.engine.state();
      p.attempts = 0;
      p.tried = new Set();
      S.ui.toast(tr('Changement de source…'));
      playView(view, st.time > 5 ? st.time : 0);
      S.ui.focusFirst();
    },
  });
}

/** Lecteur natif en attente d'un « suivant » refusé (le toast est caché sous l'activité) : il reprend la lecture. */
function resumeNative(p) {
  if (p && p.engine && p.engine.kind === 'native') p.engine.play();
}

/** Épisode d'une série : même ouverture immédiate que « Lecture », sans reprise proposée. */
/**
 * Épisode suivant avec le lecteur natif : la vignette reste (en pause), le plein écran se ferme pour découvrir la recherche.
 * `S.nativeMini` peut être périmé (évènement manqué) : l'état réel du natif tranche quand la page croit la vignette affichée.
 */
function leaveNativeForNext(engine) {
  if (!S.nativeMini) { engine.closeNow(); return; }
  engine.pause();
  const loadId = engine.loadId;
  engine.isMini().then((mini) => {
    // Un épisode déjà relancé entre-temps (nouveau chargement) ne doit pas être fermé.
    if (mini || engine !== S.nativeEng || engine.loadId !== loadId) return;
    S.nativeMini = false;
    engine.closeNow();
  });
}

export function playEpisode(season, episode) {
  const p = S.P;
  if (!p) return Promise.resolve();
  if (guestBlocked()) { resumeNative(p); return Promise.resolve(); }
  S.ui.closePanel(true);
  S.ui.closeMark(false); // le segment en cours de marquage appartient à l'épisode qu'on quitte
  // Lecteur natif Android : son activité couvre la page. Laissée ouverte, l'épisode quitté continuerait par-dessus la recherche
  // du suivant ; la vignette flottante, elle, ne cache rien et reste en place (en pause) pour être réutilisée.
  if (p.engine && p.engine.kind === 'native') leaveNativeForNext(p.engine);
  if (p.addon) {
    // Titre d'addon : l'identifiant de flux de l'épisode est celui de la fiche de l'addon (`videos[].id`), sans TMDB.
    const video = addonVideoOf(p.addon.videos, season, episode);
    return playBest({ ...p.req, season, episode, streamId: video ? video.id : null }, p.opener, { resume: 'none' });
  }
  const info = (p.episodes.get(season) || []).find((e) => e.episode === episode);
  // Identifiant de flux de la structure canonique : même numérotation que l'épisode affiché (progression « vu » inchangée).
  const streamId = (info && info.streamId) || null;
  return playBest({ ...p.req, season, episode, imdb: p.imdb, streamId }, p.opener, { resume: 'none', notYetAired: info && !info.aired ? info.airDate : '' });
}

/** Message quand un épisode pas encore diffusé n'a aucune source (la recherche décide de la lecture). */
export const notYetAiredMessage = (iso) => tr('Pas encore disponible — diffusion le {v}', { v: new Date(iso + 'T12:00:00').toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long', year: 'numeric' }) });

/** Le marquage d'un segment demande un épisode identifié (IMDb) et un lastAddon configuré. */
export const markAllowed = (p) => !!p.imdb && isConfigured();

/**
 * Saison et épisode de l'épisode en cours dans la numérotation IMDb (celle des sources et des segments de saut) : résolus
 * au chargement (`p.streamEp`), sinon ceux de l'affichage. Film : 0, 0.
 */
export function streamEpisode(p) {
  if (p.req.type !== 'tv') return { season: 0, episode: 0 };
  const season = p.cur?.season ?? p.req.season ?? 1;
  const episode = p.cur?.episode ?? p.req.episode ?? 1;
  const known = p.streamEp && p.streamEp.of === season + ':' + episode ? p.streamEp : null;
  return known ? { season: known.season, episode: known.episode } : { season, episode };
}

export function submitTarget() {
  const p = S.P;
  return { type: p.req.type === 'tv' ? 'series' : 'movie', imdbId: p.imdb, ...streamEpisode(p) };
}

export async function sendSegment(kind, start, end, negative) {
  const p = S.P;
  const body = buildSubmission(submitTarget(), kind, start, end, p.engine.state().duration, negative);
  if (!body) { S.ui.toast(tr('Segment invalide : il doit durer au moins 3 s')); return false; }
  try {
    await postLt('skip/submit', body);
    const key = ownMarksKey(body.imdbId, body.season, body.episode);
    if (negative) {
      dropOwnMark(key, kind);
      p.ownSegments = (p.ownSegments || []).filter((s) => s.kind !== kind);
      p.segments = p.segments.filter((s) => !(s.kind === kind && (s.inferred || s.own)));
      S.ui.setSkip(null);
      S.ui.toast(tr('Merci, signalé : ce segment ne sera plus proposé'));
    } else {
      // Gardé sur l'appareil : il prime au prochain visionnage, même si une base externe dit autre chose.
      setOwnSegments(p, saveOwnMark(key, kind, body.start, body.end));
      S.ui.toast(tr('Merci, segment envoyé et utilisable tout de suite'));
    }
    return true;
  } catch (_) {
    S.ui.toast(tr('Envoi impossible pour le moment'));
    return false;
  }
}


/** Série dont les langues retenues s'appliquent : le choix vaut pour les épisodes suivants, on le dit. */
function keptNote() {
  return S.P && S.P.req.type === 'tv' && activeLangPrefs().useMemory !== false ? ' · ' + tr('gardé pour les prochains épisodes') : '';
}

export function onAction(act, data) {
  if (!S.P) return;
  if (act === 'close') { closePlayer(); return; }
  // Diffusion en cours : changer de source ou d'épisode ramène d'abord la lecture ici, à la position du téléviseur.
  if (isCasting() && CAST_ENDS.has(act)) endCasting(S.P, 'pause');
  if (act === 'minimize') { if (!minimizePlayer()) closePlayer(); return; }
  if (act === 'leave') { leavePlayer(); return; }
  if (act === 'expand') { expandPlayer(); return; }
  if (act === 'party') { togglePartyPanel(); return; }
  if (act === 'feedback' || act === 'report-error') { openPlayerFeedback(act === 'report-error'); return; }
  if (act === 'react') { toggleOpen(S.ui.isReactOpen, openReactHere, () => S.ui.closeReact(true)); return; }
  if (act === 'cinema') { toggleCinemaMenu(); return; }
  if (act === 'share') { shareHere(); return; }
  if (act === 'who-person') { openPerson(data && data.id); return; }
  if (act === 'catch-up') { catchUp(); return; }
  if (act === 'app-download') { window.open(APP_DOWNLOAD_URL, '_blank', 'noopener'); return; }
  if (act === 'stream') { streamInstead({ force: true }); return; }
  if (act === 'source') { toggleOpen(() => S.ui.panel === 'sources', () => { if (isOfflineView(S.P.view)) streamInstead({ picker: true }); else showSourcesPanel(); }, () => S.ui.closePanel()); return; }
  if (act === 'choose-myself') {
    if (S.P.race) { S.P.race.cancel(); S.P.race = null; }
    S.P.pickMine = true; // arrête l'attente de lancement (playBest)
    S.P.view = null;
    showSourcesPanel();
    return;
  }
  if (act.startsWith('ext-')) { externalAction(act); return; }
  if (act === 'cast' || act.startsWith('cast-')) { castAction(act); return; }
  // Recherche en cours : seuls « Annuler » et le choix de source sont possibles. Lecteur externe : pas de moteur, pas de commande de lecture.
  if (!S.P.view || !S.P.engine) return;
  const st = S.P.engine.state();
  const s = S.P.subs;
  switch (act) {
    case 'toggle-play': togglePlay(); break;
    case 'back10': seekBy(-10); break;
    case 'fwd10': seekBy(10); break;
    case 'mute': S.P.engine.setMuted(!st.muted); break;
    case 'fullscreen': toggleFullscreen(); break;
    case 'pip': togglePip(); break;
    case 'info': S.ui.togglePanel('info'); break;
    case 'who': void toggleWho(); break;
    case 'dialog': openDialogPanel(); break;
    case 'music': void toggleMusic(); break;
    case 'skip': { const seg = activeSkip(S.P.segments, st.time); if (seg) { seekTo(seg.end); S.ui.toast(tr('Passé')); } break; }
    case 'skip-wrong': { const seg = activeSkip(S.P.segments, st.time); if (seg) sendSegment(seg.kind, seg.start, seg.end, true); break; }
    case 'next': { const nx = nextRef(); if (nx) playEpisode(nx.season, nx.episode); else { S.ui.toast(tr('Dernier épisode')); resumeNative(S.P); } break; }
    case 'next-dismiss': S.P.nextDismissed = true; S.ui.setNextCard(null); break;
    case 'end-dismiss': S.P.endDismissed = true; S.ui.setEndRow(false); break;
    case 'more-info': case 'recs': {
      const key = S.P.req.key;
      closePlayer();
      setTimeout(() => {
        if (location.hash !== '#/' + key.replace(':', '/')) location.hash = '#/' + key.replace(':', '/');
        if (act === 'recs') setTimeout(() => { const el = document.querySelector('#detail [data-tab="recs"], #detail .f-recs, #detail #f-recs'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 700);
      }, 50);
      break;
    }
    case 'langsettings': closePlayer(); location.hash = '#/settings'; break;
    case 'resume': chooseResume(true); break;
    case 'restart': chooseResume(false); break;
    case 'retry': { const v = S.P.view; S.P.tried = new Set(); S.P.attempts = 0; playView(v, st.time > 5 ? st.time : 0); break; }
    case 'audio': {
      if (!S.P.engine) break;
      const t = S.P.engine.audioTracks().find((x) => x.id === data.id);
      if (t && t.lang) remember(S.P.req.key, { audio: t.lang });
      S.P.applier.markManual();
      if (!t || S.P.engine.setAudioTrack(data.id) === false) { S.ui.toast(tr('Langue audio non modifiable avec cette source'), 6000, transcodeAction()); break; }
      S.P.watch.reset(Date.now());
      setTimeout(() => S.ui.refreshPanel(), 200);
      S.ui.toast(tr('Audio : {label}', { label: t.label }) + keptNote());
      break;
    }
    case 'force-hls': forceTranscoding(); break;
    case 'sub': {
      const t = data.id ? allSubtitleTracks().find((x) => x.id === data.id) : null;
      remember(S.P.req.key, { sub: t ? t.lang || 'off' : 'off' });
      // Mode apprentissage : le second sous-titre (langue principale) reste, sauf si l'on choisit « off » ou la langue principale.
      const plan = manualSubPlan(allSubtitleTracks(), activeLangPrefs(), data.id || null, trackContext().canSecondary, !!s.secondaryId);
      // Pas encore de piste dans la langue principale (sous-titres externes en route) : posée dès qu'elle arrive.
      S.P.applier.manualSub(data.id || null, !!plan.secondaryId, !!activeLangPrefs().learn && !!t && !plan.toast);
      clearSecondary();
      selectSubtitle(data.id || null);
      if (plan.secondaryId) selectSecondary(plan.secondaryId);
      if (plan.toast) S.ui.toast(plan.toast, 4500);
      else if (keptNote()) S.ui.toast((t ? tr('Sous-titres : {label}', { label: t.label }) : tr('Sous-titres désactivés')) + keptNote());
      break;
    }
    case 'sub2': S.P.applier.manualSecondary(); clearSecondary(); if (data.id) selectSecondary(data.id); break;
    case 'subsearch': ensureExternalSubs(false, true); break;
    case 'suboffset': s.offset = Math.max(-120, Math.min(120, Math.round((s.offset + Number(data.by)) * 10) / 10)); saveSync(); S.ui.refreshPanel(); break;
    case 'suboffset-reset': s.offset = 0; s.rate = 1; s.rateId = 'none'; s.rateHint = ''; saveSync(); S.ui.refreshPanel(); break;
    case 'subrate': { const r = rateChoice(data.id); s.rate = r.ratio; s.rateId = r.id; s.rateHint = ''; saveSync(); S.ui.refreshPanel(); break; }
    case 'autosync': startAutoSync(); break;
    case 'autosync-now':
      if (s.sync.probe && s.sync.probe.seconds() >= AUTOSYNC_MIN) finishAutoSync(); else S.ui.toast(tr('Encore un peu de lecture ({AUTOSYNC_MIN} s minimum)', { AUTOSYNC_MIN }));
      break;
    case 'autosync-cancel': stopAutoSync(); S.ui.refreshPanel(); break;
    case 'style-open': s.styleOpen = data.open === '1'; break;
    case 'substyle': updateStyle({ [data.key]: data.key === 'size' ? Number(data.val) : data.val }); break;
    case 'substep': updateStyle({ [data.key]: s.style[data.key] + Number(data.by) }); break;
    case 'rate': S.P.engine.setRate(Number(data.rate)); setTimeout(() => S.ui.refreshPanel(), 50); break;
    case 'night': {
      const on = !nightStored();
      storeNight(on);
      Promise.resolve(S.P.engine.setNight ? S.P.engine.setNight(on) : 'unavailable').then((st) => {
        S.ui.refreshPanel();
        if (on && st === 'unavailable') S.ui.toast(tr('Mode nuit indisponible pour cette source dans le navigateur'), 4500);
      });
      break;
    }
    case 'picture':
      Promise.resolve(choosePicture(data.val)).then((st) => {
        S.ui.refreshPanel();
        if (st === 'unavailable') S.ui.toast(tr('Image améliorée indisponible pour cette source'), 4500);
      });
      break;
    case 'picture-compare': S.ui.closePanel(true); openCompare(); break;
    case 'whoauto': toggleWhoAuto(); S.ui.refreshPanel(); break;
    case 'chapters': toggleChapters(); break;
    case 'thumbs': storeSet(THUMBS_KEY, storeGet(THUMBS_KEY) === '0' ? '1' : '0'); S.thumbs.cancel(); cancelAddonThumb(); S.ui.refreshPanel(); break;
    case 'aspect': S.P.aspect = data.val; S.ui.video.style.objectFit = data.val; S.ui.refreshPanel(); break;
    case 'miniexit': storeSet(MINI_ON_EXIT_KEY, miniOnExitEnabled(storeGet(MINI_ON_EXIT_KEY)) ? '0' : '1'); S.ui.refreshPanel(); break;
    case 'autopip': { const on = storeGet(AUTOPIP_KEY) !== '1'; storeSet(AUTOPIP_KEY, on ? '1' : '0'); S.ui.video.autoPictureInPicture = on; S.ui.refreshPanel(); break; }
    case 'season': ensureEpisodes(Number(data.season)); break;
    case 'episode': playEpisode(Number(data.season), Number(data.episode)); break;
    case 'epsearch': S.P.epQuery = data.q || ''; if (!S.P.epQuery) S.P.epSearchOpen = false; S.ui.refreshPanel(); if (!S.P.epSearchOpen) S.ui.focusEpSearch(false); break;
    case 'ep-search': {
      S.P.epSearchOpen = !(S.P.epSearchOpen || S.P.epQuery);
      if (!S.P.epSearchOpen) S.P.epQuery = '';
      S.ui.refreshPanel();
      S.ui.focusEpSearch(S.P.epSearchOpen);
      break;
    }
    case 'ep-seen': {
      Promise.resolve(userStore.setWatched(S.P.req.key, [{ season: Number(data.season), episode: Number(data.episode) }], data.seen === '1')).then(() => S.ui.refreshPanel());
      break;
    }
    case 'ep-season-seen': {
      const sn = Number(data.season);
      const aired = (S.P.episodes.get(sn) || []).filter((e) => e.aired);
      const all = aired.every((e) => userStore.isWatched(S.P.req.key, sn, e.episode));
      Promise.resolve(userStore.setWatched(S.P.req.key, aired.map((e) => ({ season: sn, episode: e.episode })), !all)).then(() => { S.ui.refreshPanel(); S.ui.toast(all ? tr('Saison marquée non vue') : tr('Saison marquée comme vue')); });
      break;
    }
    case 'ep-next-unseen': {
      const start = S.P.panelSeason ?? S.P.cur.season ?? 1;
      const seen = (sn, e) => userStore.isWatched(S.P.req.key, sn, e);
      const skipFillers = getSkipPref('filler');
      const from = firstUnseen(S.P.seasons, S.P.episodes, start, seen, skipFillers);
      if (!from) {
        // Réglage filler actif : il peut rester des épisodes non vus, mais seulement des fillers ou des récaps.
        const onlyFillers = skipFillers && !!firstUnseen(S.P.seasons, S.P.episodes, start, seen);
        S.ui.toast(onlyFillers ? tr('Il ne reste que des épisodes filler') : tr('Tous les épisodes diffusés sont vus'));
        break;
      }
      S.P.epQuery = '';
      S.P.epSearchOpen = false;
      ensureEpisodes(from.season).then(() => S.ui.revealEpisode(from.episode));
      break;
    }
    case 'mark-open': toggleOpen(S.ui.isMarkOpen, () => S.ui.openMark(), () => S.ui.closeMark(true)); break;
    default: break;
  }
}

function updateStyle(patch) {
  const next = normalizeSubStyle({ ...S.P.subs.style, ...patch });
  S.P.subs.style = next;
  writeSubStyle(next);
  // « Par défaut : Auto / Toujours / Jamais » : « Jamais » coupe les sous-titres automatiques du profil (réglage Audio et sous-titres).
  if (patch.mode !== undefined) { setLangPrefs({ subsOn: next.mode !== 'off' }); pushPrefs(); }
  S.ui.refreshPanel();
}

// ---------- Panneaux ----------


/**
 * Synchro automatique des sous-titres : pourquoi elle est impossible ici ('' si possible). Web : écoute de la lecture ou son lu par
 * plages. mpv (Windows, Android) : son lu par plages depuis le lien de la source (LAST-1755) ; pas pour une piste que mpv dessine.
 */
function autoSyncBlock(p, sup) {
  if (p.engine.kind === 'html') return sup.ok ? '' : sup.reason || tr('Indisponible pour ce flux.');
  if (p.engine.kind !== 'mpv') return tr('Indisponible avec ce lecteur.');
  if (p.subs.native) return tr('Indisponible pour une piste intégrée au fichier : choisis une piste externe.');
  return /^https?:/i.test(p.mediaUrl || '') ? '' : tr('Indisponible pour un fichier lu depuis cet appareil.');
}

export function panelData(name) {
  const p = S.P;
  if (!p || !p.view) return {};
  if (name === 'tracks') {
    // Lecteur externe (VLC…) : aucun moteur dans la page, donc aucune piste à lister.
    if (!p.engine) return {};
    const tracks = p.engine.audioTracks();
    const hasApi = p.engine.kind !== 'html' || !!S.ui.video.audioTracks || !!p.engine.hls;
    const titles = {};
    tracks.forEach((t) => { titles[t.id] = t.title || ''; });
    const subTracks = allSubtitleTracks();
    subTracks.forEach((t) => { titles[t.id] = t.title || ''; });
    const s = p.subs;
    const cues = s.native ? s.nativeCues : s.cues;
    const sup = levelProbeSupported(S.ui.video);
    const sync = s.sync;
    return {
      audio: {
        groups: groupAudioTracks(tracks, audioPreference(), titles),
        note: hasApi ? tr('Une seule piste audio dans ce flux.') : tr('Ce navigateur n’expose pas les pistes audio d’un fichier lu directement.'),
        canTranscode: !tracks.length && !hasApi && p.choice && p.choice.engine === 'direct',
      },
      subs: {
        sections: sectionSubtitleTracks(subTracks, [wantedSubLang(activeLangPrefs())], titles), selectedId: s.selectedId, secondaryId: s.secondaryId,
        second: secondaryChoices(subTracks, activeLangPrefs(), s.selectedId, trackContext().canSecondary).map((t) => ({ id: t.id, label: t.label })), offset: s.offset, rate: s.rateId, rateHint: s.rateHint,
        style: { ...s.style, mode: effectiveSubMode() }, styleOpen: s.styleOpen, loading: s.loading,
        sync: {
          canAuto: !!s.selectedId && cues.length > 0 && autoSyncBlock(p, sup) === '', reason: !s.selectedId ? tr('Choisis d’abord une piste de sous-titres.') : !cues.length ? tr('Pas de texte à caler pour cette piste.') : autoSyncBlock(p, sup),
          state: sync.state, message: sync.message, seconds: sync.probe ? sync.probe.seconds() : 0, target: AUTOSYNC_TARGET,
        },
      },
    };
  }
  if (name === 'settings') {
    const v = p.view;
    const st = p.engine.state();
    const web = v.web === 'direct' ? { html: '<b class="lp-tag is-sync">' + tr('Lecture directe</b>') } : v.web === 'convert' ? { html: '<b class="lp-tag is-warn">' + tr('Conversion</b>') } : null;
    const rows = [
      [tr('Résolution'), [v.quality, v.sourceType].filter(Boolean).join(' · ') || tr('Inconnue')],
      [tr('Codec'), [v.codec, ...v.hdr].filter(Boolean).join(' · ') || tr('Inconnu')],
      [tr('Débit'), [v.bitrateLabel, v.sizeLabel].filter(Boolean).join(' · ') || tr('Inconnu')],
      [tr('Langue'), v.langs.map((l) => l.label + (l.verified ? ' ✓' : '')).join(', ') || tr('Inconnue')],
      [tr('Fournisseur'), v.provider || v.statusLabel],
    ];
    if (web) rows.push([tr('Lecture'), web]);
    if (p.choice) rows.push([tr('Moteur'), p.choice.label]);
    if (p.audioMode) rows.push([tr('Son'), { html: '<b class="lp-tag ' + (p.audioMode === 'app' ? 'is-sync' : 'is-warn') + '">' + (p.audioMode === 'app' ? tr('Décodé par l’app') : tr('Sans son')) + '</b>' }]);
    return {
      rate: st.rate, source: rows, aspect: p.aspect, thumbs: storeGet(THUMBS_KEY) !== '0', whoAuto: whoAutoEnabled(), chapters: chaptersOn(), whoAvailable: whoAvailable(p), thumbsAvailable: thumbSourceOf(p).mode !== 'none', autoPip: storeGet(AUTOPIP_KEY) === '1', pipAvailable: p.engine.supportsPip(), autoPipAvailable: p.engine.kind !== 'mpv' && p.engine.supportsPip(),
      miniAvailable: canMinimize(), miniOnExit: miniOnExitEnabled(storeGet(MINI_ON_EXIT_KEY)),
      canMark: markAllowed(p),
      night: nightStored(), nightState: p.engine.nightState ? p.engine.nightState() : 'off',
      pictureHtml: pictureHtml(picturePanel(p)),
    };
  }
  if (name === 'episodes') {
    const s = p.panelSeason ?? p.cur.season ?? 1;
    const all = (p.episodes.get(s) || []).map((e) => {
      const pr = userStore.getProgress(p.req.key, s, e.episode);
      return { ...e, watched: userStore.isWatched(p.req.key, s, e.episode), progress: pr && pr.duration ? pr.position / pr.duration : 0 };
    });
    return {
      seasons: p.seasons, season: s, episodes: filterEpisodes(all, p.epQuery), loading: !!p.episodesLoading, error: !!p.episodesError, current: p.cur, query: p.epQuery, searchOpen: !!(p.epSearchOpen || p.epQuery),
      logo: p.meta.logo, backdrop: p.meta.backdrop ? IMG('w780', p.meta.backdrop) : '', poster: p.meta.poster ? IMG('w342', p.meta.poster) : '', title: p.meta.title, total: all.length, watchedCount: all.filter((e) => e.watched).length,
    };
  }
  if (name === 'info') {
    const v = p.view;
    const eps = p.episodes.get(p.cur.season);
    const ep = eps && eps.find((e) => e.episode === p.cur.episode);
    const [title, sub] = headingFor(p);
    const rows = [
      [tr('Moteur'), p.choice ? p.choice.label : '…'],
      [tr('Conversion'), p.choice && p.choice.engine === 'hls' ? CONVERSION_LABEL[p.conversion || 'unknown'] : tr('Aucune (lecture directe)')],
      ...(p.audioMode ? [[tr('Son'), AUDIO_MODE_LABEL[p.audioMode] + (p.audioMode === 'app' ? '' : ' · ' + p.audioNote)]] : []),
      [tr('Qualité'), [v.quality, v.sourceType, v.codec, ...v.hdr].filter(Boolean).join(' · ')],
      [tr('Origine'), v.origins.map((o) => o.name).join(', ') || tr('Inconnue')],
      [tr('Audio'), v.audio || tr('Inconnu')],
      [tr('Taille'), [v.sizeLabel, v.bitrateLabel, v.durationLabel && '≈ ' + v.durationLabel].filter(Boolean).join(' · ') || tr('Inconnue')],
      [tr('Statut'), v.statusLabel],
      [tr('Fichier'), v.filename || '—'],
    ];
    if (v.releaseGroup) rows.push([tr('Release'), v.releaseGroup]);
    if (p.probeTracks.height) rows.push([tr('Vidéo'), p.probeTracks.width + '×' + p.probeTracks.height + ' · ' + (p.probeTracks.videoCodec || '').toUpperCase()]);
    if (p.choice) rows.push([tr('Pourquoi ce moteur'), p.choice.reason]);
    // Le serveur de streaming ne sert plus qu'à la conversion HLS (web) : sinon, lecture directe du lien débridé.
    if (p.debridVia) rows.push([tr('Débridé par'), p.debridVia]);
    rows.push([tr('Serveur de streaming'), p.choice && p.choice.viaServer ? serverBase() : isOfflineView(p.view) ? tr('Non utilisé · fichier téléchargé') : tr('Non utilisé · lecture directe du lien débridé')]);
    const m = p.model;
    return {
      title, episode: sub, synopsis: (ep && ep.overview) || p.meta.overview, rating: m && m.vote ? Number(m.vote).toFixed(1) + ' / 10' : '',
      cast: playerCast(p).slice(0, 12), rows,
    };
  }
  return {};
}

// ---------- Clavier ----------

export function onKey(e) {
  if (!S.P || S.ui.root.hidden) return;
  // Saisie d'une réaction ou d'une réponse dans une bulle : aucun raccourci du lecteur (Échap est géré par chaque champ).
  if (e.target instanceof Element && (e.target.closest('.lp-react') || e.target.closest('.lp-notemenu') || e.target.closest('.lp-bubble') || e.target.closest('.lp-mk') || e.target.closest('.lp-mk-h'))) return;
  // Fenêtre par-dessus le lecteur (feedback…) : elle garde le clavier (Espace et flèches dans le champ de saisie).
  if (document.querySelector('.sh-veil')) return;
  const modal = document.getElementById('modal');
  if (modal && !modal.hidden) return; // une fenêtre de l'application (note, etc.) gère ses propres touches
  // Salon d'attente ouvert par-dessus le lecteur : aucun raccourci de lecture.
  if (document.body.classList.contains('has-party-lobby')) return;
  const t = e.target instanceof Element ? e.target : null;
  // Panneau et bandeau du salon : Échap y replie d'abord leur menu (ou rend le focus), et leurs cases et boutons radio gardent
  // Espace et les flèches. Sans cela, Échap quittait le lecteur, donc le salon.
  if (t && t.closest('.lp-party, .ps-band') && (e.key === 'Escape' || t.closest('input:not([type="text"]), select'))) return;
  // Comparer avant / après : Échap le referme sans quitter le lecteur.
  if (e.key === 'Escape' && isComparing()) { e.preventDefault(); e.stopImmediatePropagation(); closeCompare(); return; }
  // Recherche d'épisode : Échap referme le champ (et vide le filtre) sans fermer le panneau (ODY-202).
  if (e.key === 'Escape' && t && t.closest('.lp-search')) { e.preventDefault(); e.stopImmediatePropagation(); onAction('ep-search'); return; }
  // Mini-lecteur : aucun raccourci global, sauf « I » pour agrandir (jamais pendant une saisie).
  if (miniState.mini) {
    const field = !!(t && t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
    if ((e.key === 'i' || e.key === 'I') && !field && !e.ctrlKey && !e.altKey && !e.metaKey && !e.repeat) { e.preventDefault(); e.stopImmediatePropagation(); expandPlayer(); }
    return;
  }
  // Panneau de clip (LAST-1725) : il garde ses touches ; Échap le referme avant de quitter quoi que ce soit.
  if (clipOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeClip(); return; }
    if (t && t.closest('.lp-clip')) return;
  }
  // Échap referme d'abord le marquage de segment (poignées sur la barre).
  // Échap referme le calque « Qui est à l'écran ? » avant de quitter quoi que ce soit.
  // Même chose pour le panneau « C'est quoi cette musique ? ».
  if (isMusicOpen() && !(t && t.closest('input, textarea, select')) && musicKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
  if (e.key === 'Escape' && isWhoOpen()) { e.preventDefault(); e.stopImmediatePropagation(); closeWho(); return; }
  // Flèches, OK et Retour pilotent le calque (visages, panneau) au lieu de la lecture.
  if (isWhoOpen() && !(t && t.closest('input, textarea, select')) && whoKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
  if (e.key === 'Escape' && S.ui.isMarkOpen()) { e.preventDefault(); e.stopImmediatePropagation(); S.ui.closeMark(true); return; }
  const typing = !!(t && t.closest('input[type="text"], textarea, select'));
  // Recherche dans les dialogues : le panneau gère haut et bas entre le champ et les résultats.
  if (S.ui.panel === 'dialog' && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && t && t.closest('.lp-dlg')) return;
  // Le sélecteur de sources (dans un panneau) gère lui-même ses flèches ; Échap le ferme.
  if (S.ui.panel === 'sources' && e.key !== 'Escape' && e.key !== 'Backspace' && /^(Arrow|Home$|End$)/.test(e.key)) return;
  const action = keyToAction(e.key, { panelOpen: !!S.ui.panel, typing }, { ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey, shift: e.shiftKey });
  S.ui.wake();
  if (!action) return;
  if (action.type === 'wake') return;
  if (action.type === 'nav') { e.preventDefault(); e.stopImmediatePropagation(); S.ui.navPanel(action.dir); return; }
  e.preventDefault();
  e.stopImmediatePropagation();
  // Lecteur externe (view sans engine) : seule la fermeture (back) est traitée.
  if ((!S.P.view || !S.P.engine) && action.type !== 'back') return;
  const st = S.P.view && S.P.engine ? S.P.engine.state() : null;
  switch (action.type) {
    case 'toggle-play': togglePlay(); break;
    case 'play': if (!st || st.paused) togglePlay(); break;
    case 'pause': if (st && !st.paused) togglePlay(); break;
    case 'seek': seekBy(action.by); break;
    case 'volume': { S.P.engine.setMuted(false); const v = stepVolume(st.volume, action.by); S.P.engine.setVolume(v); rememberVolume(v); S.ui.toast(tr('Volume {v} %', { v: Math.round(v * 100) }), 900); break; }
    case 'fullscreen': toggleFullscreen(); break;
    case 'mute': S.P.engine.setMuted(!st.muted); break;
    case 'skip': onAction('skip'); break;
    case 'pip': togglePip(); break;
    case 'panel': S.ui.togglePanel(action.name); break;
    case 'mini': if (!minimizePlayer()) S.ui.toast(tr('Réduction indisponible ici')); break;
    case 'dialog': openDialogPanel(); break;
    case 'next': onAction('next'); break;
    case 'chapter': chapterKey(action.dir); break;
    case 'back':
      switch (backStep({ panelOpen: !!S.ui.panel, shellFullscreen: !!S.shell && S.shellFullscreen, docFullscreen: !!document.fullscreenElement, shellPip: !!S.shell && S.shellPip })) {
        case 'panel': S.ui.closePanel(); break;
        case 'shell-pip': togglePip(); break;
        case 'shell-fullscreen': toggleFullscreen(); break;
        case 'doc-fullscreen': document.exitFullscreen().catch(() => {}); break;
        default: leavePlayer();
      }
      break;
    default: break;
  }
}

// ---------- Recherche dans les dialogues (LAST-1723) ----------

/** Panneau « Chercher une réplique » : module chargé au premier usage (hors démarrage). */
function openDialogPanel() {
  if (!S.P || !S.P.view || !S.P.engine) return;
  if (S.P.engine.kind === 'native') { S.ui.toast(tr('Recherche dans les dialogues indisponible avec ce lecteur')); return; }
  void import('./sessionDialog.js').then((m) => m.toggleDialog()).catch(() => S.ui.toast(tr('Recherche dans les dialogues indisponible')));
}

// ---------- Feedback (LAST-1654) ----------

/** Ouvre la fenêtre de feedback par-dessus le lecteur, lecture en pause. `fromError` : joint l'erreur affichée. */
function openPlayerFeedback(fromError) {
  if (!S.P) return;
  const opener = document.activeElement;
  if (S.P.engine && !fromError) S.P.engine.pause();
  void import('../ui/feedback.js').then((m) => m.openFeedback({ player: true, error: fromError ? recentError() : undefined, opener }));
}

/**
 * État du lecteur joint au feedback (Sentry seulement) : titre, épisode, position, moteur, source (qualité, langues, taille,
 * fichier), pistes et tampon. Jamais l'adresse du flux ni la configuration d'un addon.
 */
export function playerFeedbackContext() {
  const p = S.P;
  if (!p) return null;
  const out = { Titre: p.meta.title || '', Clé: p.req.key || '' };
  if (p.cur && p.cur.season) out['Épisode'] = 'S' + p.cur.season + 'E' + p.cur.episode;
  if (p.engine) {
    const st = p.engine.state();
    out.Position = Math.round(st.time) + ' s / ' + Math.round(st.duration) + ' s';
    out['Tampon'] = Math.max(0, Math.round((st.cacheTime || 0) - st.time)) + ' s';
    out.Lecture = st.buffering ? 'chargement' : st.paused ? 'pause' : tr('en cours');
    out.Vitesse = st.rate || 1;
  }
  out.Tentatives = p.attempts || 0;
  if (p.view) for (const [k, v] of panelData('info').rows || []) if (v) out[k] = v;
  out.Langues = p.view ? p.view.langs.map((l) => l.label).join('/') : '';
  out['Pistes audio'] = p.probeTracks.audio.map((a) => a.label).join(', ').slice(0, 200);
  out['Sous-titres'] = p.subs.selectedId ? String(p.subs.selectedId) + (p.subs.offset ? ' ' + tr('(décalage {offset} s)', { offset: p.subs.offset }) : '') : 'aucun';
  return out;
}
