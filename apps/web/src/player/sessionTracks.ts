import { addonUrl, isConfigured } from '../data/config';
import { wantedSubLang } from '../data/langPrefs';
import { episodeStreamId } from '../data/sources';
import { createLevelProbe, levelProbeSupported } from './audiolevel';
import { fetchExternalSubtitles, normalizeExternal } from './extsubs';
import { beginSubsLoad, endSubsLoad, isCurrentSubsLoad } from './subsLoad';
import { autoSubsToast } from './langPolicy';
import { learnAnnouncement, secondaryFailureMsg } from './langAnnounce';
import { isOfflineView } from './offlinePlay';
import { fileKey, getMemory, getSubSync, setSubSync } from './memory';
import { toNativeSubtitles } from './native';
import { embeddedSubtitleUrl, fetchOpenSubParams, serverAlive, serverBase, subtitlesVttUrl } from './server';
import { parseSubtitles, type Cue } from './subs';
import { RATE_CHOICES, findSync, suggestRate, syncTrusted } from './subsync';
import { IMAGE_SUBS, normalizeLang } from './tracks';
import { partyBridge } from '../party/bridge';
import { localFailure } from './sessionFailover';
import { playView } from './sessionPlay';
import { nudgeTick } from './sessionTick';
import { S, activeLangPrefs, originalLangOf } from './sessionState';
import { t as tr } from '../i18n';
import type { MpvEngine, NativeEngine } from './engines';
import type { SubtitleTrack } from './tracks';
import type { TrackContext, TrackPick } from './langPolicy';
import type { TrackSink } from './trackApply';
import type { SourceView } from '../sources/info';
import type { PlayerEngine, PlayerSession, PlayerUI } from './sessionTypes';

const ui = (): PlayerUI => S.ui as PlayerUI;
const cur = (): PlayerSession => S.P as PlayerSession;
const eng = (p: PlayerSession): PlayerEngine => p.engine as PlayerEngine;
type DualEngine = PlayerEngine & Partial<Pick<MpvEngine, 'setSecondarySubtitleTrack'>> & Pick<MpvEngine, 'ipc'> & { p?: Record<string, unknown>; mpvDual?: boolean; directOut?: boolean; textOk?: boolean };
const dual = (p: PlayerSession): DualEngine => p.engine as DualEngine;


export function onReady() {
  if (!S.P) return;
  if (isOfflineView(S.P.view) && eng(S.P).kind === 'html' && ui().video.videoWidth === 0) { localFailure('video'); return; }
  if (eng(S.P).kind === 'native') { ensureExternalSubs(true); scheduleNativeApply(); return; }
  if (!S.P.defaultsDone) setTimeout(() => S.P && applyDefaultTracks(true), 700);
}

export function onTracks() {
  if (!S.P) return;
  if (eng(S.P).kind === 'native') { if (S.P.applier.done) lateTracks(); else scheduleNativeApply(); ui().refreshPanel(); return; }
  if (!S.P.defaultsDone) applyDefaultTracks(false);
  else lateTracks();
  ui().refreshPanel();
}

export function allSubtitleTracks(): SubtitleTrack[] {
  const p = cur();
  const s = p.subs;
  const fromEngine: SubtitleTrack[] = eng(p).subtitleTracks();
  const embedded = fromEngine.length ? fromEngine : p.probeTracks.subtitles.filter((t) => /^(ass|ssa)$/.test(t.codec)).map((t) => ({
    ...t, url: embeddedSubtitleUrl(p.mediaBase || serverBase(), p.hlsId as string, t.engineId as number, p.hlsQuery || ''),
  }));
  return [...embedded.map((t) => ({ ...t, selected: t.id === s.selectedId })), ...s.external.map((t) => ({ ...t, selected: t.id === s.selectedId }))];
}

export function textSubsFirst(tracks: readonly SubtitleTrack[]): SubtitleTrack[] {
  const image = (t: SubtitleTrack): boolean => IMAGE_SUBS.has(t.codec);
  return [...tracks.filter((t) => !image(t)), ...tracks.filter(image)];
}

