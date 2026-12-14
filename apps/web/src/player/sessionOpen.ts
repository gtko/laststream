/* Ouverture de la session : création, reprise, données annexes (segments, saisons, fillers, épisodes) et écran de pause. */
import { isConfigured } from '../data/config';
import { api, skipSegments, tmdb } from '../data/lt';
import { resumePosition } from '../data/watchWith';
import { DEMO_BLOCKED_MSG, isDemo } from '../data/demo';
import { demoFilmFor } from '../data/demoMedia';
import { getHideSpoilers, getVideoLang } from '../data/prefs';
import { resolveImdbId } from '../data/imdbResolve';
import { episodeIds } from '../data/series';
import { userStore } from '../data/userStore';
import { addonProgressKey, addonOf, addonResumeSource } from './addonRequest';
import { getAddonProgress } from '../data/addonUserStore';
import { IMG } from '../ui/constants';
import { state as appState } from '../ui/state';
import { applyFillers, isAired, isPlayable, localDay, markParts, nextPart, normalizeCanonical } from './episodes';
import { TrackApplier } from './trackApply';
import { resumeDecision } from './progress';
import { setOwnSegments, setRemoteSegments } from './sessionMarkers';
import { loadOwnMarks, ownMarksKey } from './ownMarks';
import { readSubStyle } from './subs';
import { parseProbe } from './tracks';
import { nextPhase } from './phase';
import { loadContextOf } from './loadContext';
import { partyBridge } from '../party/bridge';
import { setPresenceMedia } from '../data/presenceV2';
import { markAllowed, streamEpisode } from './sessionActions';
import { teardown } from './sessionClose';
import { syncNative } from './sessionNative';
import { playView } from './sessionPlay';
import { presenceMediaOf, startNotes, startSocialPlayback } from './sessionSocial';
import { S, hasEpisodesPanel, headingFor, nextRef, notesAllowed } from './sessionState';
import { memoryWatch, stopTicks, syncTicks } from './sessionTick';
import { ensureUI, resetMini } from './sessionUi';
import * as playerState from './playerState';
import { t, tn } from '../i18n';
import type { SourceRequest } from '../sources/load';
import type { AddonPlayback } from './addonRequest';
import type { SourceView } from '../sources/info';
import type { MediaInfo } from '../data/presenceV2';
import type { SeasonInfo } from './episodes';
import type { PlayerSession, PlayerUI } from './sessionTypes';

/** Options d'ouverture et de reprise (session.ts, actions du lecteur). */
interface OpenOpts { opener?: Element | null; notice?: string; resume?: string; startAt?: unknown }
/** Fiche du titre ouverte dans l'app (ui/state.ts), si c'est celle qu'on lit. */
type AppModel = NonNullable<PlayerSession['model']> & { seasons?: Array<{ season_number: number; episode_count?: number }> };
/** Épisode d'une saison TMDB (champs lus). */
interface TmdbEpisode { episode_number: number; name?: string; runtime?: number; overview?: string; still_path?: string; air_date?: string }
/** Interface du lecteur : créée par ensureUI à l'ouverture. */
const ui = (): PlayerUI => S.ui as PlayerUI;
/** Session en cours : ces fonctions ne servent que session ouverte. */
const cur = (): PlayerSession => S.P as PlayerSession;


// ---------- Ouverture ----------

