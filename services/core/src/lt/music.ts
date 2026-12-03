import { isRecord } from '../sources/http.js';
import { digest, getJson, LtError, type LtContext } from './context.js';

/*
 * « C'est quoi cette musique ? » (LAST-1722), version gratuite : pas de reconnaissance du son (tous les services sont
 * payants en usage commercial). On sert la bande originale du titre, lue dans l'API publique iTunes Search (gratuite,
 * sans clé, prévue pour renvoyer vers Apple Music), avec l'extrait de 30 s de chaque morceau. L'appareil compare ensuite
 * l'empreinte sonore de la scène à ces extraits (apps/web/src/music) : rien n'est envoyé, rien n'est payé.
 */

const ITUNES_BASE = 'https://itunes.apple.com';
/** Bande originale gardée une semaine en mémoire ; « rien trouvé » un jour (une BO peut sortir après le film). */
const SOUNDTRACK_TTL_MS = 7 * 24 * 3600e3;
const SOUNDTRACK_EMPTY_TTL_MS = 24 * 3600e3;
/** Albums retenus au plus (chansons et musique originale sont souvent deux albums), morceaux renvoyés au plus. */
const MAX_ALBUMS = 2;
const MAX_TRACKS = 80;
const MAX_TEXT = 200;
const MAX_TITLE_QUERY = 120;

export interface SoundtrackAlbum {
  name: string;
  artist: string;
  url: string | null;
  artwork: string | null;
  year: number | null;
}

export interface SoundtrackTrack {
  /** 'am:<identifiant Apple Music>'. */
  trackId: string;
  title: string;
  artist: string;
  /** Lien Apple Music du morceau. */
  url: string | null;
  /** Extrait de 30 s (AAC), lu par l'appareil à travers /music/preview. */
  preview: string | null;
  album: number;
  number: number;
  seconds: number | null;
}

export interface Soundtrack {
  albums: SoundtrackAlbum[];
  tracks: SoundtrackTrack[];
}

/** Ce que l'app connaît du titre : sa clé (film ou épisode), ses noms et son année. */
export interface MusicTitle {
  type: 'movie' | 'tv';
  tmdbId: number;
  season: number;
  episode: number;
  name: string;
  original: string;
  year: number | null;
  country: string;
}

/** Texte comparable : minuscules, sans accents, ponctuation en espaces. */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const SOUNDTRACK_WORDS = /\b(soundtrack|original motion picture|original score|original series|music from|music inspired|bande originale|banda sonora|colonna sonora|filmmusik|ost|score)\b/;

/** Le nom d'album contient-il le titre, mot pour mot ? */
function containsTitle(album: string, title: string): boolean {
  if (title === '') return false;
  return ` ${album} `.includes(` ${title} `);
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim().slice(0, MAX_TEXT) : '');
const appleUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !/(^|\.)(music|itunes)\.apple\.com$/.test(url.hostname)) return null;
    url.searchParams.delete('uo');
    return url.href.slice(0, 500);
  } catch {
    return null;
  }
};

/** Hôtes des extraits iTunes (audio-ssl.itunes.apple.com, *.mzstatic.com) : seuls servis par /music/preview. */
const PREVIEW_HOST = /^(audio-ssl\.itunes\.apple\.com|[a-z0-9-]+\.mzstatic\.com)$/;
/** Taille maximale d'un extrait (30 s d'AAC font ~1 Mo). */
export const PREVIEW_MAX_BYTES = 3 * 1024 * 1024;

/** Adresse d'un extrait iTunes acceptée (https, hôte d'Apple), sinon null. */
export function previewUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 600) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
    return PREVIEW_HOST.test(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Albums de bande originale d'un titre parmi des résultats iTunes : le nom contient le titre (ou le titre d'origine) et
 * dit « soundtrack » (ou le genre est Soundtrack) ; l'année proche de celle du film compte en plus. Meilleurs d'abord.
 */
export function pickAlbums(results: unknown, title: MusicTitle): { id: number; album: SoundtrackAlbum }[] {
  if (!isRecord(results) || !Array.isArray(results.results)) return [];
  const names = [...new Set([normalize(title.name), normalize(title.original)].filter((n) => n.length > 0))];
  const scored: { id: number; album: SoundtrackAlbum; score: number }[] = [];
  for (const raw of results.results) {
    if (!isRecord(raw) || raw.wrapperType !== 'collection' || typeof raw.collectionId !== 'number') continue;
    const name = text(raw.collectionName);
    const plain = normalize(name);
    if (!names.some((n) => containsTitle(plain, n))) continue;
    const genre = typeof raw.primaryGenreName === 'string' && /soundtrack|bande originale/i.test(raw.primaryGenreName);
    if (!genre && !SOUNDTRACK_WORDS.test(plain)) continue;
    const year = typeof raw.releaseDate === 'string' ? Number(raw.releaseDate.slice(0, 4)) || null : null;
    let score = genre ? 2 : 1;
    if (SOUNDTRACK_WORDS.test(plain)) score += 1;
    if (title.type === 'movie' && title.year !== null && year !== null) {
      const gap = Math.abs(year - title.year);
      score += gap <= 1 ? 3 : gap <= 3 ? 1 : -3;
    }
    if (title.type === 'tv' && title.season > 0 && new RegExp(`\\b(season|saison|temporada|staffel|volume|vol) ${title.season}\\b|\\b${title.season}\\b`).test(plain)) score += 2;
    // Mieux vaut l'album dont le nom est presque le titre que « Le titre : un hommage » ou une compilation.
    score -= Math.min(2, Math.max(0, plain.split(' ').length - 8) / 4);
    const artwork = typeof raw.artworkUrl100 === 'string' && raw.artworkUrl100.startsWith('https://') ? raw.artworkUrl100.replace('100x100bb', '200x200bb') : null;
    scored.push({ id: raw.collectionId, score, album: { name, artist: text(raw.artistName), url: appleUrl(raw.collectionViewUrl), artwork, year } });
  }
  return scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_ALBUMS);
}

