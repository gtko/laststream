import { isDemo } from '../data/demo';
import { DEMO_FREE_ONLY_MSG, demoFilmFor, demoMediaUrl } from '../data/demoMedia';
import { getBase } from '../data/config';
import { toast } from '../ui/dom';
import { getAutoplay } from '../data/prefs';
import { measureBandwidthKbps } from '../data/sources';
import { userStore } from '../data/userStore';
import { prevDue } from '../data/prevDue';
import { addonStreamIdOf } from './addonRequest';
import { addonKeyOf, readAddonCatalogs } from '../data/addonCatalog';
import { loadAddonSources } from '../sources/addonSources';
import { awaitLaunchable, knownBandwidthKbps, loadSources, recommendFor, requestKey, sourceLangFor, viewFromStream, webCompatContext } from '../sources/load';
import { webCompatOf } from '../sources/webCompat';
import { describeLaunch, describePending, isGoodMatch } from '../sources/rank';
import { currentCapHeight } from '../sources/resolutionCap';
import { offlineSourceFor } from '../downloads/offline';
import { offlineView } from './offlinePlay';
import { awaitPrepared, forgetPrepared } from './prelaunch';
import { MEMORY_INDEX, forgetLaunch, launchUsable, reconcileLaunch, recallLaunch } from './launchCache';
import { badSources, sourceKey } from './memory';
import { isNativePlayer } from './native';
import { connectShell } from './shell';
import { connectAndroidMpv } from './androidMpv';
import { debrid } from '../sources/debridClient';
import { partyBridge } from '../party/bridge';
import { LANG_WAIT_MS, bestSource, choiceReason, chooseSource, languageChanged, languageFallbackNotice, roomLangOf, sourceLabel } from '../party/sourceChoice';
import { notYetAiredMessage, showSourcesPanel } from './sessionActions';
export { playerBack } from './sessionActions';
import { switchToView, withoutBad } from './sessionFailover';
import { pollMoreSources, syncNative } from './sessionNative';
import { fallbackKeyOf } from './langUpgrade';
import { continueWith, initSession, loaderExtra } from './sessionOpen';
import { partyAdapter } from './sessionSocial';
import { S, badKey, langPrefsOf, originalLangOf, sourceLine } from './sessionState';
import { t } from '../i18n';
import type { LoadedSources, SourceRequest } from '../sources/load';
import type { SourceView } from '../sources/info';
import type { Recommendation } from '../sources/rank';
import type { DemoFilm } from '../data/demoMedia';
import type { AddonPlayback } from './addonRequest';
import type { NativeEngine } from './engines';
import type { PlayerSession, PlayerUI } from './sessionTypes';

type PlayRequest = SourceRequest & { addon?: Partial<AddonPlayback> | null };
type LooseRequest = Omit<PlayRequest, 'type'> & { type?: string };
interface PlayOpts {
  opener?: Element | null;
  picker?: boolean;
  force?: boolean;
  noCache?: boolean;
  resume?: string;
  notice?: string;
  startAt?: unknown;
  stopAt?: number;
  notYetAired?: Parameters<typeof notYetAiredMessage>[0];
  prefer?: ((views: SourceView[]) => unknown) | null;
  chosen?: SourceView | null;
  chosenLoaded?: LoadedSources | null;
  partyLang?: string | null;
  partyFingerprint?: Parameters<typeof chooseSource>[1]['fingerprint'];
  hostLabel?: string | null;
}
type Rec = Recommendation & { party?: boolean };
const ui = (): PlayerUI => S.ui as PlayerUI;

export { closePlayer, isPlayerOpen } from './sessionClose';
export { isPlayerFull, leavePlayer } from './sessionUi';
export { remoteControl, remoteSnapshot } from './sessionRemote';
export { prelaunch } from './prelaunch';

