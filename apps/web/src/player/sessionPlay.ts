import { getBase } from '../data/config';
import { ensureWhoCast, whoAvailable } from './sessionWho';
import { streamingServerFor } from '../data/lan';
import { requestKey } from '../sources/load';
import { clientCopiesOf, isClientStream } from '../sources/info';
import { chooseEngine, directVideoOk, probeConversion } from './engine';
import { MpvEngine, NativeEngine } from './engines';
import { resetSubsLoad } from './subsLoad';
import { SlowLinkWatch, StallWatch } from './failover';
import { ENGINE_LOAD_MS, raceCandidates, withDeadline } from './race';
import { isOfflineView } from './offlinePlay';
import { rememberLaunch } from './launchCache';
import { isFallbackLaunch } from './langUpgrade';
import { markBad, sourceKey } from './memory';
import { NativePlayer, isNativePlayer } from './native';
import { connectShell, setShellFullscreen, shellHasLibvlc } from './shell';
import { connectAndroidMpv, mpvLangPref } from './androidMpv';
import { wantedSubLang } from '../data/langPrefs';
import { getDesktopEngine } from '../data/prefs';
import { fetchProbe, hlsMasterUrl, hlsQuery, newSessionId, proxyUrl, SERVER_STORAGE_KEY as SERVER_KEY, serverAlive, serverBase, setShellServerAddress } from './server';
import { parseProbe } from './tracks';
import { nextPhase } from './phase';
import { debrid, PROVIDER_LABEL } from '../sources/debridClient';
import { partyBridge } from '../party/bridge';
import { fileCodecsOf } from '../party/compat';
import { probeUrl as probeHeaderUrl } from '../party/headerCodecs';
import { startWebAudio } from './webaudio/controller';
import { launchLang, listed, MEMORY_STEPS, searchInstead } from './session';
import { markAllowed, showSourcesPanel } from './sessionActions';
import { failover, localFailure, nextCandidate, recordRace } from './sessionFailover';
import { nativeOptions, pollMoreSources } from './sessionNative';
import { loaderExtra } from './sessionOpen';
import { partyAdapter, resolveRelayUrl } from './sessionSocial';
import { roomAudioLang } from '../party/sourceChoice';
import { originalLangOf } from './sessionState';
import { applyPicture, closeCompare, preparePicture } from './sessionPicture';
import { S, abortError, activeLangPrefs, audioPreference, badKey, describeView, getCaps, hasEpisodesPanel, miniState, nextRef, sourceLine, storeGet } from './sessionState';
import { refreshAddonThumbs } from './sessionThumbs';
import { refreshUI, syncTicks } from './sessionTick';
import { clearSecondary, stopAutoSync, toastBusy } from './sessionTracks';
import { bindEngine } from './sessionUi';
import { castSourceChanged } from './sessionCast';
import { NOTE_NOT_EXTERNAL, externalPlan, openExternal } from './externalScreen';
import { iosNeedsExternal } from './external';
import { avUsable, corsReadable, isFetchRefusal } from './avSupport';
import { t } from '../i18n';
import type { SourceView } from '../sources/info';
import type { EngineChoice } from './engine';
import type { RaceCandidate } from './sessionFailover';
import type { ExternalChoice } from './externalScreen';
import type { RaceFailure, RaceWin } from './race';
import type { Probe } from './server';
import type { ShellBackend, ShellTransport } from './shell';
import type { PlayerEngine, PlayerSession, PlayerUI } from './sessionTypes';
import type { HtmlEngine } from './engines';
import type { Phase } from './phase';
import type { OfflineSource } from '../downloads/offline';
import type { SessionAdapter } from '../party/bridge';
type SharedView = SourceView & { fromShare?: boolean };

type Candidate = RaceCandidate & { shellBackend?: ShellBackend; avEngine?: boolean };
interface Media { url: string; up: boolean; base: string; proxied?: boolean; provider?: string; shared?: boolean }
interface Prepared {
  shell: ShellTransport | null;
  media: Media;
  probe: Probe | null;
  choice: EngineChoice | ExternalChoice;
  conversion: string;
  hlsUrl: string | null;
  hlsId: string;
  direct: boolean;
}
interface PlayOpts { shellBackend?: ShellBackend; avEngine?: boolean; fresh?: boolean; notice?: string }
type AudioSession = PlayerSession & { webAudio?: { dispose(): void } | null; soundSwitched?: boolean };
const ui = (): PlayerUI => S.ui as PlayerUI;
const html = (): HtmlEngine => S.html as HtmlEngine;


