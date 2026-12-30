import { isConfigured } from '../data/config';
import { postLt } from '../data/lt';
import { pushPrefs } from '../data/auth';
import { setLangPrefs, wantedSubLang } from '../data/langPrefs';
import { getSkipPref } from '../data/prefs';
import { userStore } from '../data/userStore';
import { addonVideoOf } from './addonRequest';
import { openSourcePicker } from '../sources/picker';
import { IMG } from '../ui/constants';
import { levelProbeSupported } from './audiolevel';
import { APP_DOWNLOAD_URL } from './appDownload';
import { CONVERSION_LABEL } from './engine';
import { filterEpisodes, firstUnseen } from './episodes';
import { manualSubPlan } from './langAnnounce';
import { secondaryChoices } from './langPolicy';
import { keyToAction, SEEK_STEP, stepVolume } from './keys';
import { tvEpisodesKey } from './panelRemote';
import { isTvMode, pendingCard, runTvAction, tvBackStep, tvFocusOf, tvPlayerKey } from '../ui/playerRemote';
import { MINI_ON_EXIT_KEY, miniOnExitEnabled } from './mini';
import { isOfflineView } from './offlinePlay';
import { remember } from './memory';
import { backStep, setShellFullscreen, setShellPip } from './shell';
import { activeSkip, buildSubmission } from './skip';
import { dropOwnMark, ownMarksKey, saveOwnMark } from './ownMarks';
import { setOwnSegments } from './sessionMarkers';
import { serverBase } from './server';
import { normalizeSubStyle, writeSubStyle } from './subs';
import { rateChoice } from './subsync';
import { groupAudioTracks, sectionSubtitleTracks } from './trackgroups';
import { partyBridge } from '../party/bridge';
import { togglePartyPanel } from '../ui/partypanel';
import { toggleOpen } from '../ui/disclosure';
import { playBest } from './session';
import { closePlayer } from './sessionClose';
import { streamInstead } from './sessionFailover';
import { chooseResume, continueWith, ensureEpisodes } from './sessionOpen';
import { externalAction } from './externalScreen';
import { castAction, castSeekBy, castTogglePlay, endCasting, isCasting } from './sessionCast';
import { AUDIO_MODE_LABEL, playView } from './sessionPlay';
import { catchUp, openReactHere, shareHere, toggleCinemaMenu } from './sessionSocial';
import { clipOpen, closeClip } from './sessionClip';
import { S, activeLangPrefs, audioPreference, AUTOPIP_KEY, AUTOSYNC_MIN, AUTOSYNC_TARGET, headingFor, langPrefsOf, miniState, nextRef, originalLangOf, storeGet, storeSet, THUMBS_KEY } from './sessionState';
import { nightStored, storeNight } from './nightPref';
import { choosePicture, closeCompare, isComparing, openCompare, pictureHtml, picturePanel } from './sessionPicture';
import { cancelAddonThumb, thumbSourceOf } from './sessionThumbs';
import { recentError } from '../data/feedback';
import { refreshUI, saveProgress } from './sessionTick';
import { chapterKey, chaptersOn, toggleChapters } from './chapterHub';
import { allSubtitleTracks, clearSecondary, effectiveSubMode, ensureExternalSubs, finishAutoSync, forceTranscoding, saveSync, selectSecondary, selectSubtitle, startAutoSync, stopAutoSync, trackContext, transcodeAction } from './sessionTracks';
import { closeWho, isWhoOpen, openPerson, playerCast, toggleWho, toggleWhoAuto, whoAutoEnabled, whoAvailable, whoBack, whoKey } from './sessionWho';
import { canMinimize, expandPlayer, leavePlayer, minimizePlayer, rememberVolume } from './sessionUi';
import { t as tr, intlLocale } from '../i18n';
import type { ConversionKind } from './engine';
import type { NativeEngine } from './engines';
import type { MarkKind } from './skip';
import type { ProbeSupport } from './audiolevel';
import type { SubtitleStyle } from './subs';
import type { PictureChoice } from './picture';
import type { PlayerEngine, PlayerSession, PlayerUI } from './sessionTypes';
import { unlockFeature } from '../data/features';