export async function startSession(req: LooseRequest, views: SourceView[], view: SourceView | null | undefined, opts: PlayOpts = {}) {
  const request = req as PlayRequest;
  if (isDemo()) { toast(DEMO_FREE_ONLY_MSG); return undefined; }
  await initSession(request, views, view as SourceView | null, opts);
  return continueWith(view as SourceView, opts);
}

export async function playBest(req: LooseRequest, opener: Element | null, opts: PlayOpts = {}): Promise<void> {
  const request = req as PlayRequest;
  const demoFilm = isDemo() ? demoFilmFor(request.key) : null;
  if (isDemo() && !demoFilm) { toast(DEMO_FREE_ONLY_MSG); return; }
  if (request.type === 'tv' && !opts.picker && !opts.prefer && !opts.chosen && !opts.force && !opts.partyLang && opts.resume !== 'none' && opts.startAt == null && prevDue(request.key, request.season, request.episode)) {
    const mod = await import('../ui/previously').catch(() => null);
    if (mod && !(await mod.previouslyGate(request, opener))) return;
  }
  const p = await initSession(request, [], null, { opener });
  p.resumeMode = opts.resume || 'ask';
  p.seekStart = (opts.startAt ?? null) as number | null;
  p.stopAt = typeof opts.stopAt === 'number' && typeof opts.startAt === 'number' && opts.stopAt > opts.startAt ? opts.stopAt : undefined;
  p.stopFrom = typeof opts.startAt === 'number' ? opts.startAt : 0;
  p.clipArmed = false;
  p.launchOpts = opts as Record<string, unknown>;
  p.noLaunchCache = !!opts.prefer;
  if (demoFilm) { await playDemoFilm(p, demoFilm); return; }
  if (opts.chosen && (await playChosen(p, request, opts))) return;
  ui().setLoading(p.meta.title || t('Lecture'), t('Recherche de la meilleure source…'), loaderExtra(0));
  if (!opts.prefer && !opts.picker && !p.addon && (await playDownloaded(p, request))) return;
  await searchAndPlay(p, request, opts);
}

async function playChosen(p: PlayerSession, request: PlayRequest, opts: PlayOpts): Promise<boolean> {
  const token = p.token;
  const view = opts.chosen;
  if (!view || !view.playable) return false;
  const loaded = opts.chosenLoaded || null;
  const views = loaded && loaded.views.includes(view) ? loaded.views : [view];
  try { if (userStore.loadProgress) await userStore.loadProgress(request.key); } catch (_) {}
  if (!S.P || S.P.token !== token) return true;
  if (loaded) { request.imdb = loaded.imdb; p.imdb = loaded.imdb; }
  p.views = views;
  p.pending = loaded ? loaded.pending : [];
  p.loaded = loaded;
  p.ranked = [...views];
  const roomLang = opts.partyLang ? roomLangOf(opts.partyLang, originalLangOf(p)) : null;
  const notice = languageChanged(view, roomLang) ? t('Lecture hors langue du salon : {view}', { view: sourceLabel(view) }) : '';
  ui().setLoading(p.meta.title || t('Lecture'), t('Source choisie dans le salon…'), loaderExtra(2, { source: sourceLine(view) + (view.status === 'cached' ? ' ⚡' : '') }));
  await continueWith(view, { resume: p.resumeMode, notice });
  return true;
}

async function playDemoFilm(p: PlayerSession, film: DemoFilm): Promise<void> {
  const base = getBase();
  p.local = { id: 'demo:' + film.id, platform: 'web', url: demoMediaUrl(base, film.file), filename: film.file, container: 'mp4', quality: '1080p', size: 0, release() {} };
  p.demoSubs = film.subs.map((s) => ({ id: s.file, url: demoMediaUrl(base, s.file), lang: s.lang, release: film.title }));
  const view = { ...offlineView(p.local), statusLabel: film.credit, provider: t('Film libre') };
  p.views = [view];
  p.ranked = [view];
  p.pending = [];
  ui().setLoading(p.meta.title || film.title, t('Film libre · lecture directe'), loaderExtra(2, { source: film.credit, steps: [t('Film libre'), t('Lecture directe'), t('Fichier'), t('Première image')] }));
  await continueWith(view, { resume: p.resumeMode });
}

