/* Lecture d'un nom de torrent : titre, année, saison/épisode, qualité, langues. Volontairement simple (prototype). */

const VIDEO_EXT = /\.(mkv|mp4|avi|m4v|mov|wmv|ts|m2ts|webm)$/i;
const MIN_VIDEO_BYTES = 50 * 1024 * 1024;

const QUALITY = [
  [/\b(2160p|4k|uhd)\b/i, '2160p'],
  [/\b1080[pi]\b/i, '1080p'],
  [/\b720p\b/i, '720p'],
  [/\b(480p|576p|dvdrip|xvid)\b/i, 'SD'],
];
/** Copies filmées en salle ou tirées d'un exemplaire de travail. */
const CINEMA = /\b(cam|camrip|hdcam|ts|hdts|telesync|tc|telecine|scr|screener|dvdscr|bdscr)\b/i;
const LANGS = [
  [/\b(truefrench|french|vff|vfq|vf2|vfi|vf)\b/i, 'fr'],
  [/\b(multi)\b/i, 'multi'],
  [/\b(vostfr|subfrench)\b/i, 'vostfr'],
  [/\b(german|deutsch)\b/i, 'de'],
  [/\b(spanish|castellano|latino)\b/i, 'es'],
  [/\b(italian|ita)\b/i, 'it'],
  [/[а-яё]{3,}/i, 'ru'],
];
const EPISODE = /\bS(\d{1,2})[ ._-]?E(\d{1,3})\b|\b(\d{1,2})x(\d{2,3})\b/i;
const SEASON = /\bS(\d{1,2})\b|\b(?:saison|season)[ ._-]?(\d{1,2})\b/i;
const YEAR = /\b(19[3-9]\d|20[0-4]\d)\b/;
/** Premier mot « technique » : ce qui le suit n'appartient plus au titre. */
const STOP = /\b(2160p|1080[pi]|720p|480p|576p|4k|uhd|bluray|blu-ray|bdrip|brrip|web-?dl|webrip|hdtv|dvdrip|remux|x264|x265|h264|h265|hevc|xvid|truefrench|french|multi|vostfr|vff|vfq|vf2|vfi|subfrench|hdcam|camrip|telesync|hdts|screener|dvdscr|complete|integrale|proper|repack)\b/i;

const clean = (s) => s.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').replace(/[\s\-([]+$/g, '').trim();

/**
 * @param {string} name nom du torrent (ou du plus gros fichier)
 * @returns {{title:string, year?:number, kind:'movie'|'series', season?:number, episode?:number, quality:string, cinema:boolean, langs:string[]}}
 */
export function parseName(name) {
  const base = name.replace(VIDEO_EXT, '').replace(/^\[[^\]]*\]\s*/, '');
  const ep = EPISODE.exec(base);
  const se = ep ? null : SEASON.exec(base);
  const year = YEAR.exec(base);
  const stop = STOP.exec(base);
  const cuts = [ep?.index, se?.index, year?.index, stop?.index].filter((i) => typeof i === 'number' && i > 0);
  const title = clean(cuts.length ? base.slice(0, Math.min(...cuts)) : base);
  const quality = QUALITY.find(([re]) => re.test(base))?.[1] ?? 'inconnue';
  const langs = LANGS.filter(([re]) => re.test(base)).map(([, l]) => l);
  const out = { title, kind: ep || se ? 'series' : 'movie', quality, cinema: CINEMA.test(base.replace(/[._]/g, ' ')), langs };
  if (year) out.year = Number(year[1]);
  if (ep) { out.season = Number(ep[1] ?? ep[3]); out.episode = Number(ep[2] ?? ep[4]); }
  else if (se) out.season = Number(se[1] ?? se[2]);
  return out;
}

/**
 * Résumé d'un torrent d'après ses métadonnées : est-ce de la vidéo, quel est le fichier principal.
 * @param {{name:string, length?:number, files?:{path:string, length:number}[]}} meta
 */
export function describeTorrent(meta) {
  const files = meta.files?.length ? meta.files : [{ path: meta.name, length: meta.length ?? 0 }];
  const videos = files.filter((f) => VIDEO_EXT.test(f.path) && f.length >= MIN_VIDEO_BYTES);
  const size = files.reduce((n, f) => n + f.length, 0);
  if (!videos.length) return { video: false, size };
  const parsed = parseName(meta.name);
  return { video: true, size, videoFiles: videos.length, ...parsed };
}