const ui = (): PlayerUI => S.ui as PlayerUI;
const eng = (p: PlayerSession): PlayerEngine => p.engine as PlayerEngine;
const cur = (): PlayerSession => S.P as PlayerSession;
const watchOf = (p: PlayerSession) => p.watch as NonNullable<PlayerSession['watch']>;
interface ActionFields { id: string; by: string; open: string; key: string; val: string; season: string; episode: string; q: string; seen: string; rate: string }
export type ActionData = Partial<ActionFields>;


const CAST_ENDS = new Set(['choose-myself', 'stream', 'next', 'episode', 'retry', 'force-hls', 'audio', 'resume', 'restart']);

function guestBlocked() {
  if (!partyBridge.guestLocked()) return false;
  ui().toast(tr('Seul l’hôte du salon change d’épisode'), 1800);
  return true;
}

export function seekTo(t: number): void {
  if (!S.P || !S.P.view || !S.P.engine || isCasting()) return;
  S.P.engine.seek(t);
  watchOf(S.P).reset(Date.now());
  S.P.skipped = null;
}

function seekBy(d: number): void {
  if (!S.P || !S.P.view || !S.P.engine) return;
  if (isCasting()) { castSeekBy(d); return; }
  const st = S.P.engine.state();
  const to = Math.min(st.duration || Infinity, Math.max(0, st.time + d));
  seekTo(to);
  ui().toast((d > 0 ? '+' : '−') + Math.abs(d) + ' s', 900);
  ui().previewTime(to);
}

export function togglePlay() {
  if (!S.P || !S.P.view || !S.P.engine) return;
  if (isCasting()) { castTogglePlay(); return; }
  const st = S.P.engine.state();
  if (st.paused) S.P.engine.play(); else { S.P.engine.pause(); saveProgress(true); }
}

async function toggleFullscreen() {
  if (S.shell) { S.shellFullscreen = !S.shellFullscreen; setShellFullscreen(S.shell, S.shellFullscreen); refreshUI(); return; }
  if (typeof ui().root.requestFullscreen !== 'function') { iosFullscreen(); return; }
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await ui().root.requestFullscreen();
  } catch (_) { ui().toast(tr('Plein écran indisponible')); }
}

let standaloneHint = false;
function iosFullscreen() {
  const p = S.P;
  const v = ui().video;
  if (p && p.engine && p.engine.kind === 'html' && v && typeof v.webkitEnterFullscreen === 'function') {
    try { v.webkitEnterFullscreen(); return; } catch (_) {}
  }
  const standalone = (globalThis.navigator && (globalThis.navigator as Navigator & { standalone?: boolean }).standalone === true) || (globalThis.matchMedia && globalThis.matchMedia('(display-mode: standalone)').matches);
  if (!standalone && !standaloneHint) {
    standaloneHint = true;
    ui().toast(tr('Le lecteur occupe déjà tout l’écran. Pour masquer les barres de Safari : Partager → Sur l’écran d’accueil, puis ouvre Laststream depuis son icône.'), 8000);
  }
}

async function togglePip() {
  if (S.shell && S.P && eng(S.P).kind === 'mpv') { setShellPip(S.shell, !S.shellPip); return; }
  if (!S.P || !S.P.view || !eng(S.P).supportsPip()) { ui().toast(tr('Image dans l’image indisponible ici')); return; }
  try { await eng(S.P).togglePip(); } catch (_) { ui().toast(tr('Image dans l’image refusée par le navigateur')); }
}

export function showSourcesPanel(reasons: string[] = []) {
  const p = S.P;
  if (!p) return;
  if (S.nativeEng && p.engine === S.nativeEng) S.nativeEng.closeNow();
  if (p.addon && !p.views.length) { ui().toast(tr('Aucune source trouvée pour ce titre'), 3500); closePlayer(); return; }
  expandPlayer();
  ui().setLoading(null);
  ui().root.classList.remove('is-searching');
  const host = ui().mountPanel('sources', tr('Sources'));
  openSourcePicker(p.req, null, {
    host, views: p.views, pending: p.pending || [], imdb: p.imdb, currentIndex: p.view && !p.failing ? p.view.index : null, notice: reasons, originalLang: originalLangOf(p), lp: langPrefsOf(p),
    onPick: (view, views) => {
      if (!S.P || S.P.token !== p.token) return;
      p.fallbackFilter = null;
      p.manualPick = true;
      ui().closePanel(true);
      p.views = views;
      p.ranked = [...views];
      if (!p.view) { p.req.imdb = p.req.imdb || p.imdb; continueWith(view, { resume: p.resumeMode || 'ask' }); return; }
      if (view.index === p.view.index && !p.failing) { ui().focusFirst(); return; }
      if (p.casting) endCasting(p, 'pause');
      const st = eng(p).state();
      p.attempts = 0;
      p.tried = new Set();
      ui().toast(tr('Changement de source…'));
      playView(view, st.time > 5 ? st.time : 0);
      ui().focusFirst();
    },
  });
}

