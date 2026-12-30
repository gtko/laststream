import { copySignature, type SourceView } from '../sources/info';
import { providerOf, sameRelease } from '../sources/release';
import { sourceLabel } from '../party/sourceChoice';
import { t } from '../i18n';

const STALL_LIMIT_MS = 15_000;
const HARD_STALL_LIMIT_MS = 60_000;
const STARTUP_LIMIT_MS = 45_000;

export function fileLevelFailure(reason: string | null | undefined): boolean {
  return /media-error:[34]\b|illisible|non pris en charge|\bformat\b|\bcodec\b|décod/i.test(String(reason ?? ''));
}

export function failoverOrder(ranked: readonly SourceView[], current: SourceView, tried: ReadonlySet<number>, reason?: string | null): SourceView[] {
  const sig = copySignature(current);
  const open = ranked.filter((v) => v.playable && !tried.has(v.index) && v.index !== current.index);
  const twins = open.filter((v) => sameRelease(v, current));
  const others = open.filter((v) => !sameRelease(v, current));
  const copies = others.filter((v) => copySignature(v) === sig);
  const sameLang = others.filter((v) => copySignature(v) !== sig && v.hasFrench === current.hasFrench);
  const rest = others.filter((v) => copySignature(v) !== sig && v.hasFrench !== current.hasFrench);
  return fileLevelFailure(reason) ? [...copies, ...sameLang, ...rest, ...twins] : [...twins, ...copies, ...sameLang, ...rest];
}

function sourceWho(v: SourceView): string {
  const who = providerOf(v);
  return who ? who + ' (' + sourceLabel(v) + ')' : sourceLabel(v);
}

export function failoverStatusText(failed: SourceView | null, reason: string, next: SourceView, attempt: number, max: number, extra = ''): string {
  const why = String(reason || t('échec')).replace(/\.+$/, '');
  const head = failed ? t('Échec de {failed} : {why}.', { failed: sourceWho(failed), why }) + ' ' : why + '. ';
  const twin = failed && sameRelease(failed, next) ? ' ' + t('· même fichier') : '';
  return head + t('Essai de {next}{twin}{v} ({attempt}/{max})', { next: sourceWho(next), twin, v: (extra ? ' · ' + extra : ''), attempt, max });
}

export type StallVerdict = 'ok' | 'stalled' | 'startup-timeout';

export class StallWatch {
  private lastTime = -1;
  private lastProgressAt: number;
  private lastCache = -1;
  private lastCacheProgressAt: number;
  private started = false;
  private stableSince: number | null = null;

  constructor(private readonly begunAt: number, private readonly stallMs = STALL_LIMIT_MS, private readonly startupMs = STARTUP_LIMIT_MS) {
    this.lastProgressAt = begunAt;
    this.lastCacheProgressAt = begunAt;
  }

  tick(now: number, time: number, idle: boolean, cacheTime: number | null = null): StallVerdict {
    if (idle) {
      this.lastProgressAt = now;
      this.lastCacheProgressAt = now;
      return 'ok';
    }
    if (cacheTime !== null) {
      if (cacheTime > 0 && cacheTime !== this.lastCache) this.lastCacheProgressAt = now;
      this.lastCache = cacheTime;
    }
    if (time !== this.lastTime && time > 0) {
      this.lastTime = time;
      this.lastProgressAt = now;
      this.started = true;
      if (this.stableSince === null) this.stableSince = now;
      return 'ok';
    }
    this.stableSince = null;
    if (!this.started) return now - this.begunAt > this.startupMs ? 'startup-timeout' : 'ok';
    const sincePosition = now - this.lastProgressAt;
    if (sincePosition <= this.stallMs) return 'ok';
    if (sincePosition > HARD_STALL_LIMIT_MS) return 'stalled';
    const cacheStuck = cacheTime === null || now - this.lastCacheProgressAt > this.stallMs;
    return cacheStuck ? 'stalled' : 'ok';
  }

  reset(now: number): void {
    this.lastProgressAt = now;
    this.lastCacheProgressAt = now;
  }

  stableFor(now: number): number {
    return this.stableSince === null ? 0 : now - this.stableSince;
  }
}

