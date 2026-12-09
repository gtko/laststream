/* Bascule sur une autre copie en cas d'échec : candidats, sources mémorisées en échec, repli local ou flux. */
import { requestKey, webCompatContext } from '../sources/load';
import { failoverCandidates } from '../sources/webCompat';
import { currentOs } from './appDownload';
import { failoverOrder, failoverStatusText, pickRaceCandidate } from './failover';
import { partyBridge } from '../party/bridge';
import { isOfflineView, offlineFailureView } from './offlinePlay';
import { forgetLaunch } from './launchCache';
import { badSources, markBad, sourceKey } from './memory';
import { getDesktopEngine } from '../data/prefs';
import { shouldRetryOnAv, shouldRetryOnLibvlc } from './engine';
import { isNativePlayer } from './native';
import { shellHasLibvlc } from './shell';
import { searchAndPlay, searchInstead } from './session.js';
import { loaderExtra } from './sessionOpen.js';
import { avUsable, playView, releaseLocal } from './sessionPlay.js';
import { S, badKey, MAX_ATTEMPTS, originalLangOf } from './sessionState';
import { languageChanged, partyFallbackNotice, roomLangOf } from '../party/sourceChoice';
import { expandPlayer } from './sessionUi.js';
import { t } from '../i18n';
import type { SourceView } from '../sources/info';
import type { NativeEngine } from './engines.js';
import type { OfflineFailure } from './offlinePlay';
import type { ShellBackend } from './shell';
import type { PlayerEngine, PlayerSession, PlayerUI } from './sessionTypes';

/** Candidat de la course au démarrage : une source, lue directement ou non. */
export interface RaceCandidate { view: SourceView; direct: boolean }
/** Issue de la course : candidats trop lents et candidats en échec. */
interface RaceOutcome { lost: Array<{ candidate: RaceCandidate }>; failures: Array<{ candidate: RaceCandidate; message: string }> }
/** Interface du lecteur : ces fonctions ne servent que lecteur ouvert. */
const ui = (): PlayerUI => S.ui as PlayerUI;
/** Lecteur natif Android : se ferme tout de suite ; les autres moteurs restent en pause. */
function closeIfNative(e: PlayerEngine | null): void {
  if (e && e.kind === 'native') (e as NativeEngine).closeNow();
}
const partyLangOf = (p: PlayerSession): string | null | undefined => (p.launchOpts ? p.launchOpts.partyLang as string | null | undefined : null);


/** Écarte les sources mémorisées comme lentes ou en échec pour ce titre (24 h), sauf s'il n'en reste aucune. */
export function withoutBad(p: PlayerSession, views: SourceView[]): SourceView[] {
  const bad = badSources(badKey(p));
  const good = views.filter((v) => !bad.has(sourceKey(v)));
  return good.length ? good : views;
}

/** Prochain candidat de la course : lecture directe de la même source, sinon la meilleure autre (langue, cache, lecture directe). */
export function nextCandidate(p: PlayerSession, tried: RaceCandidate[]): RaceCandidate | null {
  const first = tried[0] as RaceCandidate; // la course a toujours un premier candidat
  if (p.hint && p.hint.fastDirect && !tried.some((c) => c.direct)) return { view: first.view, direct: true };
  const bad = new Set(badSources(badKey(p)).keys());
  const skip = new Set([...p.tried, ...tried.map((c) => c.view.index)]);
  const v = pickRaceCandidate(fallbackPool(p), first.view, skip, bad, sourceKey);
  if (!v) return null;
  // Salon : une source de repli hors de la langue du salon est annoncée, jamais lue en silence (comme au repli).
  const notice = partyFallbackNotice(v, roomLangOf(partyLangOf(p), originalLangOf(p)));
  if (notice) ui().toast(notice, 5000);
  return { view: v, direct: false };
}

export function recordRace(p: PlayerSession, win: RaceOutcome): void {
  const key = badKey(p);
  win.lost.forEach((f) => markBad(key, sourceKey(f.candidate.view), t('trop lente à démarrer')));
  win.failures.forEach((f) => markBad(key, sourceKey(f.candidate.view), f.message));
}