/** Morceaux d'un album (réponse de lookup iTunes), dans l'ordre des disques et des pistes. */
export function parseTracks(lookup: unknown, album: number): SoundtrackTrack[] {
  if (!isRecord(lookup) || !Array.isArray(lookup.results)) return [];
  const out: (SoundtrackTrack & { disc: number })[] = [];
  for (const raw of lookup.results) {
    if (!isRecord(raw) || raw.wrapperType !== 'track' || raw.kind !== 'song' || typeof raw.trackId !== 'number') continue;
    const title = text(raw.trackName);
    const artist = text(raw.artistName);
    if (title === '') continue;
    out.push({
      trackId: `am:${raw.trackId}`,
      title,
      artist,
      url: appleUrl(raw.trackViewUrl),
      preview: previewUrl(raw.previewUrl),
      album,
      number: typeof raw.trackNumber === 'number' ? raw.trackNumber : 0,
      disc: typeof raw.discNumber === 'number' ? raw.discNumber : 1,
      seconds: typeof raw.trackTimeMillis === 'number' ? Math.round(raw.trackTimeMillis / 1000) : null,
    });
  }
  return out.sort((a, b) => a.disc - b.disc || a.number - b.number).map(({ disc: _disc, ...track }) => track);
}

/** Bande originale du titre (iTunes Search), gardée une semaine ; un échec d'iTunes donne une liste vide. */
export async function soundtrackOf(ctx: LtContext, title: MusicTitle): Promise<Soundtrack> {
  const key = `music:soundtrack:v1:${title.country}:${title.type}:${digest([title.name, title.original, title.year, title.type === 'tv' ? title.season : 0])}`;
  const load = async (): Promise<Soundtrack> => {
    const term = title.original !== '' && title.original !== title.name ? title.original : title.name;
    const search = await getJson(ctx, `${ITUNES_BASE}/search?${new URLSearchParams({ term, media: 'music', entity: 'album', limit: '25', country: title.country })}`);
    let picked = pickAlbums(search, title);
    if (picked.length === 0 && term !== title.name) {
      picked = pickAlbums(await getJson(ctx, `${ITUNES_BASE}/search?${new URLSearchParams({ term: title.name, media: 'music', entity: 'album', limit: '25', country: title.country })}`), title);
    }
    const albums = picked.map((x) => x.album);
    const lists = await Promise.all(
      picked.map((x, i) =>
        getJson(ctx, `${ITUNES_BASE}/lookup?${new URLSearchParams({ id: String(x.id), entity: 'song', limit: '200', country: title.country })}`)
          .then((json) => parseTracks(json, i))
          .catch(() => []),
      ),
    );
    const seen = new Set<string>();
    const tracks: SoundtrackTrack[] = [];
    for (const track of lists.flat()) {
      const same = normalize(`${track.artist} ${track.title}`);
      if (seen.has(same)) continue;
      seen.add(same);
      tracks.push(track);
      if (tracks.length >= MAX_TRACKS) break;
    }
    return { albums, tracks };
  };
  try {
    return await ctx.state.cache.get<Soundtrack>(key, (value) => (value.tracks.length > 0 ? SOUNDTRACK_TTL_MS : SOUNDTRACK_EMPTY_TTL_MS), load, {
      provider: 'itunes',
      l2: false,
    });
  } catch (err) {
    if (err instanceof LtError) {
      console.warn(`[lt][music] bande originale indisponible (${err.code})`);
      return { albums: [], tracks: [] };
    }
    throw err;
  }
}

/** Titre lu dans l'URL et la requête (GET /music/:type/:id). Toute anomalie : 400 invalid_title. */
export function parseMusicTitle(type: string, id: string, query: Record<string, string>): MusicTitle {
  const invalid = (): never => {
    throw new LtError(400, 'invalid_title');
  };
  if (type !== 'movie' && type !== 'tv') return invalid();
  if (!/^\d{1,9}$/.test(id)) return invalid();
  const num = (raw: string | undefined, max: number): number => {
    if (raw === undefined || raw === '') return 0;
    if (!/^\d{1,5}$/.test(raw)) return invalid();
    const n = Number(raw);
    return n > max ? invalid() : n;
  };
  const season = type === 'tv' ? num(query.s, 999) : 0;
  const episode = type === 'tv' ? num(query.e, 9999) : 0;
  const name = (query.q ?? '').trim().slice(0, MAX_TITLE_QUERY);
  const original = (query.oq ?? '').trim().slice(0, MAX_TITLE_QUERY);
  if (name === '' && original === '') return invalid();
  const yearRaw = query.y ?? '';
  const year = /^\d{4}$/.test(yearRaw) ? Number(yearRaw) : null;
  const country = /^[a-z]{2}$/i.test(query.country ?? '') ? (query.country as string).toUpperCase() : 'US';
  return { type, tmdbId: Number(id), season, episode, name: name || original, original: original || name, year, country };
}
