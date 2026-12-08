/* Lecture des noms de fichiers d'un dossier (NAS, disque) : titre, année, saison et épisode, et identifiants des fichiers .nfo
 * (Kodi, Jellyfin, Emby, tinyMediaManager). Fonctions pures, testées. */
import { imdbId, pos } from './types';

export const VIDEO_EXT = /\.(mkv|mp4|m4v|avi|mov|wmv|ts|m2ts|mts|webm|mpg|mpeg|flv|ogv|divx|iso)$/i;

export interface NameGuess {
  type: 'movie' | 'tv';
  title: string;
  year?: number;
  season?: number;
  episode?: number;
  /** Deuxième épisode d'un fichier double (`S01E01E02`, `S01E01-E02`). */
  episodeEnd?: number;
}

/** Mots de release qui terminent le titre (qualité, source, codec, langue…). */
const STOP = /^(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr|hdr10|dv|bluray|blu|bdrip|brrip|remux|web|webdl|webrip|hdtv|dvdrip|dvd|hdrip|x264|x265|h264|h265|hevc|avc|av1|10bit|aac|ac3|eac3|dts|truehd|atmos|ddp|dd|multi|vff|vfq|vf|vfi|vostfr|vo|truefrench|french|subfrench|proper|repack|extended|unrated|remastered|imax|internal|limited|complete|integrale|intégrale)$/i;

const SEASON_DIR = /^(?:season|saison|staffel|temporada|stagione|s)\s*0*(\d{1,3})$/i;
const SPECIALS_DIR = /^(specials?|extras?|bonus|featurettes?|behind the scenes|deleted scenes|trailers?|samples?)$/i;

/** Nom sans extension, séparateurs de release remplacés par des espaces. */
/** Premier groupe capturé par `re` dans `text`, vide sans correspondance. */
const firstGroup = (re: RegExp, text: string): string => re.exec(text)?.[1] ?? '';