/** Crée la session et ouvre le lecteur tout de suite, sans source : l'écran de chargement prend le relais. */
export async function initSession(request: SourceRequest & { addon?: Partial<AddonPlayback> | null }, views: SourceView[], view: SourceView | null, opts: OpenOpts = {}): Promise<PlayerSession> {
  if (isDemo() && !demoFilmFor(request.key)) throw new Error(DEMO_BLOCKED_MSG); // mode démo : films libres de la démo seulement
  // Prévient l'interface (bandes-annonces YouTube en fond / aperçu TV) de libérer immédiatement son iframe avant la lecture.
  try { globalThis.window?.dispatchEvent?.(new CustomEvent('ls-player-starting')); } catch { /* hors navigateur */ }
  ensureUI();
  ui().syncFeedback();
  ui().closeMark(false);
  resetMini();
  if (S.P) await teardown(true);
  const token = Symbol('session');
  const p = {
    token, req: request, views, ranked: [...views], cur: { season: request.season, episode: request.episode },
    view, tried: new Set(), attempts: 0, engine: S.html, choice: null, probe: null, probeTracks: parseProbe(null), mediaUrl: '',
    segments: [], remoteSegments: [], fileSegments: [], markersFor: '', nextDismissed: false, lastSave: 0, watchedMarked: false, finished: false,
    subs: {
      external: [], loadedFor: null, loading: false, loadSeq: 0, selectedId: null, secondaryId: null, cues2: [], native2: false, shift2: 0, swapped: false, cues: [], offset: 0, rate: 1, rateId: 'none', shift: 0, rateHint: '',
      style: readSubStyle(), native: false, nativeCues: [], styleOpen: false, sync: { state: 'idle', message: '' }, syncKey: '',
    },
    defaultsDone: false, applier: new TrackApplier(), autoToast: false, autoAppliedAt: 0, seasons: [], episodes: new Map(), opener: opts.opener || document.activeElement, failing: false,
    notice: opts.notice || '', forceHls: false, startedAt: 0, resumeTimer: null, imdb: addonOf(request) ? '' : request.imdb || '', addon: addonOf(request), epQuery: '', epSearchOpen: false, canonical: false, pickMine: false,
    aspect: 'contain', local: null, localFailed: false,
    skipPoll: { analyzing: false, polls: 0, lastAt: 0 }, analyzed: false,
  } as unknown as PlayerSession;
  S.P = p;
  const meta = appState.byKey.get(request.key) || {};
  const appModel = (appState as { model?: AppModel | null }).model;
  const model = appModel && appModel.key === request.key ? appModel : null;
  p.model = model;
  p.meta = {
    poster: meta.posterPath || (model && model.posterPath) || '', backdrop: meta.backdropPath || (model && model.backdropPath) || '', title: request.name || meta.name || '',
    logo: (model && model.logo) || '', overview: (model && model.overview) || meta.overview || '',
  };
  startNotes(p);
  // Présence (titre regardé) et bulle des messages : ni l'une ni l'autre pour un profil enfant ou hors mode serveur.
  const social = notesAllowed() && !p.addon; // titre d'addon : ni présence, ni bulles, ni salon (ils exigent un id TMDB)
  setPresenceMedia(social ? presenceMediaOf(p) as MediaInfo | null : null);
  if (social && S.bubble) S.bubble.start();
  startSocialPlayback(S.P, social);
  document.body.classList.add('modal-open', 'lp-open');
  p.phase = nextPhase('ready', 'open');
  ui().setPhase(p.phase);
  ui().root.classList.toggle('is-searching', !view);
  ui().root.classList.remove('is-mpv', 'is-video');
  ui().setMiniAvailable(true);
  ui().video.hidden = false;
  ui().video.style.objectFit = 'contain';
  ui().setHeading(...headingFor(p));
  ui().setSeries(hasEpisodesPanel(p), false);
  ui().setError(null);
  ui().setResume(null);
  ui().setSkip(null);
  ui().setNextCard(null);
  ui().setEndRow(false);
  ui().setCue('', p.subs.style);
  ui().show();
  playerState.set({ open: true, mini: false }); // après show() : le fondu d'ouverture retarde lp-covered
  ui().focusFirst();
  ui().setPartyAvailable(partyBridge.available() && !p.addon);
  stopTicks();
  memoryWatch.reset();
  syncTicks(); // boucles d'interface (250 ms) et lente (1 s), arrêtées en pause ou onglet caché
  loadSideData(token);
  updatePauseScreen();
  updateLoadContext();
  if (request.type === 'tv') ensureEpisodes(request.season);
  return p;
}

/** Données du chargeur : logo, fond, épisode, étapes (sources trouvées → choix → lien → première image) et ligne de source. */
export function loaderExtra(step: number, over: Record<string, unknown> = {}) {
  const p = cur();
  const found = p.views.length;
  return {
    logo: p.meta.logo, backdrop: p.meta.backdrop ? IMG('w1280', p.meta.backdrop) : '', episode: headingFor(p)[1], cancel: true,
    steps: [found ? tn(found, '{n} source', '{n} sources') : t('Sources'), t('Meilleure source'), t('Lien'), t('Première image')],
    step, ...over,
  };
}

/** Position de départ demandée : un nombre, ou le relevé d'un ami estimé à l'instant présent (« Regarder avec lui »). */
function seekPositionOf(start: unknown): number | null {
  if (typeof start === 'number') return start;
  return start && typeof start === 'object' ? resumePosition(start as Parameters<typeof resumePosition>[0], Date.now()) : null;
}

