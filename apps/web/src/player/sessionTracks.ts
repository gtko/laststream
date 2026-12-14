/* Pistes audio et sous-titres : choix automatique, sous-titres externes, second sous-titre, calage et synchro automatique. */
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
import { normalizeLang } from './tracks';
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

/** Interface et session du lecteur : posées à l'ouverture, avant tout événement de piste. */
const ui = (): PlayerUI => S.ui as PlayerUI;
const cur = (): PlayerSession => S.P as PlayerSession;
/** Moteur de la session en cours (posé avant le premier événement de piste). */
const eng = (p: PlayerSession): PlayerEngine => p.engine as PlayerEngine;
/** Moteur vu par le second sous-titre : seul mpv sait l'afficher et transmet ses textes (`p`, `ipc`). */
type DualEngine = PlayerEngine & Partial<Pick<MpvEngine, 'setSecondarySubtitleTrack'>> & Pick<MpvEngine, 'ipc'> & { p?: Record<string, unknown>; mpvDual?: boolean; textOk?: boolean };
const dual = (p: PlayerSession): DualEngine => p.engine as DualEngine;


// ---------- Événements moteur ----------

export function onReady() {
  if (!S.P) return;
  // Fichier téléchargé que le navigateur ouvre sans décoder l'image (HEVC, AV1 sans matériel) : message explicite au lieu d'un écran noir.
  if (isOfflineView(S.P.view) && eng(S.P).kind === 'html' && ui().video.videoWidth === 0) { localFailure('video'); return; }
  if (eng(S.P).kind === 'native') { ensureExternalSubs(true); scheduleNativeApply(); return; } // pistes appliquées une fois la liste connue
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

/** Mode des sous-titres en vigueur : l'interrupteur des réglages (source de vérité) puis « Auto / Toujours » du panneau. */
export function effectiveSubMode(): 'off' | 'always' | 'auto' {
  if (!activeLangPrefs().subsOn) return 'off';
  return S.P && S.P.subs.style.mode === 'always' ? 'always' : 'auto';
}

/** Contexte du choix de pistes : langue d'origine du titre, mémoire de ce titre, capacités du moteur. */
export function trackContext(): TrackContext {
  const p = cur();
  const lp = activeLangPrefs();
  // « Toujours dans ma langue » : les langues retenues pour la série ne s'appliquent pas.
  const mem: { audio?: string; sub?: string } = lp.useMemory === false ? {} : getMemory(p.req.key as string);
  return {
    originalLang: originalLangOf(p),
    unknownAudioLang: p.view && p.view.hasFrench && (lp.audio === 'fr' || lp.native === 'fr') ? 'fr' : '',
    alwaysSubs: effectiveSubMode() === 'always',
    rememberedAudio: mem.audio || '',
    rememberedSub: mem.sub || '',
    // Second sous-titre : piste texte dont on a l'adresse (calque de la page) ou piste embarquée affichée par mpv ; jamais en natif Android.
    canSecondary: (t: SubtitleTrack) => eng(p).kind !== 'native' && (!!t.url || (eng(p).kind === 'mpv' && t.origin === 'embedded')),
  };
}

/** Ce que le moteur courant sait faire pour appliquer un choix de pistes. */
function trackSink(): TrackSink {
  const p = cur();
  if (eng(p).kind === 'native') {
    return { setAudio: (id) => eng(p).setAudioTrack(id), setSub: (id) => eng(p).setSubtitleTrack(id === null ? null : id), setSecondary: () => {} };
  }
  return { setAudio: (id) => eng(p).setAudioTrack(id), setSub: (id) => { void selectSubtitle(id, true); }, setSecondary: (id) => { void selectSecondary(id); } };
}

/** Message discret quand des sous-titres viennent d'être activés automatiquement (une fois par lecture). */
function announceAuto(pick: TrackPick | null): void {
  const p = S.P;
  if (!p || !pick || p.autoToast) return;
  const lp = activeLangPrefs();
  const main = normalizeLang(lp.native || lp.audio);
  // Sous-titres forcés d'un audio dans la langue principale : rien à annoncer.
  if (pick.audioLang && pick.audioLang === main && !lp.learn && !lp.subsAlways && effectiveSubMode() !== 'always') return;
  const msg = autoSubsToast(pick);
  if (!msg) return;
  p.autoToast = true;
  toastBusy(p, msg, 4500);
}

/** Message qui occupe l'unique emplacement de toast : l'annonce du mode apprentissage attend qu'il soit passé. */
export function toastBusy(p: PlayerSession, msg: string, ms: number, action?: { label: string; run: () => void }): void {
  p.toastBusyUntil = Date.now() + ms;
  ui().toast(msg, ms, action);
}

/** Passage en transcodage (HLS, toutes les pistes audio), depuis le panneau Audio ou le message du mode apprentissage. */
export function forceTranscoding() {
  const p = S.P;
  if (!p || isOfflineView(p.view)) return; // fichier téléchargé : pas de transcodage
  p.forceHls = true;
  ui().closePanel(true);
  ui().toast(tr('Passage en transcodage…'));
  p.tried = new Set();
  const st = eng(p).state();
  playView(p.view, st.time > 5 ? st.time : 0);
}

/** Action « Transcodage » d'un message sur la langue audio non modifiable ; aucune si on est déjà en transcodage. */
export const transcodeAction = () => (S.P && !S.P.forceHls ? { label: tr('Transcodage'), run: forceTranscoding } : undefined);

/**
 * Mode apprentissage : un seul message groupé par lecture (langue audio ou sous-titres absents, second sous-titre indisponible,
 * audio non modifiable), même sans sous-titres activés. Attend la fin de la recherche des sous-titres externes (sinon « pas de
 * sous-titres » serait faux) et le passage des toasts de démarrage.
 */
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

/** Filet : si la recherche externe ne conclut jamais, on annonce quand même après 10 s. */
function armLearnTimer(p: PlayerSession): void {
  clearTimeout(p.learnTimer);
  p.learnTimer = setTimeout(() => { if (S.P === p) { p.extSettled = true; announceLearn(); } }, 10000);
}

/** Piste audio et sous-titres initiaux d'après les langues du profil, une seule fois par source (quand le moteur a annoncé ses pistes). */
function applyDefaultTracks(force: boolean): void {
  const p = S.P;
  if (!p || !p.engine || p.defaultsDone) return;
  const audio = eng(p).audioTracks();
  const subs = allSubtitleTracks();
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

/** Sous-titres externes arrivés après le démarrage : complètent ce qui manquait, sans rien changer à un choix déjà fait. */
function lateTracks() {
  const p = S.P;
  // Lecteur externe : pas de moteur dans la page, les sous-titres arrivés ensuite n'ont rien à compléter.
  if (!p || !p.engine || !p.defaultsDone) return;
  const pick = p.applier.late(eng(p).audioTracks(), eng(p).kind === 'native' ? eng(p).subtitleTracks() : allSubtitleTracks(), activeLangPrefs(), trackContext(), trackSink());
  if (pick) { p.autoAppliedAt = Date.now(); if (pick.audioLang) p.audioLang = pick.audioLang; announceAuto(pick); }
  announceLearn();
}

/** Lecteur natif Android : la liste des pistes n'est complète qu'un instant après le début ; on applique une fois, sans double sous-titre. */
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

/** Sous-titres externes (lastAddon, OpenSubtitles) ; `force` relance la recherche à la demande. */
export async function ensureExternalSubs(auto?: boolean, force?: boolean): Promise<void> {
  const p = S.P;
  if (!p) return;
  const view = p.view as SourceView; // sous-titres cherchés pour la source en cours, toujours posée
  const loadSeq = beginSubsLoad(p.subs, view.index, force);
  if (loadSeq === null) return;
  ui().refreshPanel();
  const token = p.token;
  try {
    let params = null;
    // Film libre de la démo (LAST-1751) : sous-titres officiels servis avec le film, aucune recherche.
    if (p.demoSubs) {
      p.subs.external = normalizeExternal({ subtitles: p.demoSubs }, 'Démo');
      p.subs.loadedFor = view.index;
      if (eng(p).kind === 'native') { (eng(p) as NativeEngine).addSubtitles(toNativeSubtitles(p.subs.external, wantedSubLang(activeLangPrefs()))); return; }
      if (auto && p.defaultsDone) lateTracks();
      return;
    }
    // Fichier téléchargé : sous-titres de l'addon seulement s'il y a du réseau (jamais le serveur de streaming).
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
        // Natif : les sous-titres ajoutés n'apparaissent dans la liste du lecteur qu'un instant plus tard ; on ne conclut qu'alors.
        if (eng(p).kind === 'native') {
          clearTimeout(p.learnNativeTimer);
          p.learnNativeTimer = setTimeout(() => { if (S.P === p && p.view === view) { p.extSettled = true; announceLearn(); } }, 1500);
        } else { p.extSettled = true; announceLearn(); }
      }
    }
  }
}

