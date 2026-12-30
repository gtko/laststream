/*
 * « Prévenir quand la VF sort » : vérifie, depuis l'appareil, si une copie doublée dans la langue audio du profil (VF pour
 * le français) d'un épisode attendu est apparue dans les extensions de l'utilisateur. Aucune date de doublage n'existe en
 * source gratuite (TMDB n'en a pas) : on regarde donc les copies elles-mêmes (« VFF », « MULTI », « English »…), comme à
 * l'ouverture d'une fiche.
 * Règles : jamais le débrideur (les addons interrogés depuis l'appareil le sont sans clé, comme pour les documentaires),
 * jamais de relais, une recherche par épisode attendu toutes les 12 h au plus, quand l'app est ouverte.
 * Chargé à la demande : n'alourdit pas le démarrage.
 */
import { parseLanguages } from '@laststream/protocol/language';
import { fetchDeviceStreams } from '../sources/deviceFetch';
import { keylessStreamUrl } from './docsAvail';
import { resolveImdbId } from './imdbResolve';
import { episodeIds, fetchCanon, type Canon } from './series';
import { fetchStreamsResult, type DeviceTarget, type StreamsResult } from './sources';
import { getLaststream, type Stream } from './stream';
import { dubDate } from './lt';
import { saveFound, saveWatches, vfFound, vfWatches, type VfFound, type VfPrediction, type VfWatch } from './vfWatchStore';

/** Délai minimal entre deux recherches pour un même épisode attendu. */
export const CHECK_EVERY_MS = 12 * 3_600_000;
/** Recherches au plus par passage (les suivantes attendent le passage d'après). */
export const MAX_PER_RUN = 8;

/** Variantes d'audio français (VOSTFR et SUBFRENCH sont des sous-titres). */
const DUB_VARIANTS = new Set(['VFF', 'VFQ', 'VF2', 'VFI', 'TRUEFRENCH', 'FRENCH', 'VF']);
/** « MULTi-Subs », « Multi Sub » : plusieurs sous-titres, pas plusieurs audios (fréquent sur les animés). */
const MULTI_SUBS = /\bmulti[\s._-]*subs?\b/i;

const streamText = (s: Stream): string =>
  [s.name, s.title, s.description, s.behaviorHints?.filename].filter((x): x is string => typeof x === 'string').join(' ');

/**
 * Étiquette d'une copie doublée en français (« VFF », « MULTI »…), ou null si la copie n'a pas d'audio français annoncé
 * (VO, VOSTFR, repli de langue du serveur, « MULTi-Subs »).
 */
export function frenchDubTag(stream: Stream): string | null {
  const text = streamText(stream);
  const info = getLaststream(stream);
  const parsed = info ? { languages: info.languages as string[], frVariant: info.frVariant } : parseLanguages(text);
  if (info?.languageFallback === true) return null;
  const variant = parsed.frVariant?.toUpperCase();
  if (variant && DUB_VARIANTS.has(variant)) return variant === 'TRUEFRENCH' || variant === 'FRENCH' ? 'VF' : variant;
  if (!parsed.languages.includes('fr')) return null;
  if (MULTI_SUBS.test(text)) return null;
  if (variant === 'VOSTFR' || variant === 'SUBFRENCH') return null;
  return parsed.languages.includes('multi') ? 'MULTI' : 'VF';
}

/** « English Sub », « ESP SUBS », « German Subbed » : sous-titres dans cette langue, pas un doublage. */
const LANG_SUBS = /\b(?:english|eng|spanish|esp|castellano|latino|german|deutsch|ger|italian|ita)[\s._-]*sub(?:s|bed|titles?)?\b/i;

/**
 * Étiquette d'une copie doublée dans la langue voulue, ou null. Français : variantes VFF, VFQ, MULTI… (voir frenchDubTag) ;
 * autres langues : langue annoncée dans le nom (« English », « ESP », « German »…), hors mentions de sous-titres.
 */
export function dubTag(stream: Stream, lang: string): string | null {
  if (lang === 'fr') return frenchDubTag(stream);
  const text = streamText(stream);
  const info = getLaststream(stream);
  if (info?.languageFallback === true) return null;
  const languages: string[] = info ? info.languages : parseLanguages(text).languages;
  if (!languages.includes(lang) || LANG_SUBS.test(text) || MULTI_SUBS.test(text)) return null;
  return lang.toUpperCase();
}

