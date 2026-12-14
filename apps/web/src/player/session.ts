/* Session de lecture : s'ouvre tout de suite (écran de chargement), cherche et choisit la source à l'intérieur du lecteur,
 * choisit le moteur, suit la progression, saute les génériques, bascule sur une autre copie en cas d'échec, gère pistes
 * audio, sous-titres (calage compris), épisodes. L'interface est dans ui.js et panels.ts. */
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

/** Demande de lecture : titre TMDB, ou titre d'addon (`addon`). */
type PlayRequest = SourceRequest & { addon?: Partial<AddonPlayback> | null };
/** Demande venue des écrans (.js) : type de titre en chaîne libre, comme la fiche le construit. */
type LooseRequest = Omit<PlayRequest, 'type'> & { type?: string };
/** Options de lancement (fiche, salon, extrait partagé, reprise). */
interface PlayOpts {
  opener?: Element | null;
  picker?: boolean;
  force?: boolean;
  noCache?: boolean;
  resume?: string;
  notice?: string;
  /** Position de départ : secondes, ou relevé d'un ami (« Regarder avec lui »). */
  startAt?: unknown;
  stopAt?: number;
  notYetAired?: Parameters<typeof notYetAiredMessage>[0];
  /** Salon : version de l'hôte, source choisie dans le salon d'attente, langue imposée. */
  prefer?: ((views: SourceView[]) => unknown) | null;
  chosen?: SourceView | null;
  chosenLoaded?: LoadedSources | null;
  partyLang?: string | null;
  partyFingerprint?: Parameters<typeof chooseSource>[1]['fingerprint'];
  hostLabel?: string | null;
}
/** Recommandation, éventuellement imposée par le salon (`party`). */
type Rec = Recommendation & { party?: boolean };
/** Interface du lecteur : créée à l'ouverture de la session. */
const ui = (): PlayerUI => S.ui as PlayerUI;

// API publique du lecteur : `startSession`, `playBest` et `playSource` ci-dessous, la fermeture dans sessionClose.ts.
export { closePlayer, isPlayerOpen } from './sessionClose';
export { isPlayerFull, leavePlayer } from './sessionUi';
export { remoteControl, remoteSnapshot } from './sessionRemote';
export { prelaunch } from './prelaunch';

/** Lance le lecteur sur `view` (sources déjà connues, par exemple choisies dans un tiroir). */
export async function startSession(req: LooseRequest, views: SourceView[], view: SourceView | null | undefined, opts: PlayOpts = {}) {
  const request = req as PlayRequest;
  if (isDemo()) { toast(DEMO_FREE_ONLY_MSG); return undefined; } // démo : seuls les films libres, par le bouton « Lecture »
  await initSession(request, views, view as SourceView | null, opts);
  return continueWith(view as SourceView, opts);
}

// ---------- Lecture automatique (bouton « Lecture ») ----------

/**
 * Ouvre le lecteur tout de suite ; la recherche de sources et le choix de la meilleure (débit, langue, lecture directe)
 * se font dans l'écran de chargement. Réglage « lecture automatique » désactivé, aucune source ou aucune qui convienne :
 * le sélecteur s'ouvre dans un panneau du lecteur. « Annuler » ramène à la fiche.
 */