function resumeNative(p: PlayerSession | null): void {
  if (p && p.engine && p.engine.kind === 'native') p.engine.play();
}

function leaveNativeForNext(engine: NativeEngine): void {
  if (!S.nativeMini) { engine.closeNow(); return; }
  engine.pause();
  const loadId = engine.loadId;
  engine.isMini().then((mini: boolean) => {
    if (mini || engine !== S.nativeEng || engine.loadId !== loadId) return;
    S.nativeMini = false;
    engine.closeNow();
  });
}

export function playEpisode(season: number, episode: number) {
  const p = S.P;
  if (!p) return Promise.resolve();
  if (guestBlocked()) { resumeNative(p); return Promise.resolve(); }
  ui().closePanel(true);
  ui().closeMark(false);
  if (p.engine && p.engine.kind === 'native') leaveNativeForNext(p.engine as NativeEngine);
  if (p.addon) {
    const video = addonVideoOf(p.addon.videos, season, episode);
    return playBest({ ...p.req, season, episode, streamId: video ? video.id : null }, p.opener, { resume: 'none' });
  }
  const info = (p.episodes.get(season) || []).find((e) => e.episode === episode);
  const streamId = (info && info.streamId) || null;
  return playBest({ ...p.req, season, episode, imdb: p.imdb, streamId }, p.opener, { resume: 'none', notYetAired: info && !info.aired ? info.airDate : '' });
}

