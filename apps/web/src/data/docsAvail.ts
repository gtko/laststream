import { fetchDeviceStreams } from '../sources/deviceFetch';
import { resolveImdbId } from './imdbResolve';
import { fetchStreamsResult, fetchStreamStatus, type DeviceTarget, type StreamsResult, type StreamsStatus } from './sources';

/*
 * Documentaires : un titre n'est affiché que si une extension (addon) de l'utilisateur en a au moins une copie.
 * Exception à la règle générale (on n'interroge pas les sources pour remplir une rangée) voulue par gregoire : les
 * documentaires sont rares dans les addons, une fiche vide déçoit. Seules les extensions sont interrogées, jamais le
 * débrideur : lastAddon ne l'appelle jamais, et les addons interrogés depuis l'appareil le sont sans clé de débrideur.
 * Les requêtes sont bridées (MAX_PARALLEL à la fois) et les réponses mémorisées sur l'appareil (3 jours à 3 mois, voir ttlOf).
 */

export type Verdict = 'yes' | 'no' | 'unknown';

interface Item { type: 'movie' | 'tv'; id: string | number; key: string; date?: string }

export interface DocsAvailDeps {
  imdbOf: (type: 'movie' | 'tv', id: string | number) => Promise<string | null | undefined>;
  streams: (type: 'movie' | 'tv', imdb: string) => Promise<StreamsResult>;
  status: (type: 'movie' | 'tv', imdb: string) => Promise<StreamsStatus | null>;
  /** Nombre de flux renvoyés par les addons interrogés depuis l'appareil (URL sans clé de débrideur). */
  device: (targets: DeviceTarget[]) => Promise<number>;
  wait: (ms: number) => Promise<void>;
  now: () => number;
  store: Pick<Storage, 'getItem' | 'setItem'> | null;
}

/**
 * Durée de mémoire d'un verdict. Titre récent : disponible 3 jours, absent 24 h (les copies arrivent vite après la sortie).
 * Titre sorti depuis plus de 6 mois (ou sans date) : disponible 3 mois, absent 30 jours (ça ne bouge presque plus).
 * Incertain : jamais mémorisé.
 */
const DAY_MS = 24 * 3_600_000;
export const CACHE_NO_MS = DAY_MS;
const CACHE_YES_MS = 3 * DAY_MS;
export const CACHE_OLD_NO_MS = 30 * DAY_MS;
const CACHE_OLD_YES_MS = 90 * DAY_MS;
/** Au-delà de 6 mois après la sortie, un titre est « ancien ». */
const OLD_AFTER_MS = 183 * DAY_MS;

/** Le titre est-il sorti depuis plus de 6 mois ? Date inconnue ou invalide : non (règle prudente des titres récents). */
export function isOldRelease(date: string | undefined, now: number): boolean {
  const t = date ? Date.parse(date) : NaN;
  return Number.isFinite(t) && now - t > OLD_AFTER_MS;
}

const ttlOf = (ok: boolean, old: boolean): number => (old ? (ok ? CACHE_OLD_YES_MS : CACHE_OLD_NO_MS) : (ok ? CACHE_YES_MS : CACHE_NO_MS));
/** Vérifications simultanées au plus, toutes rangées confondues. */
export const MAX_PARALLEL = 3;
/** Recherche encore en cours côté serveur (indexeurs lents) : on repasse voir après ces délais. */
const STATUS_RETRY_MS = [3_000, 5_000];
const STORE_PREFIX = 'laststream.docAvail:';

// ---------- Adresse sans clé de débrideur ----------

/** Options de configuration (style Torrentio : `clé=valeur|clé=valeur`) qui portent une clé ou un réglage de débrideur. */
const DEBRID_OPTIONS = new Set(['realdebrid', 'alldebrid', 'premiumize', 'debridlink', 'offcloud', 'torbox', 'putio', 'easydebrid', 'debrider', 'debridoptions']);
/** Segment opaque (configuration encodée, jeton) : impossible d'en retirer la clé, l'addon n'est pas interrogé. */
const OPAQUE = /^[A-Za-z0-9+/_=.~-]{24,}$/;

/** Valeur qui ressemble à un jeton (longue, chiffres et majuscules mêlés) : une liste `yts,eztv,…` n'en est pas un. */
const secretLike = (v: string): boolean => OPAQUE.test(v) && !/^[a-z0-9,.]+$/.test(v);

/**
 * URL /stream d'un addon sans clé de débrideur, ou null si on ne sait pas la retirer (configuration chiffrée ou encodée,
 * paramètres de requête). Seules les configurations en clair `clé=valeur|…` dans le chemin sont nettoyées.
 */
export function keylessStreamUrl(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.search || url.username || url.password) return null;
  const parts = url.pathname.split('/');
  const at = parts.lastIndexOf('stream');
  if (at < 0 || parts.length - at !== 3) return null;
  const config: string[] = [];
  for (const seg of parts.slice(1, at)) {
    let text: string;
    try { text = decodeURIComponent(seg); } catch { return null; }
    if (text === '') continue;
    if (!text.includes('=')) {
      if (OPAQUE.test(text)) return null;
      config.push(seg);
      continue;
    }
    const kept = text.split('|').filter((opt) => !DEBRID_OPTIONS.has(opt.split('=')[0]!.trim().toLowerCase()));
    if (kept.some((opt) => secretLike(opt.slice(opt.indexOf('=') + 1)))) return null;
    if (kept.length) config.push(encodeURIComponent(kept.join('|')).replace(/%3D/gi, '=').replace(/%2C/gi, ','));
  }
  return url.origin + '/' + [...config, ...parts.slice(at)].join('/');
}