/** Progression enregistrée du titre en cours : stockage des addons (`addonUserStore`) pour un titre d'addon, `userStore` sinon. */
function savedProgressOf(p: PlayerSession) {
  if (p.addon) return addonResumeSource(getAddonProgress(addonProgressKey(p.addon)), p.cur);
  return userStore.getProgress(p.req.key, p.req.season ?? undefined, p.req.episode ?? undefined);
}

/** Poursuit la session avec la source choisie : reprise éventuelle puis lecture. */
export function continueWith(view: SourceView, opts: OpenOpts = {}) {
  const p = cur();
  p.view = view;
  p.notice = opts.notice || p.notice;
  ui().root.classList.remove('is-searching');
  const saved = savedProgressOf(p);
  const rd = resumeDecision(saved);
  const mode = opts.resume || 'ask';
  const at = seekPositionOf(typeof opts.startAt === 'number' ? opts.startAt : p.seekStart);
  p.seekStart = null; // appliquée une seule fois : une reprise ultérieure suit la progression, pas l'ancienne demande
  if (typeof at === 'number') return playView(view, at);
  if (rd.prompt && mode === 'ask') {
    ui().setLoading(null);
    ui().setResume(rd.position);
    p.resumeTimer = setTimeout(() => chooseResume(true), 12_000);
    return undefined;
  }
  return playView(view, rd.prompt && mode === 'auto' ? rd.position : 0);
}

export function chooseResume(resume: boolean): void {
  if (!S.P || !S.P.resumeTimer) return;
  clearTimeout(S.P.resumeTimer);
  S.P.resumeTimer = null;
  const saved = savedProgressOf(S.P);
  const rd = resumeDecision(saved);
  ui().setResume(null);
  playView(S.P.view as SourceView, resume ? rd.position : 0);
}

/** Données annexes chargées en parallèle : segments de saut, saisons. */
function loadSideData(token: symbol): void {
  const p = cur(); // appelée juste après la création de la session
  const alive = () => S.P && S.P.token === token;
  // Titre d'addon : ni IMDb ni segments de saut (lastAddon les indexe par IMDb) ; les épisodes viennent de la fiche de l'addon.
  if (p.addon) { ui().setSeries(hasEpisodesPanel(p), !!nextRef()); return; }
  (async () => {
    try {
      if (!p.imdb) p.imdb = (await resolveImdbId(p.req.type, p.req.id)).imdb || '';
      if (alive()) ui().setMarkAvailable(markAllowed(p));
      if (p.imdb && isConfigured()) {
        // Série : segments indexés en numérotation IMDb (celle des sources), pas en numérotation d'affichage (anime MAL).
        if (p.req.type === 'tv') {
          const ids = await episodeIds(p.req, p.imdb);
          if (!p.req.streamId) p.req.streamId = ids.streamId;
          p.streamEp = { of: (p.req.season ?? 1) + ':' + (p.req.episode ?? 1), season: ids.season, episode: ids.episode };
        }
        const ep = streamEpisode(p);
        // Repères posés à la main sur cet appareil : appliqués tout de suite, avant la réponse de lastAddon.
        if (alive()) setOwnSegments(p, loadOwnMarks(ownMarksKey(p.imdb, ep.season, ep.episode)));
        const r = await skipSegments(p.req.type === 'tv' ? 'series' : 'movie', p.imdb, ep.season, ep.episode);
        if (alive()) {
          setRemoteSegments(p, r);
          p.skipPoll = { analyzing: !!r && r.analyzing === true, polls: 0, lastAt: Date.now() };
        }
      }
    } catch (_) { /* pas de segments : aucun bouton de saut */ }
  })();
  if (p.req.type === 'tv') loadSeasons().then(() => { if (alive()) { ui().setSeries(true, !!nextRef()); syncNative(); } });
}

/** Saisons : réponse canonique de lastAddon (TVDB / groupes TMDB), sinon saisons TMDB. */
async function loadSeasons() {
  const p = S.P;
  if (!p || p.addon || p.seasons.length) return;
  try {
    const c = normalizeCanonical(await api('series/' + p.req.id + '/episodes', { language: getVideoLang().tag }));
    if (c && S.P === p) { p.seasons = c.seasons; p.episodes = c.episodes; p.canonical = true; loadFillers(p); return; }
  } catch (_) { /* repli TMDB */ }
  const m = p.model;
  let list = m && Array.isArray((m as AppModel).seasons) ? (m as AppModel).seasons : null;
  if (!list) {
    try { const d = await tmdb('tv/' + p.req.id); list = d && d.seasons; } catch (_) { list = null; }
  }
  if (S.P !== p) return;
  p.seasons = ((list || []) as NonNullable<AppModel['seasons']>).map((s): SeasonInfo => ({ season: s.season_number, count: s.episode_count || 0 })).filter((s) => s.season > 0 && s.count > 0);
}