function clientError(e: unknown): string {
  const code = e && (e as { code?: string }).code;
  if (code === 'no_provider') return t('Aucun débrideur configuré : ajoute une clé dans Réglages > Sources > Avancé.');
  if (code === 'all_unavailable') return t('Tous tes débrideurs sont indisponibles pour le moment (compte suspendu, quota ou clé invalide). Voir Réglages > Sources > Avancé.');
  if (code === 'host_not_allowed' || code === 'web_unsupported') return t('Ce débrideur ne peut pas être appelé depuis le navigateur : utilise l’application Windows ou Android.');
  if (code === 'not_ready') return t('Cette source n’est pas encore prête chez le débrideur (pas en cache).');
  return t('Débridage impossible{v}.', { v: (code ? ' (' + code + ')' : '') });
}

export { avUsable } from './avSupport';

export async function resolveMedia(view: SourceView, signal: AbortSignal, local = false, { fresh = false }: { fresh?: boolean } = {}): Promise<Media> {
  const s = view.stream;
  const up = await serverAlive();
  const base = serverBase();
  const hints = s.behaviorHints || {};
  if (typeof s.url === 'string' && /^https?:\/\//i.test(s.url)) {
    const ph = (hints as { proxyHeaders?: { request?: Record<string, string>; response?: Record<string, string> } }).proxyHeaders;
    if (up && ph && typeof ph === 'object') return { url: proxyUrl(base, s.url, ph.request || {}, ph.response || {}), up, base, proxied: true };
    return { url: s.url, up, base };
  }
  if (isClientStream(s)) {
    const { copies, season, episode } = clientCopiesOf(s);
    try {
      const r = local ? await debrid().recoverShared(copies, { season, episode }, signal) : await debrid().resolve(copies, { season, episode }, signal, fresh ? { skipShared: true } : {});
      if (S.P) S.P.debridVia = (r.provider && PROVIDER_LABEL[r.provider]) || t('Appareil du compte');
      return { url: r.url, up, base, provider: r.provider, shared: r.provider === undefined };
    } catch (e) {
      throw new Error(clientError(e));
    }
  }
  throw new Error(t('Cette source n’a pas de lien lisible : un débrideur (AllDebrid) est nécessaire, la lecture torrent est désactivée.'));
}