function subtitlesToPick(): SubtitleTrack[] {
  const tracks = allSubtitleTracks();
  return dual(cur()).directOut ? textSubsFirst(tracks) : tracks;
}

export function effectiveSubMode(): 'off' | 'always' | 'auto' {
  if (!activeLangPrefs().subsOn) return 'off';
  return S.P && S.P.subs.style.mode === 'always' ? 'always' : 'auto';
}

export function trackContext(): TrackContext {
  const p = cur();
  const lp = activeLangPrefs();
  const mem: { audio?: string; sub?: string } = lp.useMemory === false ? {} : getMemory(p.req.key as string);
  return {
    originalLang: originalLangOf(p),
    unknownAudioLang: p.view && p.view.hasFrench && (lp.audio === 'fr' || lp.native === 'fr') ? 'fr' : '',
    alwaysSubs: effectiveSubMode() === 'always',
    rememberedAudio: mem.audio || '',
    rememberedSub: mem.sub || '',
    canSecondary: (t: SubtitleTrack) => eng(p).kind !== 'native' && (!!t.url || (eng(p).kind === 'mpv' && t.origin === 'embedded')),
  };
}

function trackSink(): TrackSink {
  const p = cur();
  if (eng(p).kind === 'native') {
    return { setAudio: (id) => eng(p).setAudioTrack(id), setSub: (id) => eng(p).setSubtitleTrack(id === null ? null : id), setSecondary: () => {} };
  }
  return { setAudio: (id) => eng(p).setAudioTrack(id), setSub: (id) => { void selectSubtitle(id, true); }, setSecondary: (id) => { void selectSecondary(id); } };
}

function announceAuto(pick: TrackPick | null): void {
  const p = S.P;
  if (!p || !pick || p.autoToast) return;
  const lp = activeLangPrefs();
  const main = normalizeLang(lp.native || lp.audio);
  if (pick.audioLang && pick.audioLang === main && !lp.learn && !lp.subsAlways && effectiveSubMode() !== 'always') return;
  const msg = autoSubsToast(pick);
  if (!msg) return;
  p.autoToast = true;
  toastBusy(p, msg, 4500);
}

export function toastBusy(p: PlayerSession, msg: string, ms: number, action?: { label: string; run: () => void }): void {
  p.toastBusyUntil = Date.now() + ms;
  ui().toast(msg, ms, action);
}

export function forceTranscoding() {
  const p = S.P;
  if (!p || isOfflineView(p.view)) return;
  p.forceHls = true;
  ui().closePanel(true);
  ui().toast(tr('Passage en transcodage…'));
  p.tried = new Set();
  const st = eng(p).state();
  playView(p.view, st.time > 5 ? st.time : 0);
}

export const transcodeAction = () => (S.P && !S.P.forceHls ? { label: tr('Transcodage'), run: forceTranscoding } : undefined);

function announceLearn() {
  const p = S.P;
  if (!p || !p.engine || p.learnToast || !p.applier.pick) return;
  const lp = activeLangPrefs();
  const audioUnknown = lp.learn && eng(p).kind === 'html' && !eng(p).audioTracks().length;
  const view = p.view;
  const a = learnAnnouncement(p.applier.pick, lp, { engineKind: eng(p).kind, audioUnknown, subsOff: !lp.subsOn, extSettled: !!p.extSettled, probeAudio: p.probeTracks.audio, directNotified: !!p.directNotified });
  if (a.wait) return;
  p.learnToast = true;
  if (!a.msg) return;
  const show = () => { if (S.P === p && p.view === view) ui().toast(a.msg, 6000, a.offerTranscode ? transcodeAction() : undefined); };
  const wait = (p.toastBusyUntil || 0) - Date.now();
  if (wait > 0) { clearTimeout(p.learnShowTimer); p.learnShowTimer = setTimeout(show, wait + 100); } else show();
}