/** Répliques d'une piste qui a une adresse (externe, ou extraite par le serveur), via le serveur quand il répond. */
export async function fetchTrackCues(track: SubtitleTrack): Promise<Cue[]> {
  const p = S.P;
  const up = !!p && !isOfflineView(p.view) && (await serverAlive());
  const url = track.url as string; // piste qui a une adresse (voir l'appelant)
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
  const view = p.view as SourceView; // un sous-titre se choisit pendant la lecture d'une source
  s.syncKey = fileKey(view.filename || p.meta.title, view.sizeBytes) + '#' + (track.url || track.id);
  if (track.origin === 'embedded' && !track.url) {
    eng(p).setSubtitleTrack(track.id);
    s.native = true; // mpv les affiche lui-même ; hls.js : cues relues dans le calque (recalées par hls.js sur le fichier)
  } else {
    eng(p).setSubtitleTrack(null);
    // Les sous-titres extraits par le serveur gardent l'heure du fichier d'origine, dont le premier paquet n'est pas toujours à 0.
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

/**
 * La coque transmet le texte des sous-titres de mpv (`sub-text` observé). Sa capacité `subtitleText` le dit d'emblée ; sinon
 * le premier texte reçu le prouve (mpv ne l'envoie pas tant qu'aucune piste n'est lue). Une coque ancienne n'en envoie jamais.
 */
const mpvTextOk = (e: DualEngine): boolean => e.kind === 'mpv' && !!e.p && !!(e.textOk ||= (e.ipc && e.ipc.info && e.ipc.info.subtitleText === 'true') || typeof e.p['sub-text'] === 'string' || typeof e.p['secondary-sub-text'] === 'string');

/**
 * Mode apprentissage sur mpv : la page dessine les deux sous-titres en un bloc sous l'image (mpv mettrait le second en haut,
 * dans une autre police) ; mpv ne les affiche plus lui-même. Sans texte (coque ancienne), mpv garde l'affichage.
 */
function mpvDual(e: DualEngine, on: boolean): void {
  if (!mpvTextOk(e)) return;
  e.mpvDual = on;
  e.ipc.send('mpv-set-prop', ['sub-visibility', !on]);
  e.ipc.send('mpv-set-prop', ['secondary-sub-visibility', !on]);
}

/**
 * Texte des deux sous-titres lus par mpv quand la page les dessine, null sinon. Le texte de mpv arrive souvent après le choix du
 * second sous-titre : la page prend alors le relais (traduction en petit sous la langue apprise, plus en haut de l'image).
 */
export function mpvSubTexts(p: PlayerSession): [string, string] | null {
  const e = dual(p);
  const s = p.subs;
  if (!e.mpvDual && s.secondaryId && (s.native || s.native2) && mpvTextOk(e)) {
    // Échange fait faute de texte (mpv affichait les deux) : on remet la langue apprise en premier.
    if (s.swapped) { e.setSubtitleTrack(s.selectedId); e.setSecondarySubtitleTrack?.(s.secondaryId); s.swapped = false; }
    mpvDual(e, true);
  }
  return e.mpvDual && mpvTextOk(e) && e.p ? [String(e.p['sub-text'] || ''), String(e.p['secondary-sub-text'] || '')] : null;
}

/** Retire le second sous-titre (et rend à mpv ses deux sous-titres dans l'ordre normal). */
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

/**
 * Second sous-titre (mode apprentissage) : la langue apprise reste le sous-titre principal (en haut) et la langue principale
 * passe dessous. mpv affiche lui-même les pistes embarquées (le second en haut : on échange alors les deux emplacements) ;
 * sinon la page affiche les cues des pistes dont on a l'adresse.
 */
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
    // Page qui dessine les deux (coque récente) : pas d'échange, la langue apprise reste le premier sous-titre (en haut du bloc).
    if (first && first.origin === 'embedded' && !first.url && s.native && !mpvTextOk(dual(p))) {
      // Les deux pistes sont affichées par mpv : le second sous-titre y est en haut, donc la langue apprise.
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
    const url = track.url as string; // piste embarquée sans adresse : traitée plus haut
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

/** Calage d'une piste chargée : celui mémorisé pour ce fichier, sinon une correction de vitesse suggérée. */
function initialSync(track: SubtitleTrack): void {
  const p = cur();
  const s = p.subs;
  const [file, sub] = s.syncKey.split('#');
  const saved = getSubSync(file, sub);
  // Calage gardé tel quel s'il vient de la main ou de la synchro actuelle ; un ancien calage automatique est appliqué puis refait.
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

/** Mémorise le calage du sous-titre ; `by` : 'auto2' pour la synchro par le son, sinon réglage à la main. */
export function saveSync(by: 'hand' | 'auto2' = 'hand'): void {
  const s = cur().subs;
  if (!s.syncKey) return;
  const [file, sub] = s.syncKey.split('#');
  setSubSync(file, sub, { offset: s.offset, rate: s.rate, by });
}

// ---------- Synchronisation automatique (parole ↔ sous-titres) ----------

export function stopAutoSync() {
  const sy = S.P && S.P.subs.sync;
  if (sy && sy.probe) sy.probe.stop();
  if (S.P) S.P.subs.sync = { state: 'idle', message: '' };
}

export function startAutoSync(): void {
  const p = cur();
  // D'abord par le son décodé en avance (web, mpv, libVLC, sans lancer la lecture), sinon par l'écoute de la lecture.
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

/** Synchro par l'écoute de la lecture (WebAudio) : repli quand le fichier ne se lit pas par plages. */
function listenAutoSync(): void {
  const p = cur();
  // mpv : la vidéo n'est pas dans la page, rien à écouter ; seul le son lu par plages sert (audioSyncNow).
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