async function prepareView(p: PlayerSession, cand: Candidate, signal: AbortSignal, local = false, opts: { fresh?: boolean } = {}): Promise<Prepared> {
  const { direct } = cand;
  const view = cand.view as SharedView;
  const shell = await connectShell();
  const native = !shell && isNativePlayer();
  const android = native ? await connectAndroidMpv() : null;
  if (native && !storeGet(SERVER_KEY)) { const b = streamingServerFor(getBase()); if (b) setShellServerAddress(b); }
  if (signal.aborted) throw abortError();
  view.fromShare = false;
  const media = await resolveMedia(view, signal, local, opts);
  view.fromShare = media.shared === true;
  if (signal.aborted) throw abortError();
  let ext = externalPlan(view, media);
  if (ext && ext.blocked && (ext.platform !== 'ios' || !iosNeedsExternal(view, media.url))) { p.notice = NOTE_NOT_EXTERNAL; ext = null; }
  if (ext) return { shell, media, probe: null, choice: ext, conversion: 'none', hlsUrl: null, hlsId: '', direct: !!direct };
  let probe = p.hint && p.hint.url === media.url ? p.hint.probe : null;
  if (!shell && !native && media.up && !probe) probe = await fetchProbe(media.url, media.base, signal);
  if (signal.aborted) throw abortError();
  let choice: EngineChoice = chooseEngine({
    shell: !!shell, native, serverUp: media.up, probe, caps: getCaps(), notWebReady: view.notWebReady,
    name: view.filename || media.url, forceTranscoding: p.forceHls && !direct,
    preferredLang: roomAudioLang((p.launchOpts && p.launchOpts.partyLang) as string | null | undefined, originalLangOf(p)) || audioPreference()[0], audioTracksSupported: !!ui().video.audioTracks,
    desktopEngine: cand.shellBackend ? 'libvlc' : getDesktopEngine(), libvlcAvailable: shellHasLibvlc(), androidMpv: !!android,
    av: !shell && !native && avUsable(), forceAv: !!cand.avEngine,
  });
  if (choice.engine === 'av' && !cand.avEngine && !(await corsReadable(media.url, { signal }))) {
    if (signal.aborted) throw abortError();
    choice = DIRECT_NO_CORS();
  }
  if (signal.aborted) throw abortError();
  if (!direct && choice.engine === 'hls') {
    p.hint = { url: media.url, probe, fastDirect: !p.forceHls && directVideoOk(probe, getCaps()) };
  }
  if (direct && !native) choice = { engine: 'direct', viaServer: false, label: t('lecture directe (démarrage rapide)'), reason: t('La vidéo est lisible telle quelle ; piste audio du fichier par défaut.') };
  const conversion = choice.engine === 'hls' ? probeConversion(probe, getCaps(), p.forceHls) : 'none';
  let hlsUrl: string | null = null;
  let hlsId = '';
  if (choice.engine === 'hls') {
    hlsId = newSessionId();
    hlsUrl = hlsMasterUrl(media.base, hlsId, media.url, getCaps(), p.forceHls);
    const res = await fetch(hlsUrl, { signal });
    if (!res.ok) throw new Error(t('le serveur de streaming a refusé la session ({status})', { status: res.status }));
    await res.text();
  }
  console.debug('[player] session', { source: describeView(view), engine: choice.engine, conversion, direct: !!direct, hls: hlsUrl ? hlsId : null });
  return { shell: shell || (choice.host === 'android' ? android : null), media, probe, choice, conversion, hlsUrl, hlsId, direct: !!direct };
}

const WEB_AUDIO_ON = false;

const DIRECT_NO_CORS = (): EngineChoice => ({ engine: 'direct', viaServer: false, label: t('lecture directe'), reason: t('La source refuse la lecture par l’app (CORS) : lecteur du navigateur.') });

async function prepareWithLocalFallback(p: PlayerSession, cand: Candidate, signal: AbortSignal, opts: { fresh?: boolean } = {}): Promise<Prepared> {
  try {
    return await prepareView(p, cand, signal, false, opts);
  } catch (err) {
    if (signal.aborted || (cand.view as SharedView).fromShare !== true) throw err;
    return prepareView(p, cand, signal, true, opts);
  }
}

