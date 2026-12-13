/* Boucle périodique de la lecture : interface, sous-titres, blocage, saut, carte suivante, progression. */
import { chaptersTick } from './chapterHub';
import { isConfigured } from '../data/config';
import { postLt, skipSegments } from '../data/lt';
import { clipStep } from '../data/watchWith';
import { getSkipPref } from '../data/prefs';
import { userStore } from '../data/userStore';
import { addonProgressKey } from './addonRequest';
import { saveAddonProgress } from '../data/addonUserStore';
import { IMG } from '../ui/constants';
import { showRatePrompt } from '../ui/rate';
import { state as appState } from '../ui/state.js';
import { onWatched, watchedPlan } from '../downloads/afterWatch';
import { autoNextEpisode, nextCardLabels } from './episodes';
import { attemptsAfterStable } from './failover';
import { isOfflineView } from './offlinePlay';
import { durationTick } from './durationCheck';
import { isWatched, shouldSave } from './progress';
import { prelaunch } from './prelaunch';
import { activeSkip, analyzeUrl, autoSkipEnabled, chapterMarks, movieEndRow, nextEpisodeCard, realCreditsStart, shouldRepoll, validAnalyzeDuration } from './skip';
import { clockAt, isLate, playerEndsAt } from '../data/endTime';
import { serverBase } from './server';
import { maybeLoadFileMarkers, setRemoteSegments } from './sessionMarkers';
import { canLeaveLoading, nextPhase } from './phase';
import { MEMORY_EVERY_TICKS, MemoryWatch, memorySnapshot } from './memoryProbe';
import { createCueView } from './cueView';
import { createTickLoop, tickPlan } from './tickLoop';
import { partyBridge } from '../party/bridge';
import { presenceTick } from '../data/presenceV2';
import { playEpisode, submitTarget } from './sessionActions';
import { closePlayer } from './sessionClose';
import { failover } from './sessionFailover';
import { continuesPart, ensureEpisodes } from './sessionOpen';
import { reopenTick } from './sessionReopen';
import { friendChipTick, notesTick, partyAdapter, refreshNoteMarkers, refreshShareButton, socialTick } from './sessionSocial';
import { S, AUTOSYNC_TARGET, miniState, nextRef } from './sessionState';
import { finishAutoSync, mpvSubTexts } from './sessionTracks';
import { syncNative } from './sessionNative';
import { karaokeTick, karaokeNudge, stopKaraoke } from './sessionKaraoke';
import { sensitiveTick, stopSensitive } from './sessionSensitive';
import { t as tr } from '../i18n';
import type { SessionAdapter } from '../party/bridge';
import type { EpisodeInfo } from './episodes';
import type { SourceView } from '../sources/info';
import type { Phase } from './phase';
import type { StallWatch } from './failover';
import type { PlayerEngine, PlayerSession, PlayerUI } from './sessionTypes';
import { unlockFeature } from '../data/features';

/** Relevé du moteur (position, durée, pause…). */
type EngineSnapshot = ReturnType<PlayerEngine['state']>;
/** Lecture en cours : moteur et source présents (vérifié par l'appelant). */
type Playing = PlayerSession & { engine: PlayerEngine };
/** Interface du lecteur : les relevés ne tournent que lecteur ouvert. */
const ui = (): PlayerUI => S.ui as PlayerUI;
/** Session vue par le salon ; null pour un titre d'addon (le salon l'ignore). */
const adapterOf = (p: PlayerSession): SessionAdapter => partyAdapter(p) as SessionAdapter;