const SLOW_GRACE_MS = 60_000;
const SLOW_SEEK_GRACE_MS = 10_000;
const SLOW_WINDOW_MS = 300_000;
const SLOW_EPISODES_MAX = 3;
const SLOW_BUFFER_MAX_MS = 20_000;
const SLOW_RESERVE_S = 3;
const SLOW_FILL_RATE = 0.7;
const SLOW_PREVENTIVE_MS = 60_000;
const SLOW_QUIET_MS = 90_000;

interface BufferEpisode {
  start: number;
  end: number;
}

export class SlowLinkWatch {
  private graceUntil = 0;
  private quietUntil = 0;
  private episodes: BufferEpisode[] = [];
  private runTicks = 0;
  private runStart = 0;
  private prev: { now: number; cache: number | null } | null = null;
  private slowSince: number | null = null;

  reset(now: number): void {
    this.graceUntil = now + SLOW_GRACE_MS;
    this.episodes = [];
    this.breakRun();
  }

  seeked(now: number): void {
    this.graceUntil = Math.max(this.graceUntil, now + SLOW_SEEK_GRACE_MS);
    this.breakRun();
  }

  tick(now: number, time: number, buffering: boolean, idle: boolean, cacheTime: number | null): 'ok' | 'reopen' {
    if (idle || now < this.graceUntil) {
      this.breakRun();
      return 'ok';
    }
    const p = this.prev;
    const dt = p ? now - p.now : 0;
    if (buffering) {
      this.runTicks++;
      if (this.runTicks === 1) this.runStart = now;
      else if (this.runTicks === 2) this.episodes.push({ start: this.runStart, end: now });
      else { const ep = this.episodes.at(-1); if (ep) ep.end = now; }
    } else {
      this.runTicks = 0;
    }
    const cache = cacheTime !== null && cacheTime > 0 ? cacheTime : null;
    let suspect = false;
    if (cache !== null && p && p.cache !== null && dt > 0) {
      const fill = (cache - p.cache) / (dt / 1000);
      suspect = cache - time < SLOW_RESERVE_S && fill < SLOW_FILL_RATE;
    }
    this.slowSince = suspect ? (this.slowSince ?? now) : null;
    this.prev = { now, cache };

    this.episodes = this.episodes.filter((e) => e.end >= now - SLOW_WINDOW_MS);
    const bufferedMs = this.episodes.reduce((sum, e) => sum + (e.end - e.start), 0);
    const slow = this.episodes.length >= SLOW_EPISODES_MAX || bufferedMs >= SLOW_BUFFER_MAX_MS
      || (this.slowSince !== null && now - this.slowSince >= SLOW_PREVENTIVE_MS);
    if (!slow || now < this.quietUntil) return 'ok';
    this.quietUntil = now + SLOW_QUIET_MS;
    this.episodes = [];
    this.breakRun();
    return 'reopen';
  }

  private breakRun(): void {
    this.runTicks = 0;
    this.prev = null;
    this.slowSince = null;
  }
}

const STABLE_RESET_MS = 120_000;

export function attemptsAfterStable(attempts: number, currentIndex: number, stableMs: number): { attempts: number; tried: Set<number> } | null {
  if (attempts <= 0 || stableMs < STABLE_RESET_MS) return null;
  return { attempts: 0, tried: new Set([currentIndex]) };
}

export function pickRaceCandidate(
  ranked: readonly SourceView[], current: SourceView, tried: ReadonlySet<number>, bad: ReadonlySet<string>, keyOf: (v: SourceView) => string,
): SourceView | null {
  const order = failoverOrder(ranked, current, tried);
  const open = order.filter((v) => !bad.has(keyOf(v)));
  const ease = (v: SourceView): number => (v.appAudio === 'unsupported' ? 5 : v.web === 'direct' ? 0 : v.convert === 'audio' ? 1 : v.web === 'unknown' ? 2 : 3);
  const score = (v: SourceView): number => (sameRelease(v, current) ? 0 : 1000) + (v.hasFrench === current.hasFrench ? 0 : 100) + ease(v) * 10 + (v.status === 'cached' ? 0 : 1);
  const sorted = open.map((v, i) => ({ v, i })).sort((a, b) => score(a.v) - score(b.v) || a.i - b.i);
  return sorted[0]?.v ?? null;
}