export async function playView(target: SourceView | null | undefined, startAt?: number | null, opts: PlayOpts = {}): Promise<void> {
  const view = target as SourceView;
  const p = S.P;
  if (!p) return;
  const token = p.token;
  const playId = (p.playId = (p.playId || 0) + 1);
  const stale = () => !S.P || S.P.token !== token || S.P.playId !== playId;
  if (p.race) { p.race.cancel(); p.race = null; }
  p.view = view;
  p.tried.add(view.index);
  p.attempts += 1;
  p.defaultsDone = false;
  p.applier.reset();
  p.autoToast = false;
  p.learnToast = false;
  p.extSettled = false;
  p.toastBusyUntil = 0;
  clearTimeout(p.nativeApplyTimer);
  clearTimeout(p.learnTimer);
  clearTimeout(p.learnShowTimer);
  clearTimeout(p.learnNativeTimer);
  p.failing = false;
  p.videoReady = false;
  p.localFailed = false;
  p.autoNexting = false;
  p.analyzed = false;
  p.hint = null;
  p.startAt = startAt || 0;
  const s = p.subs;
  if (p.engine && (p.engine as { mpvDual?: boolean }).mpvDual) clearSecondary();
  Object.assign(s, { selectedId: null, secondaryId: null, cues2: [], native2: false, shift2: 0, swapped: false, cues: [], nativeCues: [], native: false, external: [], offset: 0, rate: 1, rateId: 'none', shift: 0, rateHint: '', syncKey: '' });
  resetSubsLoad(s);
  stopAutoSync();
  if (S.thumbs) S.thumbs.reset();
  if (S.feed) S.feed.reset();
  if (S.rangeFeed) S.rangeFeed.reset();
  p.reloading = true;
  stopWebAudio(p);
  if (p.engine) { try { if (p.engine.kind === 'native') (p.engine as NativeEngine).detach(); else p.engine.destroy(); } catch (_) {} }
  ui().setError(null);
  ui().root.classList.remove('is-searching');
  p.phase = nextPhase(p.phase as Phase, 'open');
  ui().setPhase(p.phase);
  const line = (v: SourceView) => sourceLine(v) + (v.status === 'cached' ? ' ⚡' : '');
  if (!isOfflineView(view)) ui().setLoading(p.meta.title || t('Lecture'), opts.notice || t('Préparation du lien…'), loaderExtra(2, { source: line(view), ...(p.memStart ? { steps: p.knownSteps || MEMORY_STEPS } : {}) }));
  syncTicks();
  if (isOfflineView(view)) { if (p.local) p.local.avEngine = opts.avEngine === true; await playLocal(p, view, startAt, stale); return; }
  const race = raceCandidates<Candidate, Prepared>({
    first: { view, direct: false, shellBackend: opts.shellBackend, avEngine: opts.avEngine === true },
    next: (tried) => nextCandidate(p, tried as Candidate[]),
    run: (cand, signal) => prepareWithLocalFallback(p, cand, signal, { fresh: opts.fresh === true }),
    onProgress: ({ attempt, max, slow, candidate }) => {
      if (stale() || !slow) return;
      p.view = listed(p, candidate.view);
      const msg = t('Ça prend du temps… {v} ({attempt}/{max})', { v: (candidate.direct ? t('essai en lecture directe') : t('essai d’une autre source')), attempt, max });
      ui().setLoading(p.meta.title || t('Lecture'), msg, loaderExtra(2, { source: line(candidate.view), slow: true }));
    },
  });
  p.race = race;
  let win: RaceWin<Candidate, Prepared>;
  try {
    win = await race.promise;
  } catch (err) {
    if (stale() || (err && (err as RaceFailure<Candidate>).kind === 'cancelled')) return;
    p.race = null;
    if (p.memStart) { searchInstead(p, startAt); return; }
    const failures = ((err as RaceFailure<Candidate> | null) && (err as RaceFailure<Candidate>).failures) || [];
    failures.forEach((f) => markBad(badKey(p), sourceKey(f.candidate.view), f.message));
    p.view = null;
    showSourcesPanel(failures.map((f) => describeView(f.candidate.view) + (f.candidate.direct ? ' ' + t('(lecture directe)') : '') + ' : ' + f.message));
    return;
  }
  if (stale()) return;
  p.race = null;
  recordRace(p, win);
  if (!isOfflineView(view)) ui().setLoading(p.meta.title || t('Lecture'), t('Lancement de la lecture…'), loaderExtra(3, { source: line(win.candidate.view), ...(p.memStart ? { steps: p.knownSteps || MEMORY_STEPS } : {}) }));
  p.view = listed(p, win.candidate.view);
  p.tried.add(p.view.index);
  try {
    await startPlan(p, win.value, startAt, stale, win.candidate);
  } catch (err) {
    if (stale()) return;
    failover(err instanceof Error && err.message ? err.message : t('Impossible de lancer la lecture'));
  }
}

async function playLocal(p: PlayerSession, view: SourceView, startAt: number | null | undefined, stale: () => boolean): Promise<void> {
  try {
    const sh = await connectShell();
    const native = !sh && isNativePlayer();
    const android = native ? await connectAndroidMpv() : null;
    const choice = chooseEngine({
      shell: !!sh, native, serverUp: false, probe: null, caps: getCaps(), notWebReady: false, name: view.filename || (p.local as OfflineSource).url,
      local: { name: view.filename, container: (view as SourceView & { container?: string }).container },
      desktopEngine: getDesktopEngine(), libvlcAvailable: shellHasLibvlc(), androidMpv: !!android,
      av: !sh && !native && avUsable(), forceAv: !!(p.local && p.local.avEngine),
    });
    if (stale()) return;
    if (choice.unsupported) { localFailure('container', choice.unsupported); return; }
    await startPlan(p, { shell: sh || (choice.host === 'android' ? android : null), media: { url: (p.local as OfflineSource).url, up: false, base: '' }, probe: null, choice, conversion: 'none', hlsUrl: null, hlsId: '', direct: false }, startAt, stale, null);
  } catch (err) {
    if (!stale()) localFailure('error', err instanceof Error ? err.message : undefined);
  }
}