export function onEnded() {
  const p = S.P;
  if (!p || p.finished) return;
  // Fausse vidéo du débrideur finie avant d'être jugée (moins de quelques secondes) : autre copie, ni « vu » ni épisode suivant.
  let bogus = false;
  if (p.engine) durationTick(p, { ...p.engine.state(), ended: true }, (reason) => { bogus = true; failover(reason); });
  if (bogus) return;
  saveProgress(true);
  markWatched();
  if (partyBridge.guestLocked()) return; // en salon, c'est l'hôte qui passe à l'épisode suivant
  const nx = autoNextEpisode(nextRef(), p.episodes, getSkipPref('filler')); // jamais vers un épisode pas encore diffusé : lancement manuel
  // Fin d'une partie d'émission : la suite enchaîne même sans le réglage « épisode suivant », sauf si la carte a été refusée.
  const part = nx && !miniState.mini && continuesPart(p, nx) && !p.nextDismissed;
  // Tard le soir (LAST-1703) : pas d'enchaînement sans « On continue », la lecture s'arrête à la fin de l'épisode.
  if (nx && (getSkipPref('nextEpisode') || part) && !p.lateAsk) { playEpisode(nx.season, nx.episode); return; }
  p.finished = true;
  const key = p.req.key;
  closePlayer();
  // Titre d'addon : pas de demande de note (sa clé « addon:<type>:<id> » n'est pas un id TMDB, rate.js ne sait pas la lire).
  if (!p.addon) setTimeout(() => showRatePrompt(key), 600);
}

// ---------- Boucle périodique ----------

/**
 * Fin d'un extrait partagé : met la lecture en pause une seule fois à `p.stopAt`. L'extrait n'est « armé » qu'une fois la
 * lecture arrivée au début ; un retour en arrière avant le début, ou un salon (watch party), l'annule. Un autre titre ouvre
 * une autre session, donc sans arrêt.
 */
function clipTick(p: Playing, st: EngineSnapshot): void {
  if (p.stopAt === undefined) return;
  if (partyBridge.isActive()) { p.stopAt = undefined; return; }
  // Scène culte : une fois, recalage du moment sur les sous-titres de la copie lue (module chargé à la demande).
  if (!p.sceneRefined && p.launchOpts && p.launchOpts.scene) { p.sceneRefined = true; void import('./sessionDialog').then((m) => m.refineScene(p)).catch(() => undefined); }
  const step = clipStep({ from: p.stopFrom as number, stopAt: p.stopAt, armed: p.clipArmed as boolean }, st.time);
  p.clipArmed = step.armed;
  if (step.action === 'cancel') { p.stopAt = undefined; return; }
  if (step.action === 'wait') return;
  p.stopAt = undefined;
  try { p.engine.pause(); } catch (_) { /* ignoré */ }
  // Scène culte (LAST-1728) : message propre à la scène (la lecture reprend avec Lecture, juste après elle).
  const label = p.launchOpts && typeof p.launchOpts.stopLabel === 'string' ? p.launchOpts.stopLabel : '';
  ui().toast(label || tr('Fin de l’extrait'), label ? 6000 : 3000);
}
export const memoryWatch = new MemoryWatch();
/** memoryProbe compte des relevés de 100 ms ; la boucle lente en fait un par seconde. */
const MEMORY_EVERY_SLOW_TICKS = Math.round(MEMORY_EVERY_TICKS / 10);
const cueView = createCueView();
let fastN = 0;
let slowN = 0;

/** Journal de debug (console.debug, repris par Sentry en fil d'Ariane) : tas JS et collections du lecteur, toutes les 5 min de lecture. */
function logMemory(p: PlayerSession): void {
  const s = p.subs;
  const snap = memorySnapshot({
    thumbFrames: S.thumbs ? S.thumbs.cache.size : 0, thumbVideo: S.thumbs && S.thumbs.video ? 1 : 0,
    feedImages: (S.feed ? S.feed.cached : 0) + (S.rangeFeed ? S.rangeFeed.cached : 0), notes: p.notes ? p.notes.list.length : 0, cues: s.cues.length + s.cues2.length,
  });
  const growth = memoryWatch.growthMb(snap);
  if (memoryWatch.suspicious(snap)) console.warn('[player] mémoire : le tas a grossi de ' + growth + ' Mo depuis le début de la lecture', snap);
  else console.debug('[player] mémoire', snap, growth === null ? '' : '(+' + growth + ' Mo)');
}

/** Contexte de la cadence : session ouverte, onglet caché, lecture en pause, premier affichage passé, moteur, salon. */
function tickContext() {
  const p = S.P;
  let paused = false;
  if (p && p.engine && p.view) { try { paused = !!p.engine.state().paused; } catch (_) { paused = false; } }
  return {
    open: !!p, hidden: document.hidden, paused, settled: !!p && p.phase !== 'loading', kind: p && p.engine ? p.engine.kind : '', party: partyBridge.isActive(),
  };
}

