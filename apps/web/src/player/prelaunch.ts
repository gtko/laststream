/*
 * Lancement anticipé : la recherche des sources, le choix de la meilleure et la préparation du lien (débridage sur l'appareil)
 * se font AVANT le clic sur « Lecture », dès une vraie intention : focus maintenu 1 s (télécommande, clavier), survol souris
 * prolongé, générique de fin de l'épisode d'avant. Au clic, le lecteur part de la source préparée (voir playPrepared dans
 * session.ts) sans refaire ces étapes.
 *
 * Jamais côté serveur : le lien est débloqué par le débrideur de l'appareil, comme une lecture normale, et mémorisé par le
 * client du débrideur (1 h). Une seule préparation tourne à la fois ; une préparation prête sert 10 min.
 */
import { awaitLaunchable, knownBandwidthKbps, loadSources, recommendFor, requestKey, webCompatContext } from '../sources/load';
import { webCompatOf } from '../sources/webCompat';
import { isGoodMatch } from '../sources/rank';
import { clientCopiesOf, isClientStream } from '../sources/info';
import { debrid } from '../sources/debridClient';
import { measureBandwidthKbps } from '../data/sources';
import { getAutoplay } from '../data/prefs';
import { isDemo } from '../data/demo';
import { badSources, sourceKey } from './memory';
import { langPrefsOf, originalLangOf } from './sessionState';
import type { TitleLike } from './sessionState';
import type { LoadedSources, SourceRequest } from '../sources/load';
import type { Recommendation } from '../sources/rank';
import type { SourceView } from '../sources/info';
import type { PlayerSession } from './sessionTypes';

type PrelaunchStatus = 'searching' | 'resolving' | 'ready' | 'failed';

/** État d'une préparation, tel que l'interface le voit (badge « Prêt ») et que le lecteur le reprend. */
export interface Prepared {
  key: string;
  status: PrelaunchStatus;
  /** Instant du dernier changement d'état (ms). */
  at: number;
  view: SourceView | null;
  /** Raison du choix (« Meilleure qualité en VF… »), affichée par le chargeur. */
  reason: string;
  /** Source dans une autre langue que celle du profil (repli de langue) : le lecteur ne la mémorise pas et propose mieux si ça arrive. */
  languageFallback?: boolean;
}

/** Une préparation prête sert 10 min : au-delà, le lien peut avoir expiré et la liste des sources a pu bouger. */
export const PRELAUNCH_TTL_MS = 10 * 60_000;
/** Préparations gardées en mémoire (les plus anciennes partent). */
const MAX_KEPT = 6;
/** Événement émis sur `window` à chaque changement d'état (detail : `{ key, status }`) : badge de la fiche (ui/prelaunchBadge.ts). */
const PRELAUNCH_EVENT = 'ls:prelaunch';

/** Dépendances, remplaçables dans les tests. */
export interface PrelaunchDeps {
  now(): number;
  enabled(): boolean;
  load(req: SourceRequest): Promise<LoadedSources>;
  choose(req: PrelaunchRequest, loaded: LoadedSources, signal: AbortSignal): Promise<Recommendation | null>;
  resolve(view: SourceView, signal: AbortSignal): Promise<void>;
  emit(p: Prepared): void;
}

interface Run extends Prepared { ctrl: AbortController; promise: Promise<Prepared> }

const runs = new Map<string, Run>();

/** Demande de lecture préparée ; `model` : fiche du titre (genres, langue d'origine) pour les réglages de langue, si elle est connue. */
export type PrelaunchRequest = SourceRequest & { addon?: unknown; model?: PlayerSession['model'] };

/** Titre vu par les réglages de langue : la demande et sa fiche, si c'est bien ce titre. */
const titleOf = (req: PrelaunchRequest): TitleLike => ({ req: req as PlayerSession['req'], model: req.model && req.model.key === req.key ? req.model : null });

/** Clé des sources en échec du titre (même forme que `badKey` du lecteur). */
const badKeyOf = (req: SourceRequest) => req.key + ':' + (req.season ?? '') + ':' + (req.episode ?? '');

/** Choix de la source : mêmes règles que la lecture automatique (débit, langue, sources en échec écartées, compatibilité web). */
async function chooseDefault(req: PrelaunchRequest, loaded: LoadedSources, signal: AbortSignal): Promise<Recommendation | null> {
  const t0 = Date.now();
  const bw = knownBandwidthKbps();
  if (bw === null) void measureBandwidthKbps().catch(() => undefined);
  const title = titleOf(req);
  const lp = langPrefsOf(title);
  const orig = originalLangOf(title) || undefined;
  const bad = badSources(badKeyOf(req));
  const compat = webCompatContext();
  const recommend = (views: readonly SourceView[]) => {
    const ok = views.filter((v) => !bad.has(sourceKey(v)));
    return recommendFor(ok.length ? ok : views, bw, orig, undefined, lp);
  };
  const { rec } = await awaitLaunchable(loaded, {
    request: req,
    since: t0,
    readable: (views) => views.some((v) => v.playable && !v.client && webCompatOf(v, compat).level === 'ok'),
    recommend,
    good: (r) => !!r && isGoodMatch(r),
    stop: () => signal.aborted,
  });
  return rec;
}