export function releaseLocal(p: PlayerSession | null): void {
  if (!p || !p.local) return;
  try { p.local.release(); } catch (_) {}
  p.local = null;
}

async function startPlan(p: PlayerSession, plan: Prepared, startAt: number | null | undefined, stale: () => boolean, cand: Candidate | null): Promise<void> {
  const { shell, media, probe } = plan;
  let { choice } = plan;
  p.directNotified = !!(cand && cand.direct);
  p.mediaUrl = media.url;
  p.mediaBase = media.base;
  p.mediaUp = !!media.up;
  p.mediaProxied = media.proxied === true;
  p.probe = probe;
  p.probeTracks = parseProbe(probe);
  p.choice = choice;
  if (choice.engine === 'external') { openExternal(p, choice, media.url); return; }
  if (!isOfflineView(p.view)) refreshAddonThumbs();
  p.conversion = plan.conversion;
  p.startedAt = Date.now();
  p.watch = new StallWatch(p.startedAt);
  p.slowLink = new SlowLinkWatch();
  p.slowLink.reset(p.startedAt);
  p.reopening = false;
  ui().root.classList.toggle('is-mpv', choice.engine === 'mpv' || choice.engine === 'native');
  ui().root.classList.toggle('is-video', choice.engine === 'native' || (choice.engine === 'mpv' && !!S.mpv && S.mpv.transparent));
  ui().setMiniAvailable(true);
  if (S.nativeMini && choice.engine !== 'native') { S.nativeMini = false; if (S.nativeEng) S.nativeEng.closeNow(); miniState.reset(); }
  ui().relayoutMini();
  pollMoreSources(p);
  const loadTimeout = t('le lecteur ne répond pas ({v} s)', { v: Math.round(ENGINE_LOAD_MS / 1000) });
  if (choice.engine === 'native') {
    if (!S.nativeEng) { S.nativeEng = new NativeEngine(NativePlayer); bindEngine(S.nativeEng); }
    p.engine = S.nativeEng;
    ui().video.hidden = true;
    await withDeadline(S.nativeEng.load({ url: media.url, startAt, open: nativeOptions() }), ENGINE_LOAD_MS, loadTimeout);
  } else if (choice.engine === 'mpv') {
    if (!S.mpv) { S.mpv = new MpvEngine(shell as ShellTransport, ui().root); bindEngine(S.mpv); }
    p.engine = S.mpv;
    p.mpvBackend = choice.backend;
    ui().video.hidden = true;
    if (choice.host === 'android' && !miniState.mini && S.shell && !S.shellFullscreen) { S.shellFullscreen = true; setShellFullscreen(S.shell, true); }
    preparePicture(p, S.mpv, choice.backend);
    const alang = choice.host === 'android' ? mpvLangPref(audioPreference()) : undefined;
    const subPref = choice.host === 'android' ? wantedSubLang(activeLangPrefs()) : '';
    const slang = subPref ? mpvLangPref([subPref]) : undefined;
    await withDeadline(S.mpv.load({ url: media.url, startAt, backend: choice.backend, alang, slang }), ENGINE_LOAD_MS, loadTimeout);
    if (miniState.mini && S.lastMiniRect) S.mpv.setMini(S.lastMiniRect);
  } else if (choice.engine === 'av') {
    if (!S.av) { const { AvEngine } = await import('./avEngine'); if (!S.av) { S.av = new AvEngine(ui().video); bindEngine(S.av); } }
    if (stale()) return;
    p.engine = S.av;
    ui().video.hidden = true;
    try {
      await withDeadline(S.av.load({ url: media.url, startAt: startAt as number | undefined }), ENGINE_LOAD_MS, loadTimeout);
    } catch (err) {
      if (stale() || !isFetchRefusal(err)) throw err;
      S.av.destroy();
      choice = DIRECT_NO_CORS();
      p.choice = choice;
    }
  }
  if (choice.engine !== 'av' && choice.engine !== 'native' && choice.engine !== 'mpv') {
    p.engine = S.html;
    ui().video.hidden = false;
    p.hlsQuery = plan.hlsUrl ? hlsQuery(media.url, getCaps(), p.forceHls) : '';
    p.hlsId = plan.hlsId;
    p.mediaBase = media.base;
    preparePicture(p, S.html);
    await withDeadline(html().load({ url: plan.hlsUrl || media.url, hls: !!plan.hlsUrl, startAt }), ENGINE_LOAD_MS, loadTimeout);
    if (WEB_AUDIO_ON && !plan.hlsUrl && !shell && !isNativePlayer()) beginWebAudio(p, media.url, stale);
  }
  if (stale()) return;
  p.reloading = false;
  p.memStart = false;
  closeCompare();
  void applyPicture(p);
  if (!isOfflineView(p.view) && !p.noLaunchCache && !p.partySwitch && !p.addon && !isFallbackLaunch(p.langFallback, p.view, sourceKey)) {
    rememberLaunch(requestKey(p.req), { source: sourceKey(p.view as SourceView), stream: (p.view as SourceView).stream, imdb: p.imdb || p.req.imdb || '', lang: launchLang(p) });
  }
  ui().setPipAvailable((p.engine as PlayerEngine).supportsPip());
  castSourceChanged(p);
  ui().setSeries(hasEpisodesPanel(p), !!nextRef());
  ui().setMarkAvailable(markAllowed(p));
  ui().setWhoAvailable(whoAvailable(p));
  ensureWhoCast(p);
  if (cand && cand.direct) toastBusy(p, t('Lecture directe : piste audio par défaut. Pour une autre langue, choisis-la dans Audio (transcodage).'), 7000);
  if (p.notice) { toastBusy(p, p.notice, 6000); p.notice = ''; }
  refreshUI();
  partyBridge.viewReady(partyAdapter(p) as SessionAdapter);
  p.partySwitch = false;
}