/** Sous-titre seul : rafraîchi tout de suite quand la boucle d'interface dort (saut en pause, piste choisie, style changé). */
function refreshCue() {
  const p = S.P;
  if (!p || !p.engine || !p.view) return;
  p.subs.mpvText = mpvSubTexts(p) as readonly [string, string] | null;
  cueView.render(p.subs, p.engine.kind, p.engine.state().time, (html, style, html2) => ui().setCue(html, style, html2));
  karaokeNudge();
}

const loop = createTickLoop({
  plan: () => tickPlan(tickContext()),
  fast: fastTick,
  slow: slowTick,
  nudge: refreshCue,
  // Après un sommeil, la position n'a pas bougé « depuis longtemps » : sans cela, la reprise passerait pour un blocage.
  wake: () => { if (S.P && S.P.watch) S.P.watch.reset(Date.now()); },
});

/** Aligne les boucles sur l'état de la lecture : à appeler à l'ouverture, au play / pause, au retour de l'onglet, au changement de moteur. */
export const syncTicks = () => loop.sync();
/** Arrête les boucles (fermeture de la session ou ouverture de la suivante). */
export function stopTicks() {
  loop.stop();
  fastN = 0;
  slowN = 0;
  cueView.forget();
  stopKaraoke();
  stopSensitive();
}
/** Affichage à jour sans attendre la boucle d'interface (arrêtée en pause) : sous-titre après un saut, un choix de piste ou de style. */
export const nudgeTick = () => loop.nudge();
/** Les boucles dorment, mais la lecture continue (onglet caché) : pas de relevé de progression sans elles. */
export const ticksAsleep = () => !!S.P && !loop.running().slow;

/** Relevé de l'interface (250 ms) : extrait partagé, notes, sous-titres, barre de lecture. */
function fastTick() {
  const p = S.P;
  if (!p || !p.engine || !p.view) return;
  const st = p.engine.state();
  fastN += 1;
  clipTick(p as Playing, st);
  notesTick(p, st);
  socialTick(p, st);
  partyBridge.tick(adapterOf(p)); // 250 ms ; le contrôleur limite lui-même suivi et sauts à 500 ms
  const s = p.subs;
  if (s.native && p.engine.kind === 'html' && fastN % 2 === 0) s.nativeCues = p.engine.nativeCues(); // 500 ms
  s.mpvText = mpvSubTexts(p) as readonly [string, string] | null;
  cueView.render(s, p.engine.kind, st.time, (html, style, html2) => ui().setCue(html, style, html2));
  karaokeTick(p, st);
  refreshUI(st);
}