/** Épisodes filler et récap d'un anime (lastAddon, d'après MyAnimeList), en arrière-plan : badge et saut optionnel. */
function loadFillers(p: PlayerSession): void {
  api('series/' + p.req.id + '/fillers', { language: getVideoLang().tag })
    .then((r) => { if (S.P === p) { applyFillers(p.episodes, r); ui().refreshPanel(); } })
    .catch(() => { /* pas de données filler : aucun badge */ });
}

export async function ensureEpisodes(season?: number | null, reveal?: boolean): Promise<void> {
  const p = S.P;
  if (!p || p.addon || p.req.type !== 'tv') return; // titre d'addon : pas de TMDB, pas de liste d'épisodes
  // « Chargement… » dès l'ouverture, y compris pendant la liste canonique des saisons.
  if (!p.seasons.length) { p.episodesLoading = true; p.episodesError = false; ui().refreshPanel(); }
  await loadSeasons();
  if (S.P !== p) return;
  const s = season ?? p.cur.season ?? 1;
  p.panelSeason = s;
  if (!p.episodes.has(s)) {
    p.episodesLoading = true;
    p.episodesError = false;
    ui().refreshPanel();
    try {
      const d = await tmdb('tv/' + p.req.id + '/season/' + s);
      if (S.P !== p) return;
      const today = localDay(new Date());
      p.episodes.set(s, markParts((d.episodes || []).map((e: TmdbEpisode) => ({
        episode: e.episode_number, name: e.name || '', runtime: e.runtime || null, overview: e.overview || '', still: IMG('w300', e.still_path),
        airDate: e.air_date || '', aired: isAired(e.air_date || '', today), playable: isPlayable(e.air_date || '', today),
      }))));
    } catch (_) { if (S.P === p) p.episodesError = true; } // pas mis en cache : rouvrir le panneau réessaie
    if (S.P === p) p.episodesLoading = false;
  } else p.episodesLoading = false;
  if (S.P !== p) return;
  ui().setHeading(...headingFor(p));
  updatePauseScreen();
  updateLoadContext();
  ui().refreshPanel();
  syncNative();
  if (reveal) ui().revealEpisode(s === p.cur.season ? p.cur.episode : 0);
}

/** Écran de chargement : de quoi lire pendant la préparation (Précédemment ou résumé, casting), voir loadContext.ts. */
function updateLoadContext() {
  const p = S.P;
  if (!p) return;
  ui().setLoadContext(loadContextOf({
    type: p.req.type, season: p.cur.season, episode: p.cur.episode, episodes: p.episodes.get(p.cur.season as number),
    overview: p.meta.overview, hideSpoilers: getHideSpoilers(), cast: p.model ? p.model.cast : undefined, imgOf: (path) => IMG('w185', path),
    labels: { previously: (n) => t('Précédemment · É{n}', { n }), episode: t('Cet épisode'), film: t('Résumé') },
  }));
}

/** Écran de pause : « Vous regardez… avec le résumé de l'épisode (ou du film). */
function updatePauseScreen() {
  const p = S.P;
  if (!p) return;
  const eps = p.episodes.get(p.cur.season as number);
  const ep = eps && eps.find((e) => e.episode === p.cur.episode);
  const [title, sub] = headingFor(p);
  ui().setPauseScreen({ title, logo: p.meta.logo, episode: sub, synopsis: (ep && ep.overview) || p.meta.overview || '', backdrop: p.meta.backdrop ? IMG('w1280', p.meta.backdrop) : '' });
}

/** `nx` est la partie suivante de l'émission en cours (« Partie 1/2 » → « Partie 2/2 »). */
export function continuesPart(p: PlayerSession, nx: { season: number; episode: number }): boolean {
  const next = nx.season === p.cur.season ? nextPart(p.episodes.get(nx.season), p.cur.episode as number) : null;
  return !!next && next.episode === nx.episode;
}
