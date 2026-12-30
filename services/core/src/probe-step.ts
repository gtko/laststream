import { createHash } from 'node:crypto';
import { assertNotDebrid, DebridEgressBlockedError, isDebridResolverUrl } from './egress/debrid-guard.js';
import type { FetchFn } from './sources/http.js';
import { type MediaProbe, probeMedia } from './media/probe.js';
import { ProbeCache, peekProbeWithCache, probeCacheKey, probeWithCache } from './media/probe-cache.js';
import type { AudioTrack } from './media/tracks.js';
import type { Lang } from './types.js';
import { type Ranked, type VerifiedAudio, fileIdxOf, infoHashOf, isDirect } from './engine/types.js';

const PROBE_CONCURRENCY = 3;
const DEFAULT_BUDGET_MS = 4000;
const LANGS: ReadonlySet<string> = new Set<Lang>(['fr', 'en', 'es', 'de', 'it', 'multi', 'original']);
const CHANNEL_LAYOUTS: ReadonlyMap<number, string> = new Map([
  [1, '1.0'],
  [2, '2.0'],
  [6, '5.1'],
  [8, '7.1'],
]);
const MEDIA_EXTENSION = /\.(?:mkv|mp4|m4v|webm|avi|mov|ts|m2ts)$/i;
const OPAQUE_MIN_LENGTH = 32;
const OPAQUE_ALPHABET = /^[A-Za-z0-9+/=_-]+$/;
const NO_PROBE_HOSTS: ReadonlySet<string> = new Set<string>();

const RESOLVER_HOST_TTL_MS = 24 * 60 * 60 * 1000;
const RESOLVER_HOST_MAX = 500;

export type ResolverHostMemo = ProbeCache<true>;

export function newResolverHostMemo(now?: () => number): ResolverHostMemo {
  return new ProbeCache<true>({ ttlMs: RESOLVER_HOST_TTL_MS, maxEntries: RESOLVER_HOST_MAX, now });
}

const sharedResolverHosts = newResolverHostMemo();

export interface EnrichWithProbeOptions {
  topN: number;
  probe?: typeof probeMedia;
  cache?: ProbeCache<MediaProbe>;
  fetch?: FetchFn;
  budgetMs?: number;
  resolverHosts?: ResolverHostMemo;
  probeHosts?: ReadonlySet<string>;
}

type Plan = { key: string; cacheOnly: true } | { key: string; cacheOnly: false; link: () => Promise<string> };

interface Job {
  plan: Plan;
  members: number[];
}

function httpUrlOf(value: string): URL | undefined {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : undefined;
  } catch {
    return undefined;
  }
}