/** Première copie doublée dans la langue voulue (français par défaut). */
export function firstDub(streams: readonly Stream[], lang = 'fr'): string | null {
  for (const s of streams) {
    const tag = dubTag(s, lang);
    if (tag) return tag;
  }
  return null;
}

/**
 * Épisode suivant dans l'ordre de diffusion (hors spéciaux). Sans structure canonique : épisode + 1 de la même saison.
 * `aired` : faux si cet épisode n'est pas encore diffusé en VO (inutile de chercher sa VF).
 */
export function nextEpisode(canon: Canon | null, season: number, episode: number, today: string): { season: number; episode: number; aired: boolean } | null {
  if (!canon) return { season, episode: episode + 1, aired: true };
  const all = canon.seasons.filter((s) => s.number > 0).flatMap((s) => s.episodes);
  const at = all.findIndex((e) => e.season === season && e.episode === episode);
  const next = at >= 0 ? all[at + 1] : all.find((e) => e.season > season || (e.season === season && e.episode > episode));
  if (!next) return null;
  return { season: next.season, episode: next.episode, aired: !!next.airDate && next.airDate <= today };
}

/** Épisode encore à diffuser en VO d'après la structure canonique (date connue et future) : pas de recherche. */
export function notAiredYet(canon: Canon | null, season: number, episode: number, today: string): boolean {
  const e = canon?.seasons.find((s) => s.number === season)?.episodes.find((x) => x.episode === episode);
  return !!e?.airDate && e.airDate > today;
}

export interface VfCheckDeps {
  now: () => number;
  today: () => string;
  profile: () => string;
  canon: (id: string) => Promise<Canon | null>;
  /** Copie doublée trouvée pour l'épisode (étiquette), null si aucune, undefined si la recherche n'a pas abouti. */
  dubOf: (w: VfWatch) => Promise<string | null | undefined>;
  onFound: (f: VfFound) => void;
  /**
   * Dates prévues du doublage (recherche web côté serveur) : prédiction, null si rien d'annoncé ou limite atteinte,
   * undefined si la question n'a pas abouti (reposée au passage suivant). Absent : pas de prédiction.
   */
  predict?: (w: VfWatch, canon: Canon | null) => Promise<VfPrediction | null | undefined>;
}

/** Une prédiction par semaine au plus ; plus tôt (après un jour) si l'attente a dépassé tous les épisodes prédits. */
export const PREDICT_EVERY_MS = 7 * 24 * 3_600_000;
const PREDICT_AGAIN_MS = 24 * 3_600_000;

export function predictionDue(w: VfWatch, now: number): boolean {
  const p = w.predicted;
  if (!p || p.at > now || now - p.at >= PREDICT_EVERY_MS) return true;
  const covered = p.episodes.some((e) => e.season > w.season || (e.season === w.season && e.episode >= w.episode));
  return !covered && p.episodes.length > 0 && now - p.at >= PREDICT_AGAIN_MS;
}

/** Épisodes envoyés pour la prédiction : l'attendu et les suivants (12 au plus), avec date de diffusion en VO et titre. */
export function predictionEpisodes(canon: Canon | null, season: number, episode: number): Array<{ season: number; episode: number; airDate: string; name: string }> {
  const all = canon ? canon.seasons.filter((x) => x.number > 0).flatMap((x) => x.episodes) : [];
  const at = all.findIndex((e) => e.season === season && e.episode === episode);
  if (at < 0) return [{ season, episode, airDate: '', name: '' }];
  return all.slice(at, at + 13).map((e) => ({ season: e.season, episode: e.episode, airDate: e.airDate, name: e.name }));
}

/** Ajoute la prédiction à une attente gardée, si elle est due et que l'épisode est déjà diffusé en VO. */
async function withPrediction(w: VfWatch, canon: Canon | null, deps: VfCheckDeps): Promise<VfWatch> {
  if (!deps.predict || !predictionDue(w, deps.now()) || notAiredYet(canon, w.season, w.episode, deps.today())) return w;
  const p = await deps.predict(w, canon).catch(() => undefined);
  if (p === undefined) return w;
  return { ...w, predicted: p ?? { at: deps.now(), episodes: [], platform: '', source: '' } };
}