export const notYetAiredMessage = (iso: string) => tr('Pas encore disponible — diffusion le {v}', { v: new Date(iso + 'T12:00:00').toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long', year: 'numeric' }) });

export const markAllowed = (p: PlayerSession) => !!p.imdb && isConfigured();

export function streamEpisode(p: PlayerSession): { season: number; episode: number } {
  if (p.req.type !== 'tv') return { season: 0, episode: 0 };
  const season = p.cur?.season ?? p.req.season ?? 1;
  const episode = p.cur?.episode ?? p.req.episode ?? 1;
  const known = p.streamEp && p.streamEp.of === season + ':' + episode ? p.streamEp : null;
  return known ? { season: known.season, episode: known.episode } : { season, episode };
}

export function submitTarget(): { type: 'movie' | 'series'; imdbId: string; season: number; episode: number } {
  const p = cur();
  return { type: p.req.type === 'tv' ? 'series' : 'movie', imdbId: p.imdb as string, ...streamEpisode(p) };
}

export async function sendSegment(kind: MarkKind, start: number, end: number, negative: boolean): Promise<boolean> {
  const p = cur();
  const body = buildSubmission(submitTarget(), kind, start, end, eng(p).state().duration, negative);
  if (!body) { ui().toast(tr('Segment invalide : il doit durer au moins 3 s')); return false; }
  try {
    await postLt('skip/submit', body);
    const key = ownMarksKey(body.imdbId, body.season, body.episode);
    if (negative) {
      dropOwnMark(key, kind);
      p.ownSegments = (p.ownSegments || []).filter((s) => s.kind !== kind);
      p.segments = p.segments.filter((s) => !(s.kind === kind && (s.inferred || s.own)));
      ui().setSkip(null);
      ui().toast(tr('Merci, signalé : ce segment ne sera plus proposé'));
    } else {
      setOwnSegments(p, saveOwnMark(key, kind, body.start, body.end));
      ui().toast(tr('Merci, segment envoyé et utilisable tout de suite'));
    }
    return true;
  } catch (_) {
    ui().toast(tr('Envoi impossible pour le moment'));
    return false;
  }
}


function keptNote() {
  return S.P && S.P.req.type === 'tv' && activeLangPrefs().useMemory !== false ? ' · ' + tr('gardé pour les prochains épisodes') : '';
}

export function onAction(act: string, data?: ActionData): void {
  if (!S.P) return;
  const d = data as ActionFields;
  if (act === 'close') { closePlayer(); return; }
  if (isCasting() && CAST_ENDS.has(act)) endCasting(S.P, 'pause');
  if (act === 'minimize') { if (!minimizePlayer()) closePlayer(); return; }
  if (act === 'leave') { leavePlayer(); return; }
  if (act === 'expand') { expandPlayer(); return; }
  if (act === 'party') { togglePartyPanel(); return; }
  if (act === 'feedback' || act === 'report-error') { openPlayerFeedback(act === 'report-error'); return; }
  if (act === 'react') { toggleOpen(ui().isReactOpen, openReactHere, () => ui().closeReact(true)); return; }
  if (act === 'cinema') { toggleCinemaMenu(); return; }
  if (act === 'share') { shareHere(); return; }
  if (act === 'who-person') { openPerson(d && d.id); return; }
  if (act === 'catch-up') { catchUp(); return; }
  if (act === 'app-download') { window.open(APP_DOWNLOAD_URL, '_blank', 'noopener'); return; }
  if (act === 'stream') { streamInstead({ force: true }); return; }
  if (act === 'source') { toggleOpen(() => ui().panel === 'sources', () => { if (isOfflineView(cur().view)) streamInstead({ picker: true }); else showSourcesPanel(); }, () => ui().closePanel()); return; }
  if (act === 'choose-myself') {
    if (S.P.race) { S.P.race.cancel(); S.P.race = null; }
    S.P.pickMine = true;
    S.P.view = null;
    showSourcesPanel();
    return;
  }
  if (act.startsWith('ext-')) { externalAction(act); return; }
  if (act === 'cast' || act.startsWith('cast-')) { castAction(act); return; }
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
    case 'info': ui().togglePanel('info'); break;
    case 'who': void toggleWho(); break;
    case 'dialog': openDialogPanel(); break;
    case 'skip': { const seg = activeSkip(S.P.segments, st.time); if (seg) { seekTo(seg.end); ui().toast(tr('Passé')); unlockFeature('passer-intro'); } break; }
    case 'skip-wrong': { const seg = activeSkip(S.P.segments, st.time); if (seg) sendSegment(seg.kind as MarkKind, seg.start, seg.end, true); break; }
    case 'next': { const nx = nextRef(); if (nx) playEpisode(nx.season, nx.episode); else { ui().toast(tr('Dernier épisode')); resumeNative(S.P); } break; }
    case 'next-dismiss': S.P.nextDismissed = true; ui().setNextCard(null); break;
    case 'end-dismiss': S.P.endDismissed = true; ui().setEndRow(false); break;
    case 'more-info': case 'recs': {
      const key = S.P.req.key;
      closePlayer();
      setTimeout(() => {
        if (location.hash !== '#/' + key.replace(':', '/')) location.hash = '#/' + key.replace(':', '/');
        if (act === 'recs') setTimeout(() => { const el = document.querySelector('#detail [data-tab="recs"], #detail .f-recs, #detail #f-recs'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 700);
      }, 50);
      break;
    }
    case 'langsettings': closePlayer(); location.hash = '#/settings/audio'; break;
    case 'resume': chooseResume(true); break;
    case 'restart': chooseResume(false); break;
    case 'retry': { const v = S.P.view; S.P.tried = new Set(); S.P.attempts = 0; playView(v, st.time > 5 ? st.time : 0); break; }
    case 'audio': {
      if (!S.P.engine) break;
      const t = S.P.engine.audioTracks().find((x: { id: unknown }) => x.id === d.id);
      if (t && t.lang) remember(S.P.req.key, { audio: t.lang });
      S.P.applier.markManual();
      if (!t || S.P.engine.setAudioTrack(d.id) === false) { ui().toast(tr('Langue audio non modifiable avec cette source'), 6000, transcodeAction()); break; }
      watchOf(S.P).reset(Date.now());
      setTimeout(() => ui().refreshPanel(), 200);
      ui().toast(tr('Audio : {label}', { label: t.label }) + keptNote());
      break;
    }
    case 'force-hls': forceTranscoding(); break;
    case 'sub': {
      const t = d.id ? allSubtitleTracks().find((x) => x.id === d.id) : null;
      remember(S.P.req.key, { sub: t ? t.lang || 'off' : 'off' });
      const plan = manualSubPlan(allSubtitleTracks(), activeLangPrefs(), d.id || null, trackContext().canSecondary, !!s.secondaryId);
      S.P.applier.manualSub(d.id || null, !!plan.secondaryId, !!activeLangPrefs().learn && !!t && !plan.toast);
      clearSecondary();
      selectSubtitle(d.id || null);
      if (plan.secondaryId) selectSecondary(plan.secondaryId);
      if (plan.toast) ui().toast(plan.toast, 4500);
      else if (keptNote()) ui().toast((t ? tr('Sous-titres : {label}', { label: t.label }) : tr('Sous-titres désactivés')) + keptNote());
      break;
    }
    case 'sub2': S.P.applier.manualSecondary(); clearSecondary(); if (d.id) selectSecondary(d.id); break;
    case 'subsearch': ensureExternalSubs(false, true); break;
    case 'suboffset': s.offset = Math.max(-120, Math.min(120, Math.round((s.offset + Number(d.by)) * 10) / 10)); saveSync(); ui().refreshPanel(); break;
    case 'suboffset-reset': s.offset = 0; s.rate = 1; s.rateId = 'none'; s.rateHint = ''; saveSync(); ui().refreshPanel(); break;
    case 'subrate': { const r = rateChoice(d.id); s.rate = r.ratio; s.rateId = r.id; s.rateHint = ''; saveSync(); ui().refreshPanel(); break; }
    case 'autosync': startAutoSync(); break;
    case 'autosync-now':
      if (s.sync.probe && s.sync.probe.seconds() >= AUTOSYNC_MIN) finishAutoSync(); else ui().toast(tr('Encore un peu de lecture ({AUTOSYNC_MIN} s minimum)', { AUTOSYNC_MIN }));
      break;
    case 'autosync-cancel': stopAutoSync(); ui().refreshPanel(); break;
    case 'style-open': s.styleOpen = d.open === '1'; break;
    case 'substyle': updateStyle({ [d.key]: d.key === 'size' ? Number(d.val) : d.val }); break;
    case 'substep': updateStyle({ [d.key]: ((s.style as unknown as Record<string, number>)[d.key] as number) + Number(d.by) }); break;
    case 'rate': S.P.engine.setRate(Number(d.rate)); setTimeout(() => ui().refreshPanel(), 50); break;
    case 'night': {
      const on = !nightStored();
      storeNight(on);
      if (on) unlockFeature('mode-nuit');
      Promise.resolve(S.P.engine.setNight ? S.P.engine.setNight(on) : 'unavailable').then((st) => {
        ui().refreshPanel();
        if (on && st === 'unavailable') ui().toast(tr('Mode nuit indisponible pour cette source dans le navigateur'), 4500);
      });
      break;
    }
    case 'picture':
      Promise.resolve(choosePicture(d.val as PictureChoice)).then((st) => {
        ui().refreshPanel();
        if (st === 'unavailable') ui().toast(tr('Image améliorée indisponible pour cette source'), 4500);
      });
      break;
    case 'picture-compare': ui().closePanel(true); openCompare(); break;
    case 'whoauto': toggleWhoAuto(); ui().refreshPanel(); break;
    case 'chapters': toggleChapters(); break;
    case 'thumbs': storeSet(THUMBS_KEY, storeGet(THUMBS_KEY) === '0' ? '1' : '0'); (S.thumbs as NonNullable<typeof S.thumbs>).cancel(); cancelAddonThumb(); ui().refreshPanel(); break;
    case 'aspect': S.P.aspect = d.val; ui().video.style.objectFit = d.val; ui().refreshPanel(); break;
    case 'miniexit': storeSet(MINI_ON_EXIT_KEY, miniOnExitEnabled(storeGet(MINI_ON_EXIT_KEY)) ? '0' : '1'); ui().refreshPanel(); break;
    case 'autopip': { const on = storeGet(AUTOPIP_KEY) !== '1'; storeSet(AUTOPIP_KEY, on ? '1' : '0'); ui().video.autoPictureInPicture = on; ui().refreshPanel(); break; }
    case 'season': ensureEpisodes(Number(d.season)); break;
    case 'episode': playEpisode(Number(d.season), Number(d.episode)); break;
    case 'epsearch': S.P.epQuery = d.q || ''; if (!S.P.epQuery) S.P.epSearchOpen = false; ui().refreshPanel(); if (!S.P.epSearchOpen) ui().focusEpSearch(false); break;
    case 'ep-search': {
      S.P.epSearchOpen = !(S.P.epSearchOpen || S.P.epQuery);
      if (!S.P.epSearchOpen) S.P.epQuery = '';
      ui().refreshPanel();
      ui().focusEpSearch(S.P.epSearchOpen);
      break;
    }
    case 'ep-seen': {
      Promise.resolve(userStore.setWatched(S.P.req.key, [{ season: Number(d.season), episode: Number(d.episode) }], d.seen === '1')).then(() => ui().refreshPanel());
      break;
    }
    case 'ep-season-seen': {
      const sn = Number(d.season);
      const aired = (S.P.episodes.get(sn) || []).filter((e) => e.aired);
      const all = aired.every((e) => userStore.isWatched(cur().req.key, sn, e.episode));
      Promise.resolve(userStore.setWatched(S.P.req.key, aired.map((e) => ({ season: sn, episode: e.episode })), !all)).then(() => { ui().refreshPanel(); ui().toast(all ? tr('Saison marquée non vue') : tr('Saison marquée comme vue')); });
      break;
    }
    case 'ep-next-unseen': {
      const start = S.P.panelSeason ?? S.P.cur.season ?? 1;
      const key = S.P.req.key;
      const seen = (sn: number, e: number) => userStore.isWatched(key, sn, e);
      const skipFillers = getSkipPref('filler');
      const from = firstUnseen(S.P.seasons, S.P.episodes, start, seen, skipFillers);
      if (!from) {
        const onlyFillers = skipFillers && !!firstUnseen(S.P.seasons, S.P.episodes, start, seen);
        ui().toast(onlyFillers ? tr('Il ne reste que des épisodes filler') : tr('Tous les épisodes diffusés sont vus'));
        break;
      }
      S.P.epQuery = '';
      S.P.epSearchOpen = false;
      ensureEpisodes(from.season).then(() => ui().revealEpisode(from.episode));
      break;
    }
    case 'mark-open': toggleOpen(ui().isMarkOpen, () => ui().openMark(), () => ui().closeMark(true)); break;
    default: break;
  }
}

function updateStyle(patch: Partial<SubtitleStyle>): void {
  const p = cur();
  const next = normalizeSubStyle({ ...p.subs.style, ...patch });
  p.subs.style = next;
  writeSubStyle(next);
  if (patch.mode !== undefined) { setLangPrefs({ subsOn: next.mode !== 'off' }); pushPrefs(); }
  ui().refreshPanel();
}

function autoSyncBlock(p: PlayerSession, sup: ProbeSupport): string {
  if (eng(p).kind === 'html') return sup.ok ? '' : sup.reason || tr('Indisponible pour ce flux.');
  if (eng(p).kind !== 'mpv') return tr('Indisponible avec ce lecteur.');
  if (p.subs.native) return tr('Indisponible pour une piste intégrée au fichier : choisis une piste externe.');
  return /^https?:/i.test(p.mediaUrl || '') ? '' : tr('Indisponible pour un fichier lu depuis cet appareil.');
}

export function panelData(name: string) {
  const p = S.P;
  if (!p || !p.view) return {};
  if (name === 'tracks') {
    if (!p.engine) return {};
    const tracks = p.engine.audioTracks();
    const hasApi = p.engine.kind !== 'html' || !!ui().video.audioTracks || !!(p.engine as { hls?: unknown }).hls;
    const titles: Record<string, string> = {};
    tracks.forEach((t: { id: string | number; title?: string }) => { titles[t.id] = t.title || ''; });
    const subTracks = allSubtitleTracks();
    subTracks.forEach((t) => { titles[t.id] = t.title || ''; });
    const s = p.subs;
    const cues = s.native ? s.nativeCues : s.cues;
    const sup = levelProbeSupported(ui().video);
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
    const st = eng(p).state();
    const web = v.web === 'direct' ? { html: '<b class="lp-tag is-sync">' + tr('Lecture directe</b>') } : v.web === 'convert' ? { html: '<b class="lp-tag is-warn">' + tr('Conversion</b>') } : null;
    const rows: Array<[string, string | { html: string }]> = [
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
      rate: st.rate, source: rows, aspect: p.aspect, thumbs: storeGet(THUMBS_KEY) !== '0', whoAuto: whoAutoEnabled(), chapters: chaptersOn(), whoAvailable: whoAvailable(p), thumbsAvailable: thumbSourceOf(p).mode !== 'none', autoPip: storeGet(AUTOPIP_KEY) === '1', pipAvailable: eng(p).supportsPip(), autoPipAvailable: eng(p).kind !== 'mpv' && eng(p).supportsPip(),
      miniAvailable: canMinimize(), miniOnExit: miniOnExitEnabled(storeGet(MINI_ON_EXIT_KEY)),
      canMark: markAllowed(p),
      night: nightStored(), nightState: eng(p).nightState ? eng(p).nightState() : 'off',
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
    const eps = p.episodes.get(p.cur.season as number);
    const ep = eps && eps.find((e) => e.episode === p.cur.episode);
    const [title, sub] = headingFor(p);
    const rows: Array<[string, string]> = [
      [tr('Moteur'), p.choice ? p.choice.label : '…'],
      [tr('Conversion'), p.choice && p.choice.engine === 'hls' ? CONVERSION_LABEL[(p.conversion || 'unknown') as ConversionKind] : tr('Aucune (lecture directe)')],
      ...(p.audioMode ? [[tr('Son'), AUDIO_MODE_LABEL[p.audioMode as keyof typeof AUDIO_MODE_LABEL] + (p.audioMode === 'app' ? '' : ' · ' + p.audioNote)] as [string, string]] : []),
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
    if (p.debridVia) rows.push([tr('Débridé par'), p.debridVia]);
    rows.push([tr('Serveur de streaming'), p.choice && p.choice.viaServer ? serverBase() : isOfflineView(p.view) ? tr('Non utilisé · fichier téléchargé') : tr('Non utilisé · lecture directe du lien débridé')]);
    const m = p.model as { vote?: number | string } | null | undefined;
    return {
      title, episode: sub, synopsis: (ep && ep.overview) || p.meta.overview, rating: m && m.vote ? Number(m.vote).toFixed(1) + ' / 10' : '',
      cast: playerCast(p).slice(0, 12), rows,
    };
  }
  return {};
}

export function onKey(e: KeyboardEvent): void {
  if (!S.P || ui().root.hidden) return;
  if (e.target instanceof Element && (e.target.closest('.lp-react') || e.target.closest('.lp-notemenu') || e.target.closest('.lp-bubble') || e.target.closest('.lp-mk') || e.target.closest('.lp-mk-h'))) return;
  if (document.querySelector('.sh-veil')) return;
  const modal = document.getElementById('modal');
  if (modal && !modal.hidden) return;
  if (document.body.classList.contains('has-party-lobby')) return;
  const t = e.target instanceof Element ? e.target : null;
  if (t && t.closest('.lp-party, .ps-band') && (e.key === 'Escape' || t.closest('input:not([type="text"]), select'))) return;
  if (e.key === 'Escape' && isComparing()) { e.preventDefault(); e.stopImmediatePropagation(); closeCompare(); return; }
  if (e.key === 'Escape' && t && t.closest('.lp-search')) { e.preventDefault(); e.stopImmediatePropagation(); onAction('ep-search', {}); return; }
  if (miniState.mini) {
    const field = !!(t && t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
    if ((e.key === 'i' || e.key === 'I') && !field && !e.ctrlKey && !e.altKey && !e.metaKey && !e.repeat) { e.preventDefault(); e.stopImmediatePropagation(); expandPlayer(); }
    return;
  }
  if (clipOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeClip(); return; }
    if (t && t.closest('.lp-clip')) return;
  }
  if (e.key === 'Escape' && isWhoOpen()) { e.preventDefault(); e.stopImmediatePropagation(); if (!whoKey(e)) closeWho(); return; }
  if (isWhoOpen() && !(t && t.closest('input, textarea, select')) && whoKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
  if (e.key === 'Escape' && ui().isMarkOpen()) { e.preventDefault(); e.stopImmediatePropagation(); ui().closeMark(true); return; }
  const typing = !!(t && t.closest('input[type="text"], textarea, select'));
  if (ui().panel === 'dialog' && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && t && t.closest('.lp-dlg')) return;
  if (ui().panel === 'sources' && e.key !== 'Escape' && e.key !== 'Backspace' && /^(Arrow|Home$|End$)/.test(e.key)) return;
  if (isTvMode() && !typing && !e.ctrlKey && !e.altKey && !e.metaKey && (ui().panel ? tvPanelKey(e) : tvKey(e))) return;
  const action = keyToAction(e.key, { panelOpen: !!ui().panel, typing }, { ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey, shift: e.shiftKey });
  if (!action || action.type !== 'back') ui().wake();
  if (!action) return;
  if (action.type === 'wake') return;
  if (action.type === 'nav') { e.preventDefault(); e.stopImmediatePropagation(); ui().navPanel(action.dir); return; }
  e.preventDefault();
  e.stopImmediatePropagation();
  if ((!S.P.view || !S.P.engine) && action.type !== 'back') return;
  const st = S.P.view && S.P.engine ? S.P.engine.state() : null;
  const live = st as NonNullable<typeof st>;
  switch (action.type) {
    case 'toggle-play': togglePlay(); break;
    case 'play': if (!st || st.paused) togglePlay(); break;
    case 'pause': if (st && !st.paused) togglePlay(); break;
    case 'seek': seekBy(action.by); break;
    case 'volume': { eng(S.P).setMuted(false); const v = stepVolume(live.volume, action.by); eng(S.P).setVolume(v); rememberVolume(v); ui().toast(tr('Volume {v} %', { v: Math.round(v * 100) }), 900); break; }
    case 'fullscreen': toggleFullscreen(); break;
    case 'mute': eng(S.P).setMuted(!live.muted); break;
    case 'skip': onAction('skip'); break;
    case 'pip': togglePip(); break;
    case 'panel': ui().togglePanel(action.name); break;
    case 'mini': if (!minimizePlayer()) ui().toast(tr('Réduction indisponible ici')); break;
    case 'dialog': openDialogPanel(); break;
    case 'next': onAction('next'); break;
    case 'chapter': chapterKey(action.dir); break;
    case 'back': playerBack(); break;
    default: break;
  }
}

export function playerBack(opts: { system?: boolean } = {}): void {
  if (!S.P) return;
  if (whoBack()) return;
  if (opts.system && !isTvMode()) { if (ui().panel) ui().closePanel(); else leavePlayer(); return; }
  if (isTvMode()) { tvBack(); return; }
  switch (backStep({ panelOpen: !!ui().panel, shellFullscreen: !!S.shell && S.shellFullscreen, docFullscreen: !!document.fullscreenElement, shellPip: !!S.shell && S.shellPip })) {
    case 'panel': ui().closePanel(); break;
    case 'shell-pip': togglePip(); break;
    case 'shell-fullscreen': toggleFullscreen(); break;
    case 'doc-fullscreen': document.exitFullscreen().catch(() => {}); break;
    default: leavePlayer();
  }
}

function tvBack(): void {
  switch (tvBackStep({ panelOpen: !!ui().panel, uiShown: ui().root.classList.contains('is-ui') })) {
    case 'panel': ui().closePanel(); return;
    case 'hide': ui().hideControls(); return;
    default: leavePlayer();
  }
}

function tvPanelKey(e: KeyboardEvent): boolean {
  const panel = ui().panel === 'episodes' ? ui().root.querySelector<HTMLElement>('.lp-panel') : null;
  if (!panel || !tvEpisodesKey(panel, e.key)) return false;
  e.preventDefault();
  e.stopImmediatePropagation();
  ui().wake();
  return true;
}

function tvKey(e: KeyboardEvent): boolean {
  const root = ui().root;
  const action = tvPlayerKey(e.key, { uiShown: root.classList.contains('is-ui'), focus: tvFocusOf(root), pending: pendingCard(root) }, SEEK_STEP);
  if (!action) return false;
  e.preventDefault();
  e.stopImmediatePropagation();
  runTvAction(root, action, { ready: !!(S.P && S.P.view && S.P.engine), togglePlay, seekBy, wake: () => ui().wake() });
  return true;
}

function openDialogPanel() {
  if (!S.P || !S.P.view || !S.P.engine) return;
  if (S.P.engine.kind === 'native') { ui().toast(tr('Recherche dans les dialogues indisponible avec ce lecteur')); return; }
  void import('./sessionDialog').then((m) => m.toggleDialog()).catch(() => ui().toast(tr('Recherche dans les dialogues indisponible')));
}

function openPlayerFeedback(fromError: boolean): void {
  if (!S.P) return;
  const opener = document.activeElement;
  if (S.P.engine && !fromError) S.P.engine.pause();
  void import('../ui/feedback').then((m) => m.openFeedback({ player: true, error: fromError ? recentError() : undefined, opener }));
}

export function playerFeedbackContext() {
  const p = S.P;
  if (!p) return null;
  const out: Record<string, string | number> = { Titre: p.meta.title || '', Clé: p.req.key || '' };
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