/** Relevé lent (1 s) : présence, salon, puce « ami », blocage, saut, carte suivante, progression. */
function slowTick() {
  const p = S.P;
  if (!p || !p.engine || !p.view) return;
  const st = p.engine.state();
  slowN += 1;
  if (slowN % MEMORY_EVERY_SLOW_TICKS === 0) logMemory(p);
  friendChipTick(p, st);
  presenceTick(st);
  sensitiveTick(p, st); // floutage des scènes sensibles (LAST-1736), si le profil l'a activé
  // Bouton « Partager » du clip (LAST-1725) : relu à chaque source chargée, une fois la durée connue.
  if (p.shareFor !== p.mediaUrl && st.duration > 0) { p.shareFor = p.mediaUrl; refreshShareButton(p); }
  if (!loop.running().fast) partyBridge.tick(adapterOf(p)); // boucle d'interface arrêtée (pause, salon) : c'est la lente qui suit le salon
  const s = p.subs;
  // Pendant une réouverture (LAST-507), le blocage n'est pas évalué : la pause de rechargement n'est pas une panne.
  // Préparation d'une autre source (`reloading`) : l'ancien moteur et sa surveillance ne disent plus rien de la nouvelle ; la course
  // a ses propres délais, puis StallWatch repart avec le nouveau moteur (startPlan).
  if (p.choice && !p.failing && !p.resumeTimer && !p.reopening && !p.reloading) {
    const now = Date.now();
    const verdict = (p.watch as StallWatch).tick(now, st.time, st.paused || st.ended || st.seeking, st.cacheTime ?? null);
    // Lecture stable depuis 2 min : les essais repartent, sinon des micro-coupures espacées épuisent MAX_ATTEMPTS (LAST-186).
    const forgiven = attemptsAfterStable(p.attempts, p.view.index, (p.watch as StallWatch).stableFor(now));
    if (forgiven) Object.assign(p, forgiven);
    if (verdict === 'stalled') failover(tr('La lecture est bloquée'));
    else if (verdict === 'startup-timeout') failover(tr('La source met trop de temps à démarrer'));
  }
  durationTick(p, st, failover); // fausse vidéo du débrideur (« plus prête ») : durée incohérente, autre copie
  reopenTick(p, st); // lien débrideur lent : réouverture de la connexion (LAST-507)
  if (s.sync.state === 'collecting') {
    const secs = (s.sync.probe as { seconds(): number }).seconds();
    if (secs >= AUTOSYNC_TARGET) finishAutoSync(); else ui().refreshPanel();
  }
  ui().setEndsAt(miniState.mini ? '' : endsLabel(p, st)); // aussi en pause : l'heure de fin avance avec l'horloge
  if (st.duration > 0 && !p.reloading) {
    const seg = activeSkip(p.segments, st.time);
    if (seg && autoSkipEnabled(seg.kind, getSkipPref, seg.inferred, seg.confidence) && p.skipped !== seg.start && p.undone !== seg.start) {
      p.skipped = seg.start;
      unlockFeature('passer-intro');
      p.engine.seek(seg.end);
      (p.watch as StallWatch).reset(Date.now());
      ui().toast((seg.kind === 'intro' ? tr('Intro passée') : tr('Récap passé')), 3000, { label: tr('Annuler'), run: () => { p.undone = seg.start; (p.engine as PlayerEngine).seek(seg.start); } });
    }
    // Mini-lecteur : ni pastille de saut ni carte (le saut automatique, s'il est activé, reste actif plus haut).
    const mini = miniState.mini;
    ui().setSkip(!mini && seg && p.skipped !== seg.start ? seg : null);
    const nx = autoNextEpisode(nextRef(), p.episodes, getSkipPref('filler')); // épisode non diffusé : ni carte ni enchaînement automatique
    const part = !!nx && continuesPart(p, nx);
    const card = nextEpisodeCard(p.segments, st.time, st.duration, !!nx, getSkipPref('nextEpisode') || (part && !mini));
    if (card.show && !p.nextDismissed && nx) {
      const ep = p.episodes.get(nx.season);
      const info = ep && ep.find((e) => e.episode === nx.episode);
      const name = info && (info.part ? info.part.title : info.name);
      const bg = p.meta.backdrop ? IMG('w780', p.meta.backdrop) : p.meta.poster ? IMG('w342', p.meta.poster) : '';
      const late = lateReminder(p, st, info);
      if (!mini) {
        ui().setNextCard({
          title: 'S' + nx.season + ':É' + nx.episode + (name ? ' « ' + name + ' »' : ''), still: (info && info.still) || bg, countdown: late ? null : card.countdown, ratio: card.ratio,
          // Suite directe d'une émission : on le dit, pour que la fin de la partie 1 ne passe pas pour un épisode coupé.
          ...nextCardLabels(part, info),
          ...(late ? { kicker: late.kicker, note: late.note, playLabel: tr('On continue'), late: true } : {}),
        });
      }
      if (!ep && !p.episodesLoading && !p.episodesError) ensureEpisodes(nx.season); // une demande à la fois : pas une par seconde
      prelaunchNext(p, nx, info);
      if (card.countdown === 0 && !late && !p.autoNexting && !partyBridge.guestLocked()) { p.autoNexting = true; playEpisode(nx.season, nx.episode); }
    } else { ui().setNextCard(null); if (p.lateAsk) setLateNote(p, null); }
    ui().setEndRow(!mini && p.req.type === 'movie' && !p.endDismissed && movieEndRow(p.segments, st.time, st.duration));
    if (!st.paused) saveProgress(false, st);
    maybeAnalyze(st);
    maybeRepoll(st);
    maybeLoadFileMarkers(st);
    chaptersTick(p, st);
    if (!p.watchedMarked && isWatched(st.time, st.duration)) markWatched();
  }
}