function decodedOf(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function isOpaque(value: string): boolean {
  return value.length >= OPAQUE_MIN_LENGTH && OPAQUE_ALPHABET.test(value);
}

function isMediaFileUrl(url: URL): boolean {
  const segments = url.pathname.split('/');
  const last = decodedOf(segments.at(-1) ?? '');
  if (last === undefined || !MEDIA_EXTENSION.test(last)) return false;
  for (const segment of segments) {
    const decoded = decodedOf(segment);
    if (decoded === undefined || isOpaque(segment) || isOpaque(decoded)) return false;
  }
  for (const part of url.search.slice(1).split('&')) {
    const value = part.slice(part.indexOf('=') + 1);
    const decoded = decodedOf(value);
    if (decoded === undefined || isOpaque(value) || isOpaque(decoded)) return false;
  }
  return true;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function isLang(value: string): value is Lang {
  return LANGS.has(value);
}

function cachePlanOf(c: Ranked): Plan | undefined {
  const hash = infoHashOf(c);
  if (!isDirect(c) || hash === undefined) return undefined;
  return { key: probeCacheKey(hash, fileIdxOf(c)), cacheOnly: true };
}

function probePlanOf(c: Ranked, resolverHosts: ResolverHostMemo, probeHosts: ReadonlySet<string>): Plan | undefined {
  if (!isDirect(c) || infoHashOf(c) !== undefined) return undefined;
  const url = c.raw.url ?? '';
  const parsed = httpUrlOf(url);
  if (parsed === undefined) return undefined;
  try {
    assertNotDebrid(url, 'probe');
  } catch (error) {
    if (error instanceof DebridEgressBlockedError) return undefined;
    throw error;
  }
  if (!probeHosts.has(parsed.hostname)) return undefined;
  if (!isMediaFileUrl(parsed)) return undefined;
  if (isDebridResolverUrl(url)) return undefined;
  if (resolverHosts.get(parsed.hostname) !== undefined) return undefined;
  return { key: sha256(url), cacheOnly: false, link: async () => url };
}

function addMember(jobs: Map<string, Job>, plan: Plan, index: number): void {
  const job = jobs.get(plan.key) ?? { plan, members: [] };
  job.members.push(index);
  jobs.set(plan.key, job);
}

function planJobs(ranked: readonly Ranked[], opts: EnrichWithProbeOptions, resolverHosts: ResolverHostMemo): Job[] {
  const cached = new Map<string, Job>();
  const probes = new Map<string, Job>();
  let picked = 0;
  for (let index = 0; index < ranked.length; index += 1) {
    const cachePlan = cachePlanOf(ranked[index]);
    if (cachePlan !== undefined) {
      addMember(cached, cachePlan, index);
      continue;
    }
    if (picked >= opts.topN) continue;
    const plan = probePlanOf(ranked[index], resolverHosts, opts.probeHosts ?? NO_PROBE_HOSTS);
    if (plan === undefined) continue;
    picked += 1;
    addMember(probes, plan, index);
  }
  return [...cached.values(), ...probes.values()];
}

function probeJob(job: Job, opts: EnrichWithProbeOptions, resolverHosts: ResolverHostMemo): Promise<MediaProbe | null> {
  const { plan } = job;
  if (plan.cacheOnly === true) return Promise.resolve(peekProbeWithCache(plan.key, opts.cache) ?? null);
  const probe = opts.probe ?? probeMedia;
  return probeWithCache(
    plan.key,
    async () => {
      const url = await plan.link();
      return probe(url, {
        fetch: opts.fetch,
        onCrossHostRedirect: (host) => resolverHosts.set(host, true),
      });
    },
    opts.cache,
  );
}

function verifiedLanguagesOf(audio: readonly AudioTrack[]): string[] {
  const langs = [...new Set(audio.map((track) => track.lang).filter((lang) => /^[a-z]{2}$/.test(lang)))];
  return langs.length >= 2 ? [...langs, 'multi'] : langs;
}

function channelLayout(channels: number | undefined): string {
  if (channels === undefined) return '';
  return CHANNEL_LAYOUTS.get(channels) ?? String(channels);
}

function verifiedAudioOf(audio: readonly AudioTrack[]): VerifiedAudio[] {
  return audio.map((track) => ({
    lang: track.lang,
    codec: track.codec,
    channels: channelLayout(track.channels),
    atmos: track.atmos === true,
  }));
}

function languagesWith(announced: readonly Lang[], verified: readonly string[]): Lang[] {
  const languages = [...announced];
  for (const lang of verified) {
    if (isLang(lang) && !languages.includes(lang)) languages.push(lang);
  }
  return languages;
}

function enrich(c: Ranked, probed: MediaProbe): Ranked {
  const verifiedLanguages = verifiedLanguagesOf(probed.audio);
  const next: Ranked = {
    ...c,
    parsed: { ...c.parsed, languages: languagesWith(c.parsed.languages, verifiedLanguages) },
    verifiedLanguages,
    verifiedAudio: verifiedAudioOf(probed.audio),
  };
  if (isDirect(c)) next.directVerified = true;
  return next;
}

async function runLimited<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
}

async function withinBudget(work: Promise<unknown>, budgetMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, budgetMs);
  });
  try {
    await Promise.race([work, expired]);
  } finally {
    clearTimeout(timer);
  }
}

export async function enrichWithProbe(ranked: Ranked[], opts: EnrichWithProbeOptions): Promise<Ranked[]> {
  if (!(opts.topN > 0)) return ranked;
  const resolverHosts = opts.resolverHosts ?? sharedResolverHosts;
  const jobs = planJobs(ranked, opts, resolverHosts);
  if (jobs.length === 0) return ranked;

  const enriched = new Map<number, Ranked>();
  const work = runLimited(jobs, PROBE_CONCURRENCY, async (job) => {
    try {
      const probed = await probeJob(job, opts, resolverHosts);
      if (probed === null) return;
      for (const index of job.members) enriched.set(index, enrich(ranked[index], probed));
    } catch {
    }
  }).catch(() => undefined);

  await withinBudget(work, opts.budgetMs ?? DEFAULT_BUDGET_MS);
  return ranked.map((c, index) => enriched.get(index) ?? c);
}