export async function playBest(req: LooseRequest, opener: Element | null, opts: PlayOpts = {}): Promise<void> {
  const request = req as PlayRequest;
  // Mode démo : aucune recherche de source ; seuls les films libres de la démo se lisent (LAST-1751).
  const demoFilm = isDemo() ? demoFilmFor(request.key) : null;
  if (isDemo() && !demoFilm) { toast(DEMO_FREE_ONLY_MSG); return; }
  // « Précédemment » (LAST-1724) : reprise d'une série après une longue pause, rappel sans spoiler avant l'épisode.
  // Fenêtre fermée : rien n'est lancé. Jamais en salon, au choix d'une source, d'un épisode dans le lecteur ni pour un extrait.
  if (request.type === 'tv' && !opts.picker && !opts.prefer && !opts.chosen && !opts.force && !opts.partyLang && opts.resume !== 'none' && opts.startAt == null && prevDue(request.key, request.season, request.episode)) {
    const mod = await import('../ui/previously').catch(() => null);
    if (mod && !(await mod.previouslyGate(request, opener))) return;
  }
  const p = await initSession(request, [], null, { opener });
  p.resumeMode = opts.resume || 'ask';
  p.seekStart = (opts.startAt ?? null) as number | null;
  // Extrait partagé : arrêt unique à `stopAt` (clipTick), seulement avec une position de départ chiffrée.
  p.stopAt = typeof opts.stopAt === 'number' && typeof opts.startAt === 'number' && opts.stopAt > opts.startAt ? opts.stopAt : undefined;
  p.stopFrom = typeof opts.startAt === 'number' ? opts.startAt : 0;
  p.clipArmed = false;
  p.launchOpts = opts as Record<string, unknown>;
  p.noLaunchCache = !!opts.prefer; // salon : chacun suit la version de l'hôte, sans toucher à la source mémorisée
  if (demoFilm) { await playDemoFilm(p, demoFilm); return; }
  // Salon : la source choisie dans le salon d'attente est lancée telle quelle, sans seconde recherche (le failover habituel reste).
  if (opts.chosen && (await playChosen(p, request, opts))) return;
  ui().setLoading(p.meta.title || t('Lecture'), t('Recherche de la meilleure source…'), loaderExtra(0));
  // Titre téléchargé : lu depuis l'appareil, sans recherche de source ni serveur de streaming (sauf salon : chacun suit la version de l'hôte).
  if (!opts.prefer && !opts.picker && !p.addon && (await playDownloaded(p, request))) return;
  await searchAndPlay(p, request, opts);
}

/**
 * Salon : lance la source choisie dans le salon d'attente avec la liste déjà chargée (repli, panneau Sources), sans recherche.
 * Faux (la recherche habituelle prend le relais) si le choix n'est plus jouable. Hors de la langue du salon, l'avis le dit.
 */
async function playChosen(p: PlayerSession, request: PlayRequest, opts: PlayOpts): Promise<boolean> {
  const token = p.token;
  const view = opts.chosen;
  if (!view || !view.playable) return false;
  const loaded = opts.chosenLoaded || null;
  const views = loaded && loaded.views.includes(view) ? loaded.views : [view];
  try { if (userStore.loadProgress) await userStore.loadProgress(request.key); } catch (_) { /* progression distante facultative */ }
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

/**
 * Film libre de la démo (LAST-1751) : lu comme une copie locale (pas de course de sources ni de serveur de streaming), depuis
 * /demo/media/ sur le serveur Laststream, avec ses sous-titres officiels.
 */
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

/** Lit la copie téléchargée du titre si elle existe et se lit sur cette plateforme ; faux sinon (la recherche de sources prend le relais). */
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
  // Progression distante rattrapée seulement avec du réseau (la locale suffit à reprendre hors ligne).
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
/** Étapes d'une source préparée avant le clic (lancement anticipé, prelaunch.ts). */
export const PREPARED_STEPS = [t('Préparé d’avance'), t('Meilleure source'), t('Lien prêt'), t('Première image')];

/** Fiche de `view` dans la liste chargée (même source), sinon `view` : la vue reconstruite de la mémoire n'a pas l'indice du panneau. */
export const listed = (p: PlayerSession, view: SourceView): SourceView => p.views.find((v) => sourceKey(v) === sourceKey(view)) || view;

/** Langue de source visée par les préférences : une source mémorisée sous une autre langue n'est plus la bonne. */
export const launchLang = (p: PlayerSession): string => sourceLangFor(langPrefsOf(p), originalLangOf(p) || undefined);

/**
 * Relance (ODY-206) : reprend directement la source mémorisée pour cet épisode (6 h, même appareil), sans la recherche ni le choix.
 * Vrai si la lecture est lancée avec elle ; faux (aucun effet) si rien n'est mémorisé ou si la source n'est plus valable (voir
 * `launchUsable`) : la recherche complète prend le relais. La liste des sources se charge en arrière-plan (panneau « Sources »,
 * repli) ; un échec de la source mémorisée retombe sur la recherche complète (voir `searchInstead`).
 */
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
  } catch (_) { forgetLaunch(episode); return false; } // entrée illisible : recherche complète
  request.imdb = request.imdb || entry.imdb;
  return startKnown(p, request, view, { msg: t('Reprise de la dernière source…'), steps: MEMORY_STEPS });
}