function armLearnTimer(p: PlayerSession): void {
  clearTimeout(p.learnTimer);
  p.learnTimer = setTimeout(() => { if (S.P === p) { p.extSettled = true; announceLearn(); } }, 10000);
}

function applyDefaultTracks(force: boolean): void {
  const p = S.P;
  if (!p || !p.engine || p.defaultsDone) return;
  const audio = eng(p).audioTracks();
  const subs = subtitlesToPick();
  if (!audio.length && !subs.length && !force) return;
  p.defaultsDone = true;
  const pick = p.applier.apply(audio, subs, activeLangPrefs(), trackContext(), trackSink(), true);
  let audioLang = pick ? pick.audioLang : '';
  if (!audio.length) audioLang = (p.view as SourceView).hasFrench ? 'fr' : '';
  p.audioLang = audioLang;
  p.autoAppliedAt = Date.now();
  announceAuto(pick);
  armLearnTimer(p);
  ensureExternalSubs(true);
  announceLearn();
}

function lateTracks() {
  const p = S.P;
  if (!p || !p.engine || !p.defaultsDone) return;
  const pick = p.applier.late(eng(p).audioTracks(), eng(p).kind === 'native' ? eng(p).subtitleTracks() : subtitlesToPick(), activeLangPrefs(), trackContext(), trackSink());
  if (pick) { p.autoAppliedAt = Date.now(); if (pick.audioLang) p.audioLang = pick.audioLang; announceAuto(pick); }
  announceLearn();
}

function scheduleNativeApply() {
  const p = S.P;
  if (!p || p.applier.done) return;
  clearTimeout(p.nativeApplyTimer);
  p.nativeApplyTimer = setTimeout(() => {
    if (!S.P || S.P !== p || !p.engine || p.applier.done) return;
    const audio = eng(p).audioTracks();
    const subs = eng(p).subtitleTracks();
    if (!audio.length && !subs.length) return;
    p.defaultsDone = true;
    const pick = p.applier.apply(audio, subs, activeLangPrefs(), trackContext(), trackSink(), true);
    p.audioLang = pick ? pick.audioLang : '';
    p.autoAppliedAt = Date.now();
    announceAuto(pick);
    armLearnTimer(p);
    announceLearn();
  }, 700);
}

export async function ensureExternalSubs(auto?: boolean, force?: boolean): Promise<void> {
  const p = S.P;
  if (!p) return;
  const view = p.view as SourceView;
  const loadSeq = beginSubsLoad(p.subs, view.index, force);
  if (loadSeq === null) return;
  ui().refreshPanel();
  const token = p.token;
  try {
    let params = null;
    if (p.demoSubs) {
      p.subs.external = normalizeExternal({ subtitles: p.demoSubs }, 'Démo');
      p.subs.loadedFor = view.index;
      if (eng(p).kind === 'native') { (eng(p) as NativeEngine).addSubtitles(toNativeSubtitles(p.subs.external, wantedSubLang(activeLangPrefs()))); return; }
      if (auto && p.defaultsDone) lateTracks();
      return;
    }
    if (isOfflineView(view) && navigator.onLine === false) return;
    if (p.mediaUrl && !isOfflineView(view) && (await serverAlive())) params = await fetchOpenSubParams(p.mediaUrl);
    const id = p.imdb ? (p.req.type === 'tv' ? episodeStreamId(p.imdb, p.req.season, p.req.episode, p.req.streamId) : p.imdb) : '';
    if (!id) return;
    const type = p.req.type === 'tv' ? 'series' : 'movie';
    const addon = isConfigured() ? addonUrl('subtitles/' + type + '/' + id + '.json') : null;
    const list = await fetchExternalSubtitles({ type, id, hash: params && params.hash, size: (params && params.size) || view.sizeBytes || null, filename: view.filename }, addon, wantedSubLang(activeLangPrefs()));
    if (!S.P || S.P.token !== token || S.P.view !== view || !isCurrentSubsLoad(p.subs, loadSeq)) return;
    p.subs.external = list;
    p.subs.loadedFor = view.index;
    if (eng(p).kind === 'native') { (eng(p) as NativeEngine).addSubtitles(toNativeSubtitles(list, wantedSubLang(activeLangPrefs()))); return; }
    if (auto && p.defaultsDone) lateTracks();
  } finally {
    if (S.P && S.P.token === token && endSubsLoad(p.subs, loadSeq)) {
      ui().refreshPanel();
      if (S.P.view === view && !p.extSettled) {
        if (eng(p).kind === 'native') {
          clearTimeout(p.learnNativeTimer);
          p.learnNativeTimer = setTimeout(() => { if (S.P === p && p.view === view) { p.extSettled = true; announceLearn(); } }, 1500);
        } else { p.extSettled = true; announceLearn(); }
      }
    }
  }
}