/** Une fois par épisode, lastAddon reçoit le lien lu pour analyser l'épisode (intro, générique). Les erreurs sont ignorées. */
function maybeAnalyze(st: EngineSnapshot): void {
  const p = S.P as Playing & { view: SourceView };
  if (p.analyzed || p.addon || isOfflineView(p.view) || !p.imdb || !isConfigured() || st.time < 3 || !validAnalyzeDuration(st.duration)) return;
  const played = typeof p.view.stream.url === 'string' && /^https?:/i.test(p.view.stream.url) ? p.view.stream.url : p.mediaUrl;
  const url = analyzeUrl(played, serverBase()) || analyzeUrl(p.mediaUrl, serverBase());
  p.analyzed = true;
  if (!url) return;
  const tgt = submitTarget();
  postLt('skip/analyze', { ...tgt, mediaUrl: url, duration: Math.round(st.duration) }).catch(() => undefined);
}

/** Pendant que lastAddon analyse, on redemande les segments (30 s, 10 fois au plus) et les boutons se mettent à jour. */
function maybeRepoll(st: EngineSnapshot): void {
  const p = S.P as PlayerSession;
  const sp = p.skipPoll;
  if (!shouldRepoll({ analyzing: sp.analyzing, polls: sp.polls, lastAt: sp.lastAt, now: Date.now(), playing: !st.paused })) return;
  sp.polls += 1;
  sp.lastAt = Date.now();
  const t = submitTarget();
  skipSegments(t.type as 'movie' | 'series', t.imdbId, t.season, t.episode).then((r) => {
    if (S.P !== p) return;
    setRemoteSegments(p, r);
    sp.analyzing = !!r && r.analyzing === true;
  }).catch(() => undefined);
}

export function refreshUI(st?: EngineSnapshot): void {
  if (!S.P || !S.P.engine || !S.P.view) return;
  const s = st || S.P.engine.state();
  // Première image prête : le chargeur s'efface en fondu, puis les contrôles apparaissent (et se masquent seuls après 3 s).
  const gate = { phase: S.P.phase as Phase, reloading: !!S.P.reloading, resumePrompt: !!S.P.resumeTimer, panelOpen: !!ui().panel, failing: !!S.P.failing };
  if (canLeaveLoading(gate, s)) {
    S.P.phase = nextPhase(S.P.phase as Phase, 'media');
    ui().setLoading(null);
    ui().setPhase(S.P.phase);
    syncTicks(); // démarrage passé : une lecture en pause n'a plus besoin des boucles
  }
  ui().update(S.shell ? { ...s, fullscreen: S.shellFullscreen } : s, chapterMarks(S.P.segments, s.duration));
  ui().setEndsAt(miniState.mini ? '' : endsLabel(S.P, s));
  if (S.P.notes) refreshNoteMarkers(S.P.notes, s.duration);
}

// ---------- Progression ----------

export function saveProgress(force: boolean, st?: Pick<EngineSnapshot, 'time' | 'duration'>): void {
  const p = S.P;
  if (!p || !p.engine || !p.view) return;
  // Diffusion Chromecast : la position est celle du téléviseur, la lecture locale est en pause (sessionCast).
  const s = st || (p.casting && p.casting.progress.last()) || p.engine.state();
  if (!shouldSave(Date.now(), p.lastSave, force, s.duration) || s.time <= 1) return;
  p.lastSave = Date.now();
  p.lastSavePos = s.time;
  if (p.addon) {
    // Titre d'addon : stockage séparé, jamais dans PROGRESS_KEY (clé numérique TMDB, découpée sur « : » par ui/continue.js).
    const episode = p.cur.season != null && p.cur.episode != null ? { season: p.cur.season, episode: p.cur.episode } : undefined;
    saveAddonProgress(addonProgressKey(p.addon), { t: s.time, d: s.duration, at: Date.now(), ...(episode ? { episode } : {}) });
    return;
  }
  const it = appState.byKey.get(p.req.key) || {};
  userStore.setProgress({
    key: p.req.key, type: p.req.type, id: Number(p.req.id), title: p.meta.title || it.name || '', poster: p.meta.poster || it.posterPath || '',
    backdrop: p.meta.backdrop || it.backdropPath || '', season: p.cur.season != null ? p.cur.season : undefined, episode: p.cur.episode != null ? p.cur.episode : undefined,
    position: s.time, duration: s.duration,
  });
}

