/* Serveurs de médias de l'utilisateur (Plex, Jellyfin, Emby, dossiers de l'ordinateur ou du NAS), lus comme sources de lecture
 * (LAST-1667). Tout reste sur l'appareil : adresses, jetons et index ne sont jamais envoyés à Laststream ni à lastAddon. */

export type MediaServerKind = 'plex' | 'jellyfin' | 'emby' | 'folder' | 'webdav' | 'debrid' | 'kodi' | 'ftp';

export interface MediaServer {
  id: string;
  kind: MediaServerKind;
  /** Nom affiché (« Plex du salon »), modifiable. */
  name: string;
  /** Adresse de base du serveur, sans barre finale. Dossier : vide (le chemin reste dans l'app ordinateur). */
  url: string;
  /** Jeton d'accès (Plex : jeton du serveur ; Jellyfin/Emby : AccessToken ; WebDAV : mot de passe). Dossier : vide. */
  token: string;
  /** Jellyfin/Emby : identifiant de l'utilisateur ; WebDAV : nom d'utilisateur ; dossier : identifiant du dossier côté app ordinateur. */
  userId?: string;
  /** Plex : adresses connues du serveur, dans l'ordre d'essai (la première qui répond devient `url`). */
  uris?: string[];
  /** WebDAV : variante (partage d'un NAS, Nextcloud, pCloud), pour le logo et les textes. */
  dav?: 'webdav' | 'nextcloud' | 'pcloud';
  /** Débrideur : Real-Debrid, AllDebrid ou TorBox (bibliothèque du compte ; `token` : clé d'API). */
  debrid?: 'realdebrid' | 'alldebrid' | 'torbox';
  /** Dossier : chemin affiché (lecture seule, fourni par l'app ordinateur). */
  path?: string;
  /** Dossier : associations faites à la main (`chemin relatif` → `movie:123` / `tv:456`). */
  overrides?: Record<string, string>;
  enabled: boolean;
  addedAt: number;
  /** Rangé sous une extension dans Réglages > Sources : ses fichiers passent après ceux des extensions. */
  afterAddons?: boolean;
}

/** Fichier vidéo d'un serveur. `ref` : ce qu'il faut pour construire son adresse (clé de partie Plex, identifiants Jellyfin, chemin relatif d'un dossier). */
export interface MediaFile {
  ref: string;
  /** Jellyfin/Emby : identifiant de la source média (plusieurs versions d'un même film). */
  sourceId?: string;
  /** Plex : clé de la fiche (ratingKey) du film ou de l'épisode, pour lire ses repères d'intro et de générique. */
  item?: string;
  name: string;
  size?: number;
  height?: number;
  codec?: string;
  audio?: string;
  channels?: string;
  /** Langues audio, codes à deux lettres (`fr`, `en`…), quand le serveur les donne. */
  langs?: string[];
  container?: string;
  durationSec?: number;
  bitrateKbps?: number;
  hdr?: string[];
}

export interface IndexedTitle {
  type: 'movie' | 'tv';
  tmdb?: number;
  imdb?: string;
  tvdb?: number;
  title: string;
  year?: number;
  /** Identifiant de la fiche sur le serveur (ratingKey Plex, Id Jellyfin) ; dossier : chemin du dossier de la série ou du fichier. */
  key: string;
  /** Films (et épisodes des dossiers, voir `episodes`). */
  files?: MediaFile[];
  /** Dossiers seulement : épisodes connus, par « saison:épisode ». Plex/Jellyfin : lus à la demande. */
  episodes?: Record<string, MediaFile[]>;
}

/** Fichier d'un dossier qui n'a pas trouvé sa fiche (à associer à la main). */
export interface UnmatchedFile {
  ref: string;
  name: string;
  /** Ce que le nom a donné (titre, année, épisode), pour l'aide à l'association. */
  guess: string;
}

export interface ServerIndex {
  serverId: string;
  at: number;
  titles: IndexedTitle[];
  unmatched?: UnmatchedFile[];
}

export class MediaServerError extends Error {
  constructor(public code: 'network' | 'denied' | 'invalid' | 'unsupported' | 'other', message: string) {
    super(message);
    this.name = 'MediaServerError';
  }
}

export const KIND_LABEL: Record<MediaServerKind, string> = { plex: 'Plex', jellyfin: 'Jellyfin', emby: 'Emby', folder: 'Dossier', webdav: 'WebDAV', debrid: 'Débrideur', kodi: 'Kodi', ftp: 'FTP' };

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const s = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
export const n = (v: unknown): number | undefined => {
  const x = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof x === 'number' && Number.isFinite(x) ? x : undefined;
};
export const pos = (v: unknown): number | undefined => {
  const x = n(v);
  return x !== undefined && x > 0 && Number.isInteger(x) ? x : undefined;
};
export const imdbId = (v: unknown): string | undefined => {
  const m = /(tt\d{5,10})/.exec(s(v));
  return m ? m[1] : undefined;
};

/** Clé d'épisode `saison:épisode`. */
export const epKey = (season: number, episode: number): string => season + ':' + episode;

/** Code ISO 639-2 ou 639-1 (`fre`, `fra`, `fr`, `French`) → code à deux lettres, sinon chaîne vide. */
export function lang2(code: unknown): string {
  const c = s(code).trim().toLowerCase();
  if (!c) return '';
  const map: Record<string, string> = {
    fre: 'fr', fra: 'fr', french: 'fr', français: 'fr', eng: 'en', english: 'en', spa: 'es', spanish: 'es', ger: 'de', deu: 'de', german: 'de',
    ita: 'it', italian: 'it', jpn: 'ja', japanese: 'ja', kor: 'ko', korean: 'ko', por: 'pt', portuguese: 'pt', dut: 'nl', nld: 'nl', rus: 'ru',
    chi: 'zh', zho: 'zh', ara: 'ar', pol: 'pl', tur: 'tr', swe: 'sv', dan: 'da', nor: 'no', fin: 'fi', hin: 'hi',
  };
  if (map[c]) return map[c];
  return /^[a-z]{2}$/.test(c) ? c : '';
}