export async function fetchTrackCues(track: SubtitleTrack): Promise<Cue[]> {
  const p = S.P;
  const up = !!p && !isOfflineView(p.view) && (await serverAlive());
  const url = track.url as string;
  const via = up && track.origin === 'external' ? subtitlesVttUrl(serverBase(), url) : url;
  let text = '';
  try { text = await (await fetch(via)).text(); } catch (_) { text = await (await fetch(url)).text(); }
  return parseSubtitles(text, url);
}

export async function selectSubtitle(id: string | null, quiet?: boolean): Promise<void> {
  const p = S.P;
  if (!p) return;
  const s = p.subs;
  if (s.swapped) clearSecondary();
  s.selectedId = id || null;
  s.cues = [];
  s.nativeCues = [];
  s.native = false;
  s.offset = 0;
  s.rate = 1;
  s.rateId = 'none';
  s.shift = 0;
  s.rateHint = '';
  stopAutoSync();
  partyBridge.refreshSubtitles();
  if (!id) {
    eng(p).setSubtitleTrack(null);
    if (!quiet) ui().toast(tr('Sous-titres désactivés'));
    ui().refreshPanel();
    return;
  }
  const track = allSubtitleTracks().find((t) => t.id === id);
  if (!track) return;
  const view = p.view as SourceView;
  s.syncKey = fileKey(view.filename || p.meta.title, view.sizeBytes) + '#' + (track.url || track.id);
  if (track.origin === 'embedded' && !track.url) {
    eng(p).setSubtitleTrack(track.id);
    s.native = true;
  } else {
    eng(p).setSubtitleTrack(null);
    if (track.origin === 'embedded') s.shift = -p.probeTracks.startTime;
    try {
      const cues = await fetchTrackCues(track);
      if (S.P === p && s.selectedId === id) {
        s.cues = cues;
        if (!s.cues.length) ui().toast(tr('Ce sous-titre est vide ou illisible'));
        else initialSync(track);
      }
    } catch (_) {
      if (S.P === p) ui().toast(tr('Impossible de charger ce sous-titre'));
    }
  }
  if (!quiet) ui().toast(tr('Sous-titres : {label}', { label: track.label }));
  partyBridge.refreshSubtitles();
  ui().refreshPanel();
  nudgeTick();
}

const mpvTextOk = (e: DualEngine): boolean => e.kind === 'mpv' && !!e.p && !!(e.textOk ||= (e.ipc && e.ipc.info && e.ipc.info.subtitleText === 'true') || typeof e.p['sub-text'] === 'string' || typeof e.p['secondary-sub-text'] === 'string');

function mpvDual(e: DualEngine, on: boolean): void {
  if (!mpvTextOk(e)) return;
  e.mpvDual = on;
  e.ipc.send('mpv-set-prop', ['sub-visibility', !on]);
  e.ipc.send('mpv-set-prop', ['secondary-sub-visibility', !on]);
}