async function playDownloaded(p: PlayerSession, request: PlayRequest): Promise<boolean> {
  const token = p.token;
  let src = null;
  try {
    const sh = await connectShell();
    const platform = sh ? 'shell' : isNativePlayer() ? 'android' : 'web';
    src = await offlineSourceFor(platform, { key: request.key, season: request.season, episode: request.episode });
  } catch (_) { src = null; }
  if (!src) return false;
  if (!S.P || S.P.token !== token) { src.release(); return true; }
  p.local = src;
  if (userStore.loadProgress && navigator.onLine !== false) {
    await Promise.race([Promise.resolve(userStore.loadProgress(request.key)).catch(() => undefined), new Promise((r) => setTimeout(r, 1500))]);
    if (!S.P || S.P.token !== token) return true;
  }
  const view = offlineView(src);
  p.views = [view];
  p.ranked = [view];
  p.pending = [];
  ui().setLoading(p.meta.title || t('Lecture'), t('Lecture du fichier téléchargé…'), loaderExtra(2, { source: t('Téléchargé · hors ligne'), steps: [t('Téléchargé'), t('Sur l’appareil'), t('Fichier'), t('Première image')] }));
  await continueWith(view, { resume: p.resumeMode });
  return true;
}

export const MEMORY_STEPS = [t('Source retrouvée'), t('Meilleure source'), t('Lien'), t('Première image')];
export const PREPARED_STEPS = [t('Préparé d’avance'), t('Meilleure source'), t('Lien prêt'), t('Première image')];

export const listed = (p: PlayerSession, view: SourceView): SourceView => p.views.find((v) => sourceKey(v) === sourceKey(view)) || view;

export const launchLang = (p: PlayerSession): string => sourceLangFor(langPrefsOf(p), originalLangOf(p) || undefined);

async function playRemembered(p: PlayerSession, request: PlayRequest): Promise<boolean> {
  const episode = requestKey(request);
  const entry = recallLaunch(episode, launchLang(p));
  if (!entry) return false;
  let view: SourceView;
  try {
    view = { ...viewFromStream(entry.stream), index: MEMORY_INDEX };
    const ok = sourceKey(view) === entry.source
      && launchUsable(view, { compat: webCompatContext(), hasDebrid: debrid().hasAny(), bad: new Set(badSources(badKey(p)).keys()), keyOf: sourceKey, maxHeight: currentCapHeight() });
    if (!ok) { forgetLaunch(episode); return false; }
  } catch (_) { forgetLaunch(episode); return false; }
  request.imdb = request.imdb || entry.imdb;
  return startKnown(p, request, view, { msg: t('Reprise de la dernière source…'), steps: MEMORY_STEPS });
}

async function playPrepared(p: PlayerSession, request: PlayRequest): Promise<boolean> {
  const token = p.token;
  const pre = await awaitPrepared(request, PREPARED_WAIT_MS);
  if (!S.P || S.P.token !== token) return true;
  const view = pre && pre.view;
  if (!view || badSources(badKey(p)).has(sourceKey(view))) return false;
  p.langFallback = pre.languageFallback ? sourceKey(view) : '';
  return startKnown(p, request, view, { msg: t('Lien préparé à l’avance ⚡'), steps: PREPARED_STEPS });
}

const PREPARED_WAIT_MS = 8_000;