/**
 * Source préparée avant le clic (lancement anticipé, voir prelaunch.ts) : la lecture part d'elle, sans recherche ni choix, et son lien
 * est déjà débloqué. Une préparation encore en cours est attendue (8 s au plus). Faux si rien n'est prêt : la recherche complète
 * prend le relais. Comme une source mémorisée, un échec au démarrage retombe sur la recherche complète (`searchInstead`).
 */
async function playPrepared(p: PlayerSession, request: PlayRequest): Promise<boolean> {
  const token = p.token;
  const pre = await awaitPrepared(request, PREPARED_WAIT_MS);
  if (!S.P || S.P.token !== token) return true;
  const view = pre && pre.view;
  if (!view || badSources(badKey(p)).has(sourceKey(view))) return false;
  p.langFallback = pre.languageFallback ? sourceKey(view) : '';
  return startKnown(p, request, view, { msg: t('Lien préparé à l’avance ⚡'), steps: PREPARED_STEPS });
}

/** Attente maximale d'une préparation encore en cours au moment du clic. */
const PREPARED_WAIT_MS = 8_000;

/** Lance une source connue d'avance (mémorisée ou préparée) ; la liste complète se charge en arrière-plan (panneau « Sources », repli). */
async function startKnown(p: PlayerSession, request: PlayRequest, view: SourceView, look: { msg: string; steps: string[] }): Promise<boolean> {
  const { msg, steps } = look;
  const token = p.token;
  // Progression distante rattrapée (1,5 s au plus) en parallèle de la connexion mpv Android.
  const prog = userStore.loadProgress && navigator.onLine !== false
    ? Promise.race([Promise.resolve(userStore.loadProgress(request.key)).catch(() => undefined), new Promise((r) => setTimeout(r, 1500))])
    : Promise.resolve();
  await Promise.all([prog, connectAndroidMpv().catch(() => null)]);
  if (!S.P || S.P.token !== token) return true;
  p.imdb = p.imdb || request.imdb || '';
  p.views = [view];
  p.ranked = [view];
  p.pending = [];
  p.memStart = true; // jusqu'au premier démarrage réussi
  p.knownSteps = steps;
  p.fromCache = true; // jusqu'à l'arrivée de la liste complète
  p.cacheMerge = view;
  ui().setLoading(p.meta.title || t('Lecture'), msg, loaderExtra(2, { source: sourceLine(view) + (view.status === 'cached' ? ' ⚡' : ''), steps }));
  const started = continueWith(view, { resume: p.resumeMode });
  loadSources(request).then((loaded) => mergeRemembered(p, loaded)).catch(() => undefined);
  await started;
  return true;
}

/** La liste complète arrive pendant (ou après) la lecture de la source mémorisée : panneau « Sources » et repli la voient. */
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

/** Repli silencieux : la source mémorisée n'a pas démarré, recherche complète comme au premier lancement (reprise à `startAt`). */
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
    try { p.engine.pause(); } catch (_) { /* ignoré */ }
    if (p.engine.kind === 'native') (p.engine as NativeEngine).closeNow(); // sinon l'image figée du lecteur natif reste sous le chargeur
  }
  ui().root.classList.add('is-searching');
  ui().setLoading(p.meta.title || t('Lecture'), t('Recherche de la meilleure source…'), loaderExtra(0));
  return searchAndPlay(p, p.req, { ...p.launchOpts, noCache: true });
}

/** Sources d'un titre d'addon : directement chez l'addon (appareil), au format de `loadSources`. Aucune étape TMDB / IMDb. */
async function loadAddonLoaded(p: PlayerSession, request: PlayRequest): Promise<LoadedSources> {
  const a = p.addon as AddonPlayback;
  // Repli hors registre : nom générique, jamais l'adresse de l'addon (elle peut porter un jeton).
  const entry = readAddonCatalogs()[addonKeyOf(a.base)] || { manifestUrl: a.base + '/manifest.json', name: t('Addon') };
  const views = await loadAddonSources(entry, a.type, addonStreamIdOf(request));
  return { imdb: '', views, pending: [] };
}