export function mpvSubTexts(p: PlayerSession): [string, string] | null {
  const e = dual(p);
  const s = p.subs;
  if (!e.mpvDual && s.secondaryId && (s.native || s.native2) && mpvTextOk(e)) {
    if (s.swapped) { e.setSubtitleTrack(s.selectedId); e.setSecondarySubtitleTrack?.(s.secondaryId); s.swapped = false; }
    mpvDual(e, true);
  }
  const pageDraws = e.mpvDual || (e.directOut && s.native);
  return pageDraws && mpvTextOk(e) && e.p ? [String(e.p['sub-text'] || ''), String(e.p['secondary-sub-text'] || '')] : null;
}

export function clearSecondary(): void {
  const p = S.P;
  if (!p) return;
  const s = p.subs;
  const e = dual(p);
  if (e.mpvDual) mpvDual(e, false);
  if (s.secondaryId && e.supportsSecondary && e.supportsSecondary()) e.setSecondarySubtitleTrack?.(null);
  Object.assign(s, { secondaryId: null, cues2: [], native2: false, shift2: 0, swapped: false });
  nudgeTick();
}

export async function selectSecondary(id: string | null): Promise<void> {
  const p = S.P;
  if (!p) return;
  const s = p.subs;
  if (!id) { clearSecondary(); ui().refreshPanel(); return; }
  const tracks = allSubtitleTracks();
  const track = tracks.find((t) => t.id === id);
  if (!track) return;
  const first = tracks.find((t) => t.id === s.selectedId);
  const fail = (kind: Parameters<typeof secondaryFailureMsg>[0]) => { if (S.P === p && s.secondaryId === id) { s.secondaryId = null; ui().toast(secondaryFailureMsg(kind), 5000); } };
  s.secondaryId = id;
  s.cues2 = [];
  s.native2 = false;
  s.shift2 = 0;
  s.swapped = false;
  if (track.origin === 'embedded' && !track.url) {
    if (!(dual(p).supportsSecondary && dual(p).supportsSecondary())) { fail('unsupported'); return; }
    s.native2 = true;
    if (first && first.origin === 'embedded' && !first.url && s.native && !mpvTextOk(dual(p))) {
      eng(p).setSubtitleTrack(track.id);
      (p.engine as MpvEngine).setSecondarySubtitleTrack(first.id);
      s.swapped = true;
    } else {
      (p.engine as MpvEngine).setSecondarySubtitleTrack(track.id);
    }
    mpvDual(dual(p), true);
    ui().refreshPanel();
    return;
  }
  if (track.origin === 'embedded') s.shift2 = -p.probeTracks.startTime;
  try {
    const up = !isOfflineView(p.view) && (await serverAlive());
    const url = track.url as string;
    const via = up && track.origin === 'external' ? subtitlesVttUrl(serverBase(), url) : url;
    let text = '';
    try { text = await (await fetch(via)).text(); } catch (_) { text = await (await fetch(url)).text(); }
    if (S.P === p && s.secondaryId === id) {
      s.cues2 = parseSubtitles(text, track.url);
      if (!s.cues2.length) fail('empty');
    }
  } catch (_) {
    fail('load');
  }
  ui().refreshPanel();
  nudgeTick();
}

function initialSync(track: SubtitleTrack): void {
  const p = cur();
  const s = p.subs;
  const [file, sub] = s.syncKey.split('#');
  const saved = getSubSync(file, sub);
  s.syncSaved = !!saved && (saved.by === 'hand' || saved.by === 'auto2');
  if (saved) {
    s.offset = saved.offset;
    s.rate = saved.rate;
    s.rateId = (RATE_CHOICES.find((r) => Math.abs(r.ratio - saved.rate) < 1e-4) || RATE_CHOICES[0]).id;
    s.rateHint = tr('Calage mémorisé pour ce fichier.');
    return;
  }
  const last = s.cues.length ? Math.max(...s.cues.map((c) => c.end)) : 0;
  const dur = eng(p).state().duration || p.probeTracks.durationSec || 0;
  const guess = suggestRate(last, dur);
  if (guess.id !== 'none') {
    s.rate = guess.ratio;
    s.rateId = guess.id;
    s.rateHint = tr('Vitesse corrigée automatiquement ({label}) : ces sous-titres semblent calés pour une autre cadence.', { label: guess.label });
    ui().toast(tr('Sous-titres : vitesse corrigée ({label})', { label: guess.label }), 4500);
  }
  void track;
}