// ---------- Mémoire ----------

const memory = new Map<string, { ok: boolean; at: number }>();

function readCache(store: DocsAvailDeps['store'], key: string, now: number, old: boolean): Verdict | null {
  let e = memory.get(key);
  if (!e && store) {
    try {
      const raw = store.getItem(STORE_PREFIX + key);
      const parsed = raw ? (JSON.parse(raw) as { ok?: unknown; at?: unknown }) : null;
      if (parsed && typeof parsed.ok === 'boolean' && typeof parsed.at === 'number') e = { ok: parsed.ok, at: parsed.at };
    } catch { /* stockage indisponible */ }
  }
  if (!e || now - e.at > ttlOf(e.ok, old) || e.at > now) return null;
  memory.set(key, e);
  return e.ok ? 'yes' : 'no';
}

function writeCache(store: DocsAvailDeps['store'], key: string, ok: boolean, now: number): void {
  const e = { ok, at: now };
  memory.set(key, e);
  try { store?.setItem(STORE_PREFIX + key, JSON.stringify(e)); } catch { /* plein ou indisponible */ }
}

/** Vide la mémoire de la session (tests). */
export function clearDocsAvailMemory(): void {
  memory.clear();
  inflight.clear();
}

// ---------- Bridage ----------

let running = 0;
const waiting: Array<() => void> = [];

async function limited<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  running += 1;
  try {
    return await work();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

// ---------- Vérification ----------

const inflight = new Map<string, Promise<Verdict>>();

async function probe(type: 'movie' | 'tv', id: string | number, deps: DocsAvailDeps): Promise<Verdict> {
  const imdb = await deps.imdbOf(type, id);
  if (!imdb) return imdb === null ? 'no' : 'unknown';
  const res = await deps.streams(type, imdb);
  if (res.streams.length > 0) return 'yes';
  if (res.notYetDigital) return 'no';
  const targets = (res.deviceFetch ?? []).flatMap((t) => {
    const url = keylessStreamUrl(t.url);
    return url ? [{ addonId: t.addonId, url }] : [];
  });
  if (targets.length && (await deps.device(targets)) > 0) return 'yes';
  if (!res.pending.length) return 'no';
  for (const ms of STATUS_RETRY_MS) {
    await deps.wait(ms);
    const st = await deps.status(type, imdb);
    if (!st) return 'unknown';
    if (st.count > 0) return 'yes';
    if (!st.pending.length) return 'no';
  }
  return 'unknown';
}

/**
 * Verdict d'un titre : mémoire d'abord, sinon une vérification bridée (partagée entre appels simultanés). `date` (sortie,
 * AAAA-MM-JJ) fixe la durée de mémoire (voir ttlOf).
 */
export function docVerdict(type: 'movie' | 'tv', id: string | number, deps: DocsAvailDeps, date?: string): Promise<Verdict> {
  const key = `${type}:${id}`;
  const now = deps.now();
  const known = readCache(deps.store, key, now, isOldRelease(date, now));
  if (known) return Promise.resolve(known);
  const pending = inflight.get(key);
  if (pending) return pending;
  const run = limited(() => probe(type, id, deps))
    .catch((): Verdict => 'unknown')
    .then((v) => {
      if (v !== 'unknown') writeCache(deps.store, key, v === 'yes', deps.now());
      return v;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, run);
  return run;
}

/**
 * Garde, dans l'ordre, les titres qu'une extension propose. S'arrête dès que `need` titres sont confirmés (les suivants ne
 * sont pas vérifiés). Si aucune vérification n'aboutit (serveur injoignable, pas de configuration), la liste est rendue telle
 * quelle : on ne vide pas la page sur une panne.
 */
export async function filterDocsAvailable<T extends Item>(items: readonly T[], need: number, deps: DocsAvailDeps = defaultDeps()): Promise<T[]> {
  const out: T[] = [];
  let answered = 0;
  for (let i = 0; i < items.length && out.length < need; i += MAX_PARALLEL) {
    const batch = items.slice(i, i + MAX_PARALLEL);
    const verdicts = await Promise.all(batch.map((it) => docVerdict(it.type, it.id, deps, it.date)));
    batch.forEach((it, j) => {
      if (verdicts[j] !== 'unknown') answered += 1;
      if (verdicts[j] === 'yes') out.push(it);
    });
  }
  if (answered === 0 && items.length) return items.slice(0, need);
  return out.slice(0, need);
}

function defaultDeps(): DocsAvailDeps {
  return {
    imdbOf: async (type, id) => {
      const r = await resolveImdbId(type, id);
      return r.imdb ?? (r.failed ? undefined : null);
    },
    streams: (type, imdb) => fetchStreamsResult(type, imdb, type === 'tv' ? 1 : null, type === 'tv' ? 1 : null),
    status: (type, imdb) => fetchStreamStatus(type, imdb, type === 'tv' ? 1 : null, type === 'tv' ? 1 : null),
    device: async (targets) => {
      let n = 0;
      await fetchDeviceStreams(targets, { onAddon: (_t, streams) => { n += streams.length; } });
      return n;
    },
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    store: globalThis.localStorage ?? null,
  };
}