export function markWatched() {
  const p = S.P;
  if (!p || p.watchedMarked) return;
  p.watchedMarked = true;
  if (p.addon) return; // le « vu » du serveur est indexé par id TMDB ; la progression de l'addon suffit
  const refs = p.req.type === 'tv' && p.cur.season != null ? [{ season: p.cur.season, episode: p.cur.episode as number }] : null;
  const key = p.req.key;
  Promise.resolve(userStore.setWatched(key, refs, true)).then(() => {
    if (userStore.inLater(key)) void import('../data/watchLater').then((m) => m.leaveIfWatchedSoon(key));
  }).catch(() => {});
  // Fichier téléchargé : le supprimer pendant qu'on le lit casserait la lecture, on attend la fermeture (teardown).
  const plan = watchedPlan(isOfflineView(p.view), p.req.key, refs?.[0].season, refs?.[0].episode);
  if (plan.later) p.deleteAfterWatch = plan.later;
  else void onWatched(p.req.key, refs?.[0].season, refs?.[0].episode).catch(() => {});
}

// ---------- Heure de fin (LAST-1703) ----------

/** « Fin à 23 h 52 » : fin du fichier, ou début du générique quand il est repéré ; vide pour un direct ou une durée inconnue. */
function endsLabel(p: PlayerSession, st: EngineSnapshot): string {
  const at = playerEndsAt(Date.now(), st.time, st.duration, realCreditsStart(p.segments, st.duration), st.rate || 1);
  return at === null ? '' : tr('Fin à {heure}', { heure: clockAt(at) });
}

/**
 * Rappel discret tard le soir, avant d'enchaîner l'épisode suivant (désactivable : réglage « Rappel tard le soir »).
 * Renvoie { kicker, note } quand il faut demander « On continue ? », sinon null. Le choix « On continue » lance l'épisode
 * tout de suite ; sans réponse, la lecture s'arrête à la fin de l'épisode (voir onEnded).
 */
function lateReminder(p: PlayerSession, st: EngineSnapshot, info: EpisodeInfo | undefined): { kicker: string; note: string } | null {
  if (!getSkipPref('lateNight') || partyBridge.isActive()) { setLateNote(p, null); return null; }
  const now = Date.now();
  const rate = st.rate > 0 ? st.rate : 1;
  const nextSec = info && info.runtime ? info.runtime * 60 : st.duration;
  const nextEnd = now + (Math.max(0, st.duration - st.time) / rate) * 1000 + (nextSec / rate) * 1000;
  if (!isLate(now, nextEnd)) { setLateNote(p, null); return null; }
  const late = {
    kicker: tr('Il est {heure}', { heure: clockAt(now) }),
    note: tr('L’épisode suivant finirait à {heure}. On continue ?', { heure: clockAt(nextEnd) }),
  };
  setLateNote(p, late.kicker + ' · ' + late.note);
  return late;
}

/** Garde le rappel sur la session (onEnded, lecteur natif Android) et le pousse au natif quand le texte change. */
function setLateNote(p: PlayerSession, text: string | null): void {
  const v = text || '';
  p.lateAsk = !!text;
  if ((p.lateNote || '') === v) return;
  p.lateNote = v;
  if (p.engine && p.engine.kind === 'native') syncNative();
}

/**
 * Carte « Épisode suivant » (générique de fin) : l'épisode suivant est préparé pendant qu'elle s'affiche (sources, choix et lien,
 * voir prelaunch.ts), une fois par épisode, pour qu'il démarre sans attente. Titre d'addon : rien (pas de recherche TMDB).
 */
export function prelaunchNext(p: PlayerSession, nx: { season: number; episode: number }, info?: { streamId?: string | null } | null): void {
  const key = nx.season + ':' + nx.episode;
  if (p.addon || p.nextPrelaunched === key) return;
  p.nextPrelaunched = key;
  void prelaunch({ ...p.req, season: nx.season, episode: nx.episode, imdb: p.imdb, streamId: (info && info.streamId) || null, model: p.model });
}
