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

export interface Prepared {
  key: string;
  status: PrelaunchStatus;
  at: number;
  view: SourceView | null;
  reason: string;
  languageFallback?: boolean;
}

export const PRELAUNCH_TTL_MS = 10 * 60_000;
const MAX_KEPT = 6;
const PRELAUNCH_EVENT = 'ls:prelaunch';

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

export type PrelaunchRequest = SourceRequest & { addon?: unknown; model?: PlayerSession['model'] };

const titleOf = (req: PrelaunchRequest): TitleLike => ({ req: req as PlayerSession['req'], model: req.model && req.model.key === req.key ? req.model : null });

const badKeyOf = (req: SourceRequest) => req.key + ':' + (req.season ?? '') + ':' + (req.episode ?? '');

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

async function resolveDefault(view: SourceView, signal: AbortSignal): Promise<void> {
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

export function preparedFor(req: SourceRequest): Prepared | null {
  const r = runs.get(requestKey(req));
  return r && fresh(r) ? snapshot(r) : null;
}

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

export function forgetPrepared(req: SourceRequest): void {
  const key = requestKey(req);
  const r = runs.get(key);
  if (!r) return;
  r.ctrl.abort();
  runs.delete(key);
  deps.emit({ key, status: 'failed', at: deps.now(), view: null, reason: '' });
}