export function saveSync(by: 'hand' | 'auto2' = 'hand'): void {
  const s = cur().subs;
  if (!s.syncKey) return;
  const [file, sub] = s.syncKey.split('#');
  setSubSync(file, sub, { offset: s.offset, rate: s.rate, by });
}

export function stopAutoSync() {
  const sy = S.P && S.P.subs.sync;
  if (sy && sy.probe) sy.probe.stop();
  if (S.P) S.P.subs.sync = { state: 'idle', message: '' };
}

export function startAutoSync(): void {
  const p = cur();
  p.subs.sync = { state: 'idle', message: tr('Analyse des voix…') };
  ui().refreshPanel();
  import('./sessionKaraoke').then(({ audioSyncNow }) => audioSyncNow(p)).then((r) => {
    if (S.P !== p) return;
    if (r === 'applied') return;
    if (r === 'same') { p.subs.sync = { state: 'idle', message: tr('Les sous-titres sont déjà calés sur les voix.') }; ui().refreshPanel(); return; }
    if (r === 'unsure') { p.subs.sync = { state: 'idle', message: tr('Résultat peu fiable : réessaie sur une scène avec beaucoup de dialogues.') }; ui().refreshPanel(); return; }
    listenAutoSync();
  }, () => { if (S.P === p) listenAutoSync(); });
}

function listenAutoSync(): void {
  const p = cur();
  if (eng(p).kind !== 'html') { p.subs.sync = { state: 'idle', message: tr('Son de cette source illisible : synchronisation automatique impossible.') }; ui().refreshPanel(); return; }
  const sup = levelProbeSupported(ui().video);
  if (!sup.ok) { p.subs.sync = { state: 'idle', message: sup.reason }; ui().refreshPanel(); return; }
  const probe = createLevelProbe(ui().video);
  if (!probe.ok) { p.subs.sync = { state: 'idle', message: probe.reason }; ui().refreshPanel(); return; }
  probe.start();
  p.subs.sync = { state: 'collecting', probe, message: '' };
  eng(p).play();
  ui().toast(tr('Analyse lancée : laisse la lecture avancer'), 3500);
  ui().refreshPanel();
}

export function finishAutoSync(): void {
  const p = cur();
  const sy = p.subs.sync;
  if (!sy.probe) return;
  const samples = sy.probe.samples;
  sy.probe.stop();
  const cues = p.subs.native ? p.subs.nativeCues : p.subs.cues;
  const res = findSync(samples, cues, { rates: [1, RATE_CHOICES[1].ratio, RATE_CHOICES[2].ratio] });
  if (syncTrusted(res)) {
    p.subs.offset = Math.round((res.offset - p.subs.shift) * 10) / 10;
    p.subs.rate = res.rate;
    p.subs.rateId = (RATE_CHOICES.find((r) => Math.abs(r.ratio - res.rate) < 1e-4) || RATE_CHOICES[0]).id;
    saveSync('auto2');
    const sign = p.subs.offset > 0 ? '+' : '';
    p.subs.sync = { state: 'idle', message: tr('Calé automatiquement : {sign}{v} s{v2}.', { sign, v: p.subs.offset.toFixed(1).replace('.', ','), v2: (res.rate !== 1 ? ' ' + tr('et vitesse corrigée') : '') }) };
    ui().toast(tr('Sous-titres calés ({sign}{v} s)', { sign, v: p.subs.offset.toFixed(1).replace('.', ',') }), 4000);
  } else {
    p.subs.sync = { state: 'idle', message: tr('Résultat peu fiable : réessaie sur une scène avec beaucoup de dialogues.') };
  }
  ui().refreshPanel();
}