export const AUDIO_MODE_LABEL = { app: t('Son décodé par l’app (le navigateur ne le lit pas)'), unsupported: t('Non pris en charge par le navigateur'), error: t('Indisponible : la source répond trop lentement'), cors: t('Indisponible : la source refuse la lecture du son par le navigateur') };

export function stopWebAudio(p: AudioSession): void {
  if (p.webAudio) { try { p.webAudio.dispose(); } catch (_) {} p.webAudio = null; }
  p.audioMode = null;
  p.audioNote = '';
  if (S.ui) ui().setSoundNote('');
}

async function probeViewHeader(view: SourceView, signal: AbortSignal) {
  const url = await resolveRelayUrl(view, signal);
  if (!url || signal.aborted) return null;
  return probeHeaderUrl(url);
}

function beginWebAudio(p: AudioSession, url: string, stale: () => boolean): void {
  const view = p.view;
  startWebAudio({
    video: ui().video,
    caps: getCaps(),
    attach: (fb) => html().attachAudio(fb),
    onChange: () => { html().emit('state'); },
    toast: (m, ms, action) => ui().toast(m, ms, action),
    alternatives: () => (p.ranked || []).filter((v) => !p.fallbackFilter || p.fallbackFilter(v)),
    currentIndex: () => (p.view ? p.view.index : null),
    probeView: probeViewHeader,
    describe: describeView,
    play: (v) => { if (S.P === p) playView(v, p.engine ? p.engine.state().time : 0); },
    autoSwitch: () => {
      if (S.P !== p || p.manualPick || p.soundSwitched || partyBridge.isActive()) return false;
      p.soundSwitched = true;
      return true;
    },
    setMode: (mode, note, link) => { p.audioMode = mode; p.audioNote = note; if (S.ui) { ui().setSoundNote(mode && mode !== 'app' ? note : '', link); ui().refreshPanel(); } },
  }, { url, nameCodec: fileCodecsOf(view).audio, stale }).then((h) => {
    if (stale()) h.dispose(); else p.webAudio = h;
  }).catch(() => undefined);
}