/** Nombre d'épisodes à vérifier maintenant (12 h écoulées depuis la dernière recherche). */
export const dueWatches = (list: readonly VfWatch[], now: number): VfWatch[] =>
  list.filter((w) => !w.checkedAt || now - w.checkedAt >= CHECK_EVERY_MS || w.checkedAt > now).sort((a, b) => (a.checkedAt ?? 0) - (b.checkedAt ?? 0));

/** Vérifie une attente : renvoie l'attente à garder (null si terminée, avec sa prédiction à jour) et la VF trouvée. */
export async function checkOne(w: VfWatch, deps: VfCheckDeps): Promise<{ keep: VfWatch | null; found: VfFound | null }> {
  const { keep, found, canon } = await checkSources(w, deps);
  return { keep: keep ? await withPrediction(keep, canon, deps) : null, found };
}

async function checkSources(w: VfWatch, deps: VfCheckDeps): Promise<{ keep: VfWatch | null; found: VfFound | null; canon: Canon | null }> {
  const id = w.key.slice(3);
  const today = deps.today();
  const canon = await deps.canon(id).catch(() => null);
  if (notAiredYet(canon, w.season, w.episode, today)) return { keep: { ...w, checkedAt: deps.now() }, found: null, canon };
  const tag = await deps.dubOf(w);
  if (tag === undefined) return { keep: w, found: null, canon };
  if (tag === null) return { keep: { ...w, checkedAt: deps.now() }, found: null, canon };
  const found: VfFound = { key: w.key, title: w.title, poster: w.poster, season: w.season, episode: w.episode, date: today, tag, ...(w.lang ? { lang: w.lang } : {}) };
  if (!w.series) return { keep: null, found, canon };
  const next = nextEpisode(canon, w.season, w.episode, today);
  // Fin connue de la série : l'attente s'arrête avec ce dernier épisode.
  if (!next) return { keep: null, found, canon };
  // Épisode suivant déjà diffusé : vérifié au prochain passage (sa VF peut être sortie avec celle-ci).
  return { keep: { ...w, season: next.season, episode: next.episode, ...(next.aired ? {} : { checkedAt: deps.now() }) }, found, canon };
}

let running: Promise<number> | null = null;

/**
 * Un passage : vérifie les épisodes attendus dont la dernière recherche date de 12 h (au plus MAX_PER_RUN), l'un après
 * l'autre. `force` : l'épisode de cette série est vérifié tout de suite (bouton qui vient d'être activé). Renvoie le nombre
 * de VF trouvées. Un seul passage à la fois.
 */
export function runVfChecks(deps: VfCheckDeps = defaultDeps(), force?: string): Promise<number> {
  if (running) return running;
  running = (async () => {
    const profile = deps.profile();
    const now = deps.now();
    const list = vfWatches(profile);
    const due = force ? list.filter((w) => w.key === force) : dueWatches(list, now).slice(0, MAX_PER_RUN);
    let n = 0;
    for (const w of due) {
      let res: Awaited<ReturnType<typeof checkOne>>;
      try { res = await checkOne(w, deps); } catch { continue; }
      // Liste relue à chaque fois : l'utilisateur a pu retirer une attente pendant la recherche.
      const cur = vfWatches(profile);
      if (!cur.some((x) => x.key === w.key && x.season === w.season && x.episode === w.episode)) continue;
      const kept = cur.flatMap((x) => (x.key !== w.key ? [x] : res.keep ? [res.keep] : []));
      saveWatches(profile, kept);
      if (res.found) {
        const f = res.found;
        saveFound(profile, [...vfFound(profile).filter((x) => !(x.key === f.key && x.season === f.season && x.episode === f.episode)), f]);
        n += 1;
        deps.onFound(f);
      }
    }
    return n;
  })().finally(() => { running = null; });
  return running;
}

// ---------- Recherche réelle ----------