async function startKnown(p: PlayerSession, request: PlayRequest, view: SourceView, look: { msg: string; steps: string[] }): Promise<boolean> {
  const { msg, steps } = look;
  const token = p.token;
  const prog = userStore.loadProgress && navigator.onLine !== false
    ? Promise.race([Promise.resolve(userStore.loadProgress(request.key)).catch(() => undefined), new Promise((r) => setTimeout(r, 1500))])
    : Promise.resolve();
  await Promise.all([prog, connectAndroidMpv().catch(() => null)]);
  if (!S.P || S.P.token !== token) return true;
  p.imdb = p.imdb || request.imdb || '';
  p.views = [view];
  p.ranked = [view];
  p.pending = [];
  p.memStart = true;
  p.knownSteps = steps;
  p.fromCache = true;
  p.cacheMerge = view;
  ui().setLoading(p.meta.title || t('Lecture'), msg, loaderExtra(2, { source: sourceLine(view) + (view.status === 'cached' ? ' ⚡' : ''), steps }));
  const started = continueWith(view, { resume: p.resumeMode });
  loadSources(request).then((loaded) => mergeRemembered(p, loaded)).catch(() => undefined);
  await started;
  return true;
}

function mergeRemembered(p: PlayerSession, loaded: LoadedSources): void {
  if (!S.P || S.P.token !== p.token || !p.cacheMerge) return;
  const mine = p.cacheMerge;
  p.cacheMerge = null;
  p.req.imdb = p.req.imdb || loaded.imdb;
  p.imdb = p.imdb || loaded.imdb;
  p.fromCache = false;
  const r = reconcileLaunch(mine, loaded.views, sourceKey, p.tried);
  if (p.view === mine) p.view = r.view;
  p.tried = r.tried;
  p.views = loaded.views;
  p.pending = loaded.pending;
  p.loaded = loaded;
  p.ranked = [...loaded.views];
  syncNative();
  pollMoreSources(p);
}

export function searchInstead(p: PlayerSession, startAt?: number | null) {
  forgetLaunch(requestKey(p.req));
  forgetPrepared(p.req);
  p.fromCache = false;
  p.memStart = false;
  p.cacheMerge = null;
  p.failing = false;
  p.seekStart = typeof startAt === 'number' ? startAt : null;
  p.view = null;
  p.views = [];
  p.ranked = [];
  p.pending = [];
  p.tried = new Set();
  p.attempts = 0;
  if (p.engine) {
    try { p.engine.pause(); } catch (_) {}
    if (p.engine.kind === 'native') (p.engine as NativeEngine).closeNow();
  }
  ui().root.classList.add('is-searching');
  ui().setLoading(p.meta.title || t('Lecture'), t('Recherche de la meilleure source…'), loaderExtra(0));
  return searchAndPlay(p, p.req, { ...p.launchOpts, noCache: true });
}

async function loadAddonLoaded(p: PlayerSession, request: PlayRequest): Promise<LoadedSources> {
  const a = p.addon as AddonPlayback;
  const entry = readAddonCatalogs()[addonKeyOf(a.base)] || { manifestUrl: a.base + '/manifest.json', name: t('Addon') };
  const views = await loadAddonSources(entry, a.type, addonStreamIdOf(request));
  return { imdb: '', views, pending: [] };
}