function cleanName(name = ''): string {
  return name.replace(VIDEO_EXT, '').replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Titre lisible : coupe avant les mots de release, retire crochets et groupes en fin. */
function titleOf(words = ''): string {
  const cut = words.replace(/\[[^\]]*\]|\{[^}]*\}/g, ' ').replace(/\((?!\d{4}\))[^)]*\)/g, ' ').split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (const w of cut) {
    if (STOP.test(w.replace(/[^\p{L}\p{N}]/gu, ''))) break;
    out.push(w);
  }
  return out.join(' ').replace(/\s*-\s*$/, '').replace(/^\s*-\s*/, '').replace(/[\s\-([{]+$/g, '').trim();
}

/** Année plausible (1900 à l'an prochain). */
function yearIn(text: string): { year: number; index: number } | null {
  const max = new Date().getFullYear() + 1;
  const re = /(?:^|[\s([])((?:19|20)\d{2})(?=$|[\s)\]])/g;
  let found: { year: number; index: number } | null = null;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const digits = m[1] ?? '';
    const y = Number(digits);
    const at = m.index + m[0].indexOf(digits);
    // La dernière année du nom (« 2001 l'odyssée de l'espace 1968 » → 1968), sauf en tout début.
    if (y >= 1900 && y <= max && at > 0) found = { year: y, index: at };
  }
  return found;
}

/**
 * Devine ce que contient un fichier d'après son nom et ses dossiers parents (`Séries/Dark/Saison 1/Dark.S01E02.mkv`).
 * `rel` : chemin relatif au dossier ajouté, séparateur `/`.
 */
export function guessFromPath(rel: string): NameGuess {
  const parts = rel.split('/').filter(Boolean);
  const file = parts[parts.length - 1] ?? '';
  const dirs = parts.slice(0, -1);
  const clean = cleanName(file);
  const ep = /^(.*?)(?:^|[\s-])s(\d{1,3})\s?e(\d{1,4})(?:\s?-?\s?e?(\d{1,4}))?(?=\b|\D|$)/i.exec(clean)
    ?? /^(.*?)(?:^|[\s-])(\d{1,2})x(\d{2,3})(?=\b|\D|$)/i.exec(clean);
  if (ep) {
    const season = Number(ep[2]);
    const episode = Number(ep[3]);
    const end = ep[4] ? Number(ep[4]) : undefined;
    let title = titleOf(ep[1]);
    const yearHit = yearIn(title);
    let year = yearHit?.year;
    if (yearHit) title = title.slice(0, yearHit.index).replace(/[\s(-]+$/g, '').trim();
    // Titre absent du fichier (« S01E02.mkv », « 01x02 - Pilote.mkv ») : dossier de la série, au-dessus d'un dossier de saison.
    if (!title) {
      const showDir = [...dirs].reverse().find((d) => !SEASON_DIR.test(d.trim()) && !SPECIALS_DIR.test(d.trim()));
      if (showDir) {
        const c = cleanName(showDir);
        const y = yearIn(c);
        title = titleOf(y ? c.slice(0, y.index) : c);
        year = y?.year;
      }
    }
    return { type: 'tv', title, ...(year ? { year } : {}), season, episode, ...(end && end > episode ? { episodeEnd: end } : {}) };
  }
  const yearHit = yearIn(clean);
  let title = titleOf(yearHit ? clean.slice(0, yearHit.index) : clean);
  let year = yearHit?.year;
  // Nom de fichier sans titre lisible (« video.mkv », « BDMV ») : le dossier du film.
  if ((!title || /^(movie|film|video|main|title\s*\d+)$/i.test(title)) && dirs.length) {
    const c = cleanName(dirs[dirs.length - 1]);
    const y = yearIn(c);
    title = titleOf(y ? c.slice(0, y.index) : c);
    year = y?.year ?? year;
  }
  return { type: 'movie', title, ...(year ? { year } : {}) };
}

export interface NfoIds {
  tmdb?: number;
  imdb?: string;
  tvdb?: number;
  /** `tvshow` (fiche de série), `episodedetails`, `movie`. */
  root?: string;
  season?: number;
  episode?: number;
}

/** Identifiants d'un .nfo (XML Kodi, ou simple texte avec un lien IMDb / TMDB). */
export function parseNfo(text: string): NfoIds {
  const out: NfoIds = {};
  const root = firstGroup(/<\s*(movie|tvshow|episodedetails)\b/i, text);
  if (root) out.root = root.toLowerCase();
  const tag = (name: string): string => (new RegExp('<\\s*' + name + '\\b[^>]*>\\s*([^<]+?)\\s*<\\s*/\\s*' + name + '\\s*>', 'i').exec(text)?.[1] ?? '');
  const unique = (type: string): string => (new RegExp('<\\s*uniqueid\\b[^>]*type\\s*=\\s*["\']' + type + '["\'][^>]*>\\s*([^<]+?)\\s*<', 'i').exec(text)?.[1] ?? '');
  const tmdb = pos(unique('tmdb') || tag('tmdbid') || /themoviedb\.org\/(?:movie|tv)\/(\d+)/i.exec(text)?.[1]);
  const imdb = imdbId(unique('imdb') || tag('imdbid') || tag('imdb_id') || /imdb\.com\/title\/(tt\d+)/i.exec(text)?.[1] || (/^tt\d+$/.test(tag('id')) ? tag('id') : ''));
  const tvdb = pos(unique('tvdb') || tag('tvdbid'));
  if (tmdb) out.tmdb = tmdb;
  if (imdb) out.imdb = imdb;
  if (tvdb) out.tvdb = tvdb;
  const season = Number(tag('season'));
  const episode = Number(tag('episode'));
  if (out.root === 'episodedetails' && Number.isInteger(season) && season >= 0 && Number.isInteger(episode) && episode > 0) {
    out.season = season;
    out.episode = episode;
  }
  return out;
}

/** Ressemblance de deux titres (0 à 1) : mots communs, accents et ponctuation ignorés. */
export function titleSimilarity(a: string, b: string): number {
  const norm = (x: string): string[] => x.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
  const wa = norm(a);
  const wb = norm(b);
  if (!wa.length || !wb.length) return 0;
  if (wa.join(' ') === wb.join(' ')) return 1;
  const sb = new Set(wb);
  const common = wa.filter((w) => sb.has(w)).length;
  return (2 * common) / (wa.length + wb.length);
}