/** Le fichier téléchargé ne se lit pas : message clair (et proposition d'ouvrir dans l'app, ou de lire en streaming s'il y a du réseau). */
export function localFailure(kind: OfflineFailure, reason?: string): void {
  const p = S.P;
  if (!p || p.localFailed) return;
  p.localFailed = true;
  p.failing = true;
  try { (p.engine as PlayerEngine).pause(); } catch (_) { /* ignoré */ }
  closeIfNative(p.engine);
  expandPlayer();
  ui().setLoading(null);
  const platform = S.shell && S.shell.kind !== 'android' ? 'shell' : isNativePlayer() ? 'android' : 'web';
  const v = offlineFailureView({ kind, reason, platform, os: currentOs(), online: navigator.onLine !== false });
  ui().setError(v.title, v.text, v.actions);
}

/** Abandonne le fichier téléchargé pour chercher une source en streaming (bouton « Lire en streaming » ou « Sources »). */
export function streamInstead(opts: { force?: boolean; picker?: boolean } = { force: true }): void {
  const p = S.P;
  if (!p) return;
  if (navigator.onLine === false) { ui().toast(t('Aucune connexion : seul le fichier téléchargé est disponible'), 4000); return; }
  const at = p.engine ? p.engine.state().time : 0;
  if (p.engine && p.engine.kind === 'native') closeIfNative(p.engine); else if (p.engine) { try { p.engine.destroy(); } catch (_) { /* ignoré */ } }
  releaseLocal(p);
  Object.assign(p, { localFailed: false, failing: false, attempts: 0, tried: new Set(), view: null, views: [], ranked: [], pending: [], seekStart: at > 5 ? at : null, resumeMode: p.resumeMode || 'ask' });
  ui().setError(null);
  ui().root.classList.add('is-searching');
  ui().setLoading(p.meta.title || t('Lecture'), t('Recherche de la meilleure source…'), loaderExtra(0));
  searchAndPlay(p, p.req, opts).catch(() => undefined);
}

/**
 * Mode auto : un échec de mpv avant que la vidéo soit prête (`ready`) relance la même source une seule fois avec libVLC, à la même position.
 * Vrai si la relance a eu lieu (l'échec ne passe alors pas par le repli).
 */
export function retryOnLibvlc(p: PlayerSession | null, engine: PlayerEngine): boolean {
  if (!p || !p.view || isOfflineView(p.view)) return false;
  p.libvlcTried = p.libvlcTried || new Set();
  const key = sourceKey(p.view);
  const retry = shouldRetryOnLibvlc({
    mode: getDesktopEngine(), backend: (p.choice && p.choice.backend) as ShellBackend | undefined, videoReady: !!p.videoReady,
    // Android (LAST-1755) : l'ancien lecteur natif (libVLC) sert de repli à mpv.
    libvlcAvailable: p.choice && p.choice.host === 'android' ? isNativePlayer() : shellHasLibvlc(), alreadyRetried: p.libvlcTried.has(key),
  });
  if (!retry) return false;
  p.libvlcTried.add(key);
  // La relance libVLC n'est pas un nouvel essai de source : playView va compter une tentative, on la rend ici.
  p.attempts = Math.max(0, (p.attempts || 0) - 1);
  const time = engine.state().time;
  playView(p.view, time > 5 ? time : p.startAt || 0, { shellBackend: 'libvlc' });
  return true;
}

/**
 * Web (LAST-1755) : `<video>` refuse le fichier (format ou codec) → la même source repart une fois avec AVPlayer, à la même position.
 * Vrai si la relance a eu lieu.
 */
export function retryOnAv(p: PlayerSession | null, engine: PlayerEngine | null, error: unknown): boolean {
  if (!p || !p.view || !engine || engine.kind !== 'html') return false;
  p.avTried = p.avTried || new Set();
  const key = isOfflineView(p.view) ? 'local' : sourceKey(p.view);
  if (!shouldRetryOnAv({ engine: (p.choice && p.choice.engine) as string | undefined, error: String(error || ''), av: avUsable(), alreadyRetried: p.avTried.has(key) })) return false;
  p.avTried.add(key);
  p.attempts = Math.max(0, (p.attempts || 0) - 1);
  const time = engine.state().time;
  playView(p.view, time > 5 ? time : p.startAt || 0, { avEngine: true, notice: t('Format refusé par le navigateur : décodage par l’app…') });
  return true;
}