export async function searchAndPlay(p: PlayerSession, request: PlayRequest, opts: PlayOpts): Promise<void> {
  const token = p.token;
  const alive = () => S.P && S.P.token === token;
  if (!p.addon && !opts.noCache && !p.noLaunchCache && !opts.picker && (getAutoplay() || opts.force) && ((await playPrepared(p, request)) || (await playRemembered(p, request)))) return;
  if (!alive()) return;
  let loaded: LoadedSources | null = null;
  try {
    if (p.addon) loaded = await loadAddonLoaded(p, request);
    else {
      const prog = userStore.loadProgress && navigator.onLine !== false
        ? Promise.race([Promise.resolve(userStore.loadProgress(request.key)).catch(() => undefined), new Promise((r) => setTimeout(r, 1500))])
        : Promise.resolve();
      const [, src] = await Promise.all([prog, loadSources(request), connectAndroidMpv().catch(() => null)]);
      loaded = src;
    }
  } catch (_) { loaded = null; }
  if (!alive()) return;
  if (!loaded || (!loaded.views.length && !loaded.pending.length)) {
    if (opts.notYetAired) ui().toast(notYetAiredMessage(opts.notYetAired));
    showSourcesPanel();
    return;
  }
  request.imdb = loaded.imdb;
  p.imdb = loaded.imdb;
  p.views = loaded.views;
  p.pending = loaded.pending;
  p.loaded = loaded;
  p.ranked = [...loaded.views];
  if (opts.picker || (!getAutoplay() && !opts.force)) { showSourcesPanel(); return; }
  ui().setLoading(p.meta.title || t('Lecture'), t('Choix de la meilleure source…'), loaderExtra(1));
  const t0 = Date.now();
  const bw = knownBandwidthKbps();
  if (bw === null) void measureBandwidthKbps().catch(() => undefined);
  if (!alive()) return;
  const compatCtx = webCompatContext();
  const roomLang = opts.partyLang ? roomLangOf(opts.partyLang, originalLangOf(p)) : null;
  const recommend = (views: readonly SourceView[]): Rec | null => {
    const usable = withoutBad(p, views as SourceView[]);
    if (roomLang) {
      const pool = compatCtx.web ? usable.filter((v) => webCompatOf(v, compatCtx).level === 'ok') : usable;
      const choice = chooseSource(pool, { fingerprint: opts.partyFingerprint, hostLabel: opts.hostLabel, roomLanguage: roomLang });
      if (choice.view) return { view: choice.view, languageFallback: false, reason: choiceReason(choice.motif), party: choice.motif === 'fingerprint' };
      const best = bestSource(pool);
      return best ? { view: best, languageFallback: true, reason: languageFallbackNotice(best, opts.partyLang as string) } : null;
    }
    const same = opts.prefer ? (opts.prefer as (views: SourceView[]) => SourceView | null)(usable.filter((v) => webCompatOf(v, compatCtx).level === 'ok')) : null;
    return same ? { view: same, languageFallback: false, reason: t('Même version que l’hôte du salon'), party: true } : recommendFor(usable, bw, originalLangOf(p) || undefined, undefined, langPrefsOf(p));
  };
  const good = (r: Rec | null) => !!r && (r.party === true || isGoodMatch(r));
  const { rec } = await awaitLaunchable(loaded, {
    request,
    since: t0,
    readable: (views) => views.some((v) => v.playable && !v.client && webCompatOf(v, compatCtx).level === 'ok'),
    recommend,
    good,
    fallbackWaitMs: roomLang ? LANG_WAIT_MS : undefined,
    stop: () => !alive() || p.pickMine,
    onUpdate: (next) => {
      p.views = next.views;
      p.pending = next.pending;
      p.loaded = next;
      p.ranked = [...next.views];
    },
    onWait: (next, r) => ui().setLoading(
      p.meta.title || t('Lecture'),
      r ? describeLaunch(next.views.length, next.pending) : describePending(next.pending),
      loaderExtra(r ? 1 : 0, { slow: true }),
    ),
  });
  if (!alive() || p.pickMine) return;
  if (!rec) { showSourcesPanel(); return; }
  p.langFallback = roomLang ? '' : fallbackKeyOf(rec, sourceKey);
  p.langUpgradeOffered = false;
  ui().setLoading(p.meta.title || t('Lecture'), rec.reason, loaderExtra(2, { source: sourceLine(rec.view) + (rec.view.status === 'cached' ? ' ⚡' : '') }));
  await continueWith(rec.view, { resume: p.resumeMode, notice: rec.languageFallback ? rec.reason : '' });
}

export function playSource(request: LooseRequest, views: SourceView[], view: SourceView | null | undefined, opener: Element | null, opts: PlayOpts = {}) {
  if (isDemo()) { toast(DEMO_FREE_ONLY_MSG); return Promise.resolve(); }
  return startSession(request, views, view, { opener, resume: opts.resume || 'ask' });
}

partyBridge.adapter = () => partyAdapter();
partyBridge.switcher = (view, allow) => switchToView(view as SourceView, allow as (v: SourceView) => boolean);