/** Préparation du lien : débridage sur l'appareil (mémorisé 1 h par le client), seulement pour une copie en cache. Lien HTTP direct : rien à faire. */
async function resolveDefault(view: SourceView, signal: AbortSignal): Promise<void> {
  // Copie pas en cache : rien n'est ajouté au débrideur sur un simple survol (chaque essai laisse un magnet au compte).
  if (!isClientStream(view.stream) || !debrid().hasAny() || view.status !== 'cached') return;
  const { copies, season, episode } = clientCopiesOf(view.stream);
  await debrid().resolve(copies, { season, episode }, signal);
}

const defaults: PrelaunchDeps = {
  now: () => Date.now(),
  enabled: () => getAutoplay() && !isDemo() && navigator.onLine !== false,
  load: (req) => loadSources(req),
  choose: chooseDefault,
  resolve: resolveDefault,
  emit: (p) => { window.dispatchEvent(new CustomEvent(PRELAUNCH_EVENT, { detail: { key: p.key, status: p.status } })); },
};
let deps: PrelaunchDeps = defaults;

/** Tests : remplace tout ou partie des dépendances (sans argument : celles de l'application) et vide les préparations. */
export function setPrelaunchDeps(over?: Partial<PrelaunchDeps>): void {
  deps = over ? { ...defaults, ...over } : defaults;
  runs.clear();
}

const busy = (r: Run) => r.status === 'searching' || r.status === 'resolving';
const fresh = (r: Run) => r.status === 'ready' && deps.now() - r.at < PRELAUNCH_TTL_MS;
const snapshot = (r: Run): Prepared => ({ key: r.key, status: r.status, at: r.at, view: r.view, reason: r.reason, ...(r.languageFallback ? { languageFallback: true } : {}) });

function setStatus(r: Run, status: PrelaunchStatus): void {
  r.status = status;
  r.at = deps.now();
  deps.emit(snapshot(r));
}

function trim(): void {
  const done = [...runs.values()].filter((r) => !busy(r)).sort((a, b) => a.at - b.at);
  while (runs.size > MAX_KEPT && done.length) runs.delete((done.shift() as Run).key);
}

/**
 * Lance la préparation de `req` (sans effet si elle tourne déjà ou est prête). Une autre préparation en cours est abandonnée :
 * une seule à la fois, pour ne pas débrider tout ce que la souris survole. Ne rejette jamais.
 */
export function prelaunch(req: PrelaunchRequest): Promise<Prepared | null> {
  if (req.addon || !deps.enabled()) return Promise.resolve(null);
  const key = requestKey(req);
  const cur = runs.get(key);
  if (cur && (busy(cur) || fresh(cur))) return cur.promise;
  for (const r of runs.values()) if (busy(r)) { r.ctrl.abort(); runs.delete(r.key); }
  const ctrl = new AbortController();
  const run = { key, status: 'searching', at: deps.now(), view: null, reason: '', ctrl } as unknown as Run;
  runs.set(key, run);
  deps.emit(snapshot(run));
  run.promise = (async () => {
    const { signal } = ctrl;
    try {
      const loaded = await deps.load(req);
      if (signal.aborted) return snapshot(run);
      const rec = await deps.choose(req, loaded, signal);
      if (signal.aborted) return snapshot(run);
      if (!rec) { setStatus(run, 'failed'); return snapshot(run); }
      run.view = rec.view;
      run.reason = rec.reason;
      run.languageFallback = rec.languageFallback;
      setStatus(run, 'resolving');
      await deps.resolve(rec.view, signal);
      if (!signal.aborted) setStatus(run, 'ready');
    } catch (_) {
      if (!signal.aborted) setStatus(run, 'failed');
    }
    return snapshot(run);
  })();
  trim();
  return run.promise;
}

/** Préparation prête et encore valable pour `req`, sinon null. */
export function preparedFor(req: SourceRequest): Prepared | null {
  const r = runs.get(requestKey(req));
  return r && fresh(r) ? snapshot(r) : null;
}

/**
 * Au clic : la préparation de `req` si elle est prête, ou dès qu'elle l'est quand elle tourne encore (au plus `waitMs`).
 * Null si rien n'est préparé, si elle a échoué ou si l'attente dépasse `waitMs` (la recherche habituelle prend le relais).
 */
export async function awaitPrepared(req: SourceRequest, waitMs: number): Promise<Prepared | null> {
  const r = runs.get(requestKey(req));
  if (!r) return null;
  if (busy(r)) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((res) => { timer = setTimeout(() => res(null), waitMs); });
    await Promise.race([r.promise, late]);
    clearTimeout(timer);
  }
  return preparedFor(req);
}

/** Oublie la préparation de `req` (lien mort au démarrage : la recherche complète reprend). */
export function forgetPrepared(req: SourceRequest): void {
  const key = requestKey(req);
  const r = runs.get(key);
  if (!r) return;
  r.ctrl.abort();
  runs.delete(key);
  deps.emit({ key, status: 'failed', at: deps.now(), view: null, reason: '' });
}