/** Recherche de l'épisode : lastAddon, puis les addons à interroger depuis l'appareil (sans clé de débrideur). */
export async function searchDub(w: VfWatch, deps: { streams: (imdb: string, w: VfWatch) => Promise<StreamsResult>; device: (t: DeviceTarget[]) => Promise<Stream[]>; wait: (ms: number) => Promise<void> }): Promise<string | null | undefined> {
  const id = w.key.slice(3);
  const lang = w.lang ?? 'fr';
  const found = await resolveImdbId('tv', id);
  if (!found.imdb) return found.failed ? undefined : null;
  let res = await deps.streams(found.imdb, w);
  let tag = firstDub(res.streams, lang);
  if (tag) return tag;
  const targets = (res.deviceFetch ?? []).flatMap((t) => {
    const url = keylessStreamUrl(t.url);
    return url ? [{ addonId: t.addonId, url }] : [];
  });
  if (targets.length) {
    tag = firstDub(await deps.device(targets), lang);
    if (tag) return tag;
  }
  // Indexeurs encore en cours côté serveur : un second regard quelques secondes plus tard.
  if (res.pending.length) {
    await deps.wait(6_000);
    res = await deps.streams(found.imdb, w);
    tag = firstDub(res.streams, lang);
    if (tag) return tag;
  }
  return null;
}

const isRec = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Réponse du serveur lue en prédiction (dates AAAA-MM-JJ, source https), ou null sans date. */
export function predictionOf(raw: unknown, at: number): VfPrediction | null {
  if (!isRec(raw) || raw.ok !== true || typeof raw.source !== 'string' || !raw.source.startsWith('https://')) return null;
  const episodes = (Array.isArray(raw.episodes) ? raw.episodes : []).filter(isRec).flatMap((e) =>
    typeof e.season === 'number' && typeof e.episode === 'number' && typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date)
      ? [{ season: e.season, episode: e.episode, date: e.date, sure: e.sure !== false }] : []);
  return episodes.length ? { at, episodes, platform: typeof raw.platform === 'string' ? raw.platform : '', source: raw.source } : null;
}

/** Question au serveur ; limite atteinte (429) : null, reposée dans une semaine ; autre échec : undefined. */
async function askPrediction(w: VfWatch, canon: Canon | null, now: number): Promise<VfPrediction | null | undefined> {
  try {
    const raw = await dubDate({ tmdbId: Number(w.key.slice(3)), lang: w.lang ?? 'fr', title: w.title, episodes: predictionEpisodes(canon, w.season, w.episode) });
    return predictionOf(raw, now);
  } catch (err) {
    return (err as { status?: number } | null)?.status === 429 ? null : undefined;
  }
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

let profileOf: () => string = () => 'default';
let foundHook: (f: VfFound) => void = () => undefined;
/** Branché par l'interface : profil courant et annonce d'une VF trouvée. */
export function configureVfChecks(o: { profile: () => string; onFound: (f: VfFound) => void }): void {
  profileOf = o.profile;
  foundHook = o.onFound;
}

/** Accès réels d'une recherche (searchDub) ; partagés avec les pastilles « VF » des fiches (dubAvail.ts). */
export function searchDeps(): Parameters<typeof searchDub>[1] {
  return {
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    streams: async (imdb, x) => {
      const ids = await episodeIds({ id: x.key.slice(3), season: x.season, episode: x.episode }, imdb);
      // Torrents sans lien demandés aussi : lastAddon n'appelle jamais le débrideur, on ne regarde que les noms.
      return fetchStreamsResult('tv', imdb, ids.season, ids.episode, { torrents: true, streamId: ids.streamId, altIds: ids.altIds });
    },
    device: async (targets) => {
      const out: Stream[] = [];
      await fetchDeviceStreams(targets, { onAddon: (_t, streams) => { out.push(...streams); } });
      return out;
    },
  };
}

function defaultDeps(): VfCheckDeps {
  return {
    now: () => Date.now(),
    today: localToday,
    profile: () => profileOf(),
    canon: (id) => fetchCanon(id),
    onFound: (f) => foundHook(f),
    predict: (w, canon) => askPrediction(w, canon, Date.now()),
    dubOf: (w) => searchDub(w, searchDeps()).catch(() => undefined),
  };
}