/**
 * Repli automatique : la même release chez un autre fournisseur d'abord, puis une copie équivalente, puis la source suivante.
 * En salon, ce participant se déclare non prêt le temps du repli (le salon l'attend selon « attendre les retardataires ») et la
 * source suivante démarre à la position du salon, pas à sa position locale figée par l'échec.
 */
export function failover(reason: string): void {
  const p = S.P;
  if (!p || p.failing) return;
  p.failing = true;
  if (isOfflineView(p.view)) { localFailure(/media-error:[34]\b/.test(reason) ? 'video' : /bloquée|trop de temps/.test(reason) ? 'stalled' : 'error', reason); return; }
  const time = p.engine ? p.engine.state().time : 0;
  const view = p.view as SourceView; // repli : une source était en cours
  const options = failoverOrder(fallbackPool(p), view, p.tried, reason);
  // Une source en échec n'est plus rejouée à la relance ; démarrée depuis la mémoire sans autre choix connu : recherche complète.
  forgetLaunch(requestKey(p.req), sourceKey(view));
  // Position du salon seulement s'il diffuse ce titre et cet épisode (l'épisode suivant n'est annoncé qu'une fois sa source prête).
  const roomAt = partyBridge.roomPosition({ id: p.req.id, season: p.cur ? p.cur.season : null, episode: p.cur ? p.cur.episode : null });
  const resumeAt = roomAt !== null ? roomAt : time > 5 ? time : p.startAt || 0;
  if (p.fromCache && (!options.length || p.attempts >= MAX_ATTEMPTS)) { partyBridge.sourceFailing(); searchInstead(p, resumeAt); return; }
  if (!options.length || p.attempts >= MAX_ATTEMPTS) {
    // Plus rien à essayer : le salon ne doit pas rester retenu par ce participant.
    partyBridge.sourceFailed();
    try { (p.engine as PlayerEngine).pause(); } catch (_) { /* ignoré */ }
    closeIfNative(p.engine);
    expandPlayer();
    ui().setLoading(null);
    ui().setError(t('Lecture impossible'), reason + t('. Aucune autre source à essayer automatiquement.'), [{ act: 'source', label: t('Essayer une autre source') }, { act: 'retry', label: t('Réessayer') }, { act: 'close', label: t('Fermer') }]);
    return;
  }
  const next = options[0] as SourceView; // options non vide ici
  // Salon : une source de repli hors de la langue du salon est annoncée, jamais lue en silence.
  const roomLang = roomLangOf(partyLangOf(p), originalLangOf(p));
  const notice = failoverStatusText(p.view, reason, next, Math.min(p.attempts + 1, MAX_ATTEMPTS), MAX_ATTEMPTS, languageChanged(next, roomLang) ? t('hors langue du salon') : '');
  ui().toast(notice, 6000);
  partyBridge.sourceFailing();
  playView(next, resumeAt, { notice });
}

/**
 * Salon : lecture d'une autre source déjà chargée du titre, à la position courante (choix de l'hôte). `allow` filtre les
 * sources de repli de cette bascule (compatibles avec les invités) : la lecture ne retombe jamais sur une autre.
 */
export function switchToView(view: SourceView | null, allow?: ((v: SourceView) => boolean) | null): boolean {
  const p = S.P;
  if (!p || !p.engine || !p.view || !view || view.index === p.view.index) return false;
  const st = p.engine.state();
  p.attempts = 0;
  p.tried = new Set();
  p.fallbackFilter = typeof allow === 'function' ? allow : null;
  p.partySwitch = true;
  ui().toast(t('Changement de source…'));
  playView(view, Math.max(0, st.time || 0));
  return true;
}

/** Sources pouvant servir au repli : celles qu'autorise la bascule en cours, sinon toutes les sources classées. */
function fallbackPool(p: PlayerSession): SourceView[] {
  const filter = p.fallbackFilter;
  const pool = filter ? p.ranked.filter((v) => filter(v)) : p.ranked;
  // Reprise automatique : comme au premier choix, jamais une source dont la vidéo ou le son ne passe pas dans le navigateur.
  return failoverCandidates(pool, p.view, webCompatContext());
}