/** Recherche des sources, choix de la meilleure et lancement (écran de chargement du lecteur). */
export async function searchAndPlay(p: PlayerSession, request: PlayRequest, opts: PlayOpts): Promise<void> {
  const token = p.token;
  const alive = () => S.P && S.P.token === token;
  if (!p.addon && !opts.noCache && !p.noLaunchCache && !opts.picker && (getAutoplay() || opts.force) && ((await playPrepared(p, request)) || (await playRemembered(p, request)))) return;
  if (!alive()) return;
  let loaded: LoadedSources | null = null;
  try {
    if (p.addon) loaded = await loadAddonLoaded(p, request);
    else {
      // Progression distante (bornée à 1,5 s), sources et connexion mpv Android partent en parallèle.
      const prog = userStore.loadProgress && navigator.onLine !== false
        ? Promise.race([Promise.resolve(userStore.loadProgress(request.key)).catch(() => undefined), new Promise((r) => setTimeout(r, 1500))])
        : Promise.resolve();
      const [, src] = await Promise.all([prog, loadSources(request), connectAndroidMpv().catch(() => null)]);
      loaded = src;
    }
  } catch (_) { loaded = null; }
  if (!alive()) return;
  // Liste vide sans recherche en cours : le panneau explique pourquoi ; vide mais encore en cours : on attend la suite.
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
  // Débit connu (réglage ou mesure 24 h) sans jamais bloquer le démarrage ; une mesure fraîche tourne en arrière-plan.
  const bw = knownBandwidthKbps();
  if (bw === null) void measureBandwidthKbps().catch(() => undefined);
  if (!alive()) return;
  // Salon : la version de l'hôte (empreinte) passe avant la « meilleure » source ; chacun lit avec SA source.
  const compatCtx = webCompatContext();
  // Salon à langue imposée : la version de l'hôte, puis la langue du salon (et non les préférences personnelles).
  const roomLang = opts.partyLang ? roomLangOf(opts.partyLang, originalLangOf(p)) : null;
  const recommend = (views: readonly SourceView[]): Rec | null => {
    const usable = withoutBad(p, views as SourceView[]);
    if (roomLang) {
      // Navigateur : seules les sources compatibles sont choisies (comme recommendFor).
      const pool = compatCtx.web ? usable.filter((v) => webCompatOf(v, compatCtx).level === 'ok') : usable;
      const choice = chooseSource(pool, { fingerprint: opts.partyFingerprint, hostLabel: opts.hostLabel, roomLanguage: roomLang });
      if (choice.view) return { view: choice.view, languageFallback: false, reason: choiceReason(choice.motif), party: choice.motif === 'fingerprint' };
      const best = bestSource(pool);
      return best ? { view: best, languageFallback: true, reason: languageFallbackNotice(best, opts.partyLang as string) } : null;
    }
    // Navigateur : la version de l'hôte n'est suivie que si elle passe ici (sinon la meilleure source compatible).
    const same = opts.prefer ? (opts.prefer as (views: SourceView[]) => SourceView | null)(usable.filter((v) => webCompatOf(v, compatCtx).level === 'ok')) : null;
    return same ? { view: same, languageFallback: false, reason: t('Même version que l’hôte du salon'), party: true } : recommendFor(usable, bw, originalLangOf(p) || undefined, undefined, langPrefsOf(p));
  };
  const good = (r: Rec | null) => !!r && (r.party === true || isGoodMatch(r));
  // Lancement sans attendre tous les addons : voir awaitLaunchable. Les addons restants alimentent le panneau Sources.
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
  // Repli de langue (hors salon) : source non mémorisée pour la relance, et mieux proposé si ça arrive (voir langUpgrade.ts).
  p.langFallback = roomLang ? '' : fallbackKeyOf(rec, sourceKey);
  p.langUpgradeOffered = false;
  ui().setLoading(p.meta.title || t('Lecture'), rec.reason, loaderExtra(2, { source: sourceLine(rec.view) + (rec.view.status === 'cached' ? ' ⚡' : '') }));
  await continueWith(rec.view, { resume: p.resumeMode, notice: rec.languageFallback ? rec.reason : '' });
}

/** Lance une source choisie dans le sélecteur de la fiche. */
export function playSource(request: LooseRequest, views: SourceView[], view: SourceView | null | undefined, opener: Element | null, opts: PlayOpts = {}) {
  if (isDemo()) { toast(DEMO_FREE_ONLY_MSG); return Promise.resolve(); }
  return startSession(request, views, view, { opener, resume: opts.resume || 'ask' });
}

// Salon (watch party) : le pont se branche sur le titre en cours et la bascule de source ; le lanceur est posé par sessionLoader.ts.
partyBridge.adapter = () => partyAdapter();
partyBridge.switcher = (view, allow) => switchToView(view as SourceView, allow as (v: SourceView) => boolean);
