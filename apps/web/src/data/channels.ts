/* Chaînes YouTube et Twitch suivies (LAST-1738, flag PostHog « youtube-twitch »), chargé à la demande (hors démarrage).
 * La liste des chaînes suivies et les vidéos mises de côté vivent dans les réglages du profil (synchronisés entre appareils,
 * clés `channels` et `channelsLater`), avec une copie sur l'appareil pour un affichage immédiat. Les nouveautés viennent de
 * lt/channels/feed (flux RSS YouTube, lives Twitch) ; la lecture se fait dans les lecteurs officiels (voir channels/). */
import { auth, isServerMode } from './auth';
import { ltUrl } from './config';
import { requestJson } from './transport';
import * as api from './userApi';
import { applySeenSetting, SEEN_SETTING } from './videoSeen';

export type ChannelPlatform = 'yt' | 'tw';

export interface Channel {
  /** 'yt' : identifiant UC… ; 'tw' : login Twitch en minuscules. */
  p: ChannelPlatform;
  id: string;
  /** Nom affiché (coupé à NAME_MAX caractères). */
  n: string;
}

export interface LaterVideo {
  /** Identifiant de la vidéo YouTube. */
  id: string;
  /** Titre et chaîne (coupés). */
  t: string;
  c: string;
}

export interface FeedVideo {
  platform: 'yt';
  id: string;
  title: string;
  channelId: string;
  channel: string;
  published: string;
  thumb: string;
  views: number | null;
}

interface FeedLive {
  platform: 'tw';
  login: string;
  channel: string;
  title: string;
  game: string;
  viewers: number;
  startedAt: string;
  thumb: string;
}

export interface Feed {
  videos: FeedVideo[];
  lives: FeedLive[];
  names: Record<string, string>;
  twitch: boolean;
  partial: boolean;
}

export interface ResolvedChannel {
  platform: ChannelPlatform;
  id: string;
  name: string;
  avatar: string | null;
}

const YT_ID = /^UC[A-Za-z0-9_-]{22}$/;
const YT_VIDEO = /^[A-Za-z0-9_-]{11}$/;
const TW_LOGIN = /^[a-z0-9_]{3,25}$/;
/** Le serveur garde 4 Ko par réglage : 50 chaînes au plus (noms coupés), 25 vidéos mises de côté. */
export const MAX_CHANNELS = 50;
const MAX_LATER = 25;
const NAME_MAX = 32;
const SETTING_MAX_BYTES = 4000;
const KEY = 'channels';
const LATER_KEY = 'channelsLater';
const FEED_TTL_MS = 2 * 60e3;

const profileId = (): string => auth.profile?.id ?? 'local';
const storageKey = (k: string): string => `laststream.${k}.${profileId()}`;

export const isYoutubeVideoId = (id: string): boolean => YT_VIDEO.test(id);
export const isTwitchLogin = (login: string): boolean => TW_LOGIN.test(login);

/** Liste de chaînes propre : plateformes et identifiants valides, sans doublon, noms coupés, bornée. */
export function cleanChannels(raw: unknown): Channel[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Channel[] = [];
  for (const x of raw) {
    if (x === null || typeof x !== 'object') continue;
    const r = x as Record<string, unknown>;
    const p = r.p === 'tw' ? 'tw' : r.p === 'yt' ? 'yt' : null;
    const id = typeof r.id === 'string' ? (p === 'tw' ? r.id.toLowerCase() : r.id) : '';
    if (p === null || !(p === 'yt' ? YT_ID.test(id) : TW_LOGIN.test(id)) || seen.has(p + ':' + id)) continue;
    seen.add(p + ':' + id);
    out.push({ p, id, n: (typeof r.n === 'string' && r.n.trim() ? r.n.trim() : id).slice(0, NAME_MAX) });
    if (out.length >= MAX_CHANNELS) break;
  }
  return out;
}

/** Vidéos mises de côté : identifiants valides, sans doublon, bornées. */
export function cleanLater(raw: unknown): LaterVideo[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: LaterVideo[] = [];
  for (const x of raw) {
    if (x === null || typeof x !== 'object') continue;
    const r = x as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id : '';
    if (!YT_VIDEO.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, t: (typeof r.t === 'string' ? r.t : '').slice(0, 70), c: (typeof r.c === 'string' ? r.c : '').slice(0, 30) });
    if (out.length >= MAX_LATER) break;
  }
  return out;
}

/** Coupe une liste jusqu'à ce qu'elle tienne dans un réglage du serveur (les derniers ajouts partent en dernier). */
export function fitSetting<T>(list: T[]): T[] {
  let out = list;
  while (out.length > 0 && new TextEncoder().encode(JSON.stringify(out)).byteLength > SETTING_MAX_BYTES) out = out.slice(0, -1);
  return out;
}

function readLocal<T>(k: string, clean: (raw: unknown) => T[]): T[] {
  try {
    const raw = localStorage.getItem(storageKey(k));
    return raw ? clean(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function writeLocal(k: string, value: unknown): void {
  try {
    localStorage.setItem(storageKey(k), JSON.stringify(value));
  } catch {
    /* stockage indisponible : gardé en mémoire */
  }
}

let channels: Channel[] | null = null;
let later: LaterVideo[] | null = null;
let loadedFor = '';
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Abonnement aux changements (chaînes suivies ou vidéos mises de côté) ; renvoie la fonction de désabonnement. */
export function onChannelsChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const notify = (): void => listeners.forEach((fn) => { try { fn(); } catch { /* écouteur fautif ignoré */ } });

function ensureLocal(): void {
  if (loadedFor === profileId() && channels !== null && later !== null) return;
  loadedFor = profileId();
  channels = readLocal(KEY, cleanChannels);
  later = readLocal(LATER_KEY, cleanLater);
}

/** Chaînes suivies du profil (copie de l'appareil, relue sur le compte par loadChannels). */
export function getChannels(): Channel[] {
  ensureLocal();
  return channels ?? [];
}

/** Vidéos mises de côté (« À regarder plus tard »). */
export function getLaterVideos(): LaterVideo[] {
  ensureLocal();
  return later ?? [];
}

/** Relit les deux listes sur le compte (une fois par profil, sauf `force`). Hors ligne : la copie de l'appareil reste. */
export function loadChannels(force = false): Promise<void> {
  ensureLocal();
  if (!isServerMode()) return Promise.resolve();
  if (loading && !force) return loading;
  const id = profileId();
  loading = api.getSettings(id).then(({ settings }) => {
    if (id !== profileId()) return;
    if (settings[KEY] !== undefined) { channels = cleanChannels(settings[KEY]); writeLocal(KEY, channels); }
    if (settings[LATER_KEY] !== undefined) { later = cleanLater(settings[LATER_KEY]); writeLocal(LATER_KEY, later); }
    applySeenSetting(settings[SEEN_SETTING]);
    notify();
  }, () => undefined);
  return loading;
}

async function save(k: string, value: unknown[]): Promise<void> {
  writeLocal(k, value);
  notify();
  if (isServerMode()) await api.putSettings(profileId(), { [k]: value });
}

/** Suit une chaîne (en tête de liste). Renvoie false si la liste est pleine. */
export async function followChannel(ch: Channel): Promise<boolean> {
  const list = getChannels().filter((x) => !(x.p === ch.p && x.id === ch.id));
  if (list.length >= MAX_CHANNELS) return false;
  channels = fitSetting(cleanChannels([ch, ...list]));
  await save(KEY, channels);
  return true;
}

export async function unfollowChannel(p: ChannelPlatform, id: string): Promise<void> {
  channels = getChannels().filter((x) => !(x.p === p && x.id === id));
  await save(KEY, channels);
}

/** Ajoute plusieurs chaînes d'un coup (import des abonnements). Renvoie le nombre de chaînes ajoutées. */
export async function followMany(list: Channel[]): Promise<number> {
  const before = getChannels();
  const merged = fitSetting(cleanChannels([...before, ...list]));
  channels = merged;
  await save(KEY, channels);
  return merged.length - before.length;
}

export const isLaterVideo = (id: string): boolean => getLaterVideos().some((x) => x.id === id);

/** Met une vidéo de côté, ou l'enlève si elle y est déjà. Renvoie le nouvel état. */
export async function toggleLaterVideo(v: LaterVideo): Promise<boolean> {
  const list = getLaterVideos();
  const on = !list.some((x) => x.id === v.id);
  later = on ? fitSetting(cleanLater([v, ...list])) : list.filter((x) => x.id !== v.id);
  await save(LATER_KEY, later);
  return on;
}

/** Retire une vidéo vue de la liste (comme les films, une fois vue elle part). */
export async function removeLaterVideo(id: string): Promise<void> {
  if (!isLaterVideo(id)) return;
  later = getLaterVideos().filter((x) => x.id !== id);
  await save(LATER_KEY, later);
}

/**
 * Abonnements YouTube exportés par Google Takeout (subscriptions.csv : « Channel Id,Channel Url,Channel Title »).
 * Rien n'est lu sur le compte Google : le fichier reste sur l'appareil.
 */
export function parseTakeoutCsv(csv: string): Channel[] {
  const out: Channel[] = [];
  for (const line of csv.split(/\r?\n/)) {
    const m = /^\s*(UC[A-Za-z0-9_-]{22})\s*,\s*[^,]*,\s*(.*)$/.exec(line);
    if (!m) continue;
    const name = (m[2] ?? '').trim().replace(/^"|"$/g, '').replace(/""/g, '"');
    out.push({ p: 'yt', id: m[1] as string, n: name || (m[1] as string) });
  }
  return cleanChannels(out);
}

let feedCache: { key: string; at: number; feed: Promise<Feed> } | null = null;

/** Nouveautés des chaînes suivies (gardées deux minutes). Rien de suivi : réponse vide sans appel. */
export function loadFeed(force = false): Promise<Feed> {
  const list = getChannels();
  const yt = list.filter((c) => c.p === 'yt').map((c) => c.id);
  const tw = list.filter((c) => c.p === 'tw').map((c) => c.id);
  if (!yt.length && !tw.length) return Promise.resolve({ videos: [], lives: [], names: {}, twitch: false, partial: false });
  const key = yt.join(',') + '|' + tw.join(',');
  if (!force && feedCache && feedCache.key === key && Date.now() - feedCache.at < FEED_TTL_MS) return feedCache.feed;
  const feed = requestJson<Feed>(ltUrl('channels/feed', { yt: yt.join(','), tw: tw.join(',') }), { timeoutMs: 15_000 });
  feedCache = { key, at: Date.now(), feed };
  feed.catch(() => { if (feedCache?.feed === feed) feedCache = null; });
  return feed;
}

/** Live ou première prévus (lt/channels/upcoming). */
export interface UpcomingItem {
  platform: ChannelPlatform;
  /** YouTube : identifiant de la vidéo ; Twitch : identifiant du créneau. */
  id: string;
  /** YouTube : identifiant UC… ; Twitch : login. */
  channelId: string;
  channel: string;
  title: string;
  start: string;
  category: string;
  thumb: string;
  premiere: boolean;
}

const UPCOMING_TTL_MS = 5 * 60e3;
let upcomingCache: { key: string; at: number; items: Promise<UpcomingItem[]> } | null = null;

/** Prochaines diffusions des chaînes suivies (7 jours), gardées 5 minutes. Rejette si le serveur ne répond pas. */
export function loadUpcoming(): Promise<UpcomingItem[]> {
  const list = getChannels();
  const yt = list.filter((c) => c.p === 'yt').map((c) => c.id);
  const tw = list.filter((c) => c.p === 'tw').map((c) => c.id);
  if (!yt.length && !tw.length) return Promise.resolve([]);
  const key = yt.join(',') + '|' + tw.join(',');
  if (upcomingCache && upcomingCache.key === key && Date.now() - upcomingCache.at < UPCOMING_TTL_MS) return upcomingCache.items;
  const items = requestJson<{ items?: UpcomingItem[] }>(ltUrl('channels/upcoming', { yt: yt.join(','), tw: tw.join(',') }), { timeoutMs: 20_000 })
    .then((r) => (Array.isArray(r?.items) ? r.items : []));
  upcomingCache = { key, at: Date.now(), items };
  items.catch(() => { if (upcomingCache?.items === items) upcomingCache = null; });
  return items;
}

export interface VideosPage {
  videos: FeedVideo[];
  /** Il reste des vidéos plus anciennes. */
  more: boolean;
  partial: boolean;
}

/** Onglet Vidéos : toutes les vidéos des chaînes YouTube suivies, plus récentes d'abord, à partir de `offset`. */
export async function loadMoreVideos(offset: number): Promise<VideosPage> {
  const yt = getChannels().filter((c) => c.p === 'yt').map((c) => c.id);
  if (!yt.length) return { videos: [], more: false, partial: false };
  return requestJson<VideosPage>(ltUrl('channels/videos', { yt: yt.join(','), offset: String(offset) }), { timeoutMs: 30_000 });
}

/** Une adresse, un @pseudo ou un login devient une chaîne (nom, image). Lève si elle est introuvable. */
export function resolveChannel(q: string, prefer: ChannelPlatform): Promise<ResolvedChannel> {
  return requestJson<ResolvedChannel>(ltUrl('channels/resolve', { q, p: prefer }), { timeoutMs: 15_000 });
}

// ---------- Avatars, recherche et découverte ----------

/** Chaîne proposée par la recherche ou la découverte. */
export interface ChannelHit {
  platform: ChannelPlatform;
  id: string;
  name: string;
  avatar: string | null;
  meta: string;
  live: boolean;
}

export interface ChannelHits {
  hits: ChannelHit[];
  /** Twitch est configuré sur le serveur (sinon la recherche Twitch ne répond rien). */
  twitch: boolean;
}

/** Thèmes de la découverte YouTube (identifiants compris par lt/channels/browse). */
export const YT_THEMES = ['sciences', 'jeux', 'humour', 'cuisine', 'tech', 'histoire', 'cinema', 'musique', 'actu', 'sport'] as const;

export function searchChannels(q: string, p: ChannelPlatform): Promise<ChannelHits> {
  return requestJson<ChannelHits>(ltUrl('channels/search', { q, p }), { timeoutMs: 15_000 }).then((r) => { rememberAvatars(r.hits); return r; });
}

export function browseChannels(p: ChannelPlatform, cat = ''): Promise<ChannelHits> {
  return requestJson<ChannelHits>(ltUrl('channels/browse', p === 'tw' ? { p } : { p, cat }), { timeoutMs: 15_000 }).then((r) => { rememberAvatars(r.hits); return r; });
}

/** Avatars connus sur l'appareil (identifiant → [adresse, date]) : hors des réglages du profil, limités à 4 Ko. */
// v3 : les images YouTube ont plus de sources sur le serveur ; les « pas d'image » gardés avant sont oubliés.
const AVATARS_KEY = 'laststream.channelAvatars.v3';
const AVATAR_TTL_MS = 7 * 24 * 3600e3;
const AVATAR_RETRY_MS = 6 * 3600e3;
let avatars: Record<string, [string, number]> | null = null;
let avatarsLoading: Promise<boolean> | null = null;
let avatarsTriedAt = 0;

function avatarMap(): Record<string, [string, number]> {
  if (avatars) return avatars;
  try {
    for (const old of ['laststream.channelAvatars', 'laststream.channelAvatars.v2']) localStorage.removeItem(old);
    const raw: unknown = JSON.parse(localStorage.getItem(AVATARS_KEY) || '{}');
    avatars = raw && typeof raw === 'object' ? (raw as Record<string, [string, number]>) : {};
  } catch {
    avatars = {};
  }
  return avatars;
}

function saveAvatars(): void {
  try { localStorage.setItem(AVATARS_KEY, JSON.stringify(avatarMap())); } catch { /* stockage plein ou indisponible */ }
}

/** Image d'une chaîne (identifiant UC… ou login Twitch), si on la connaît. */
export function avatarOf(id: string): string | null {
  const v = avatarMap()[id];
  return Array.isArray(v) && typeof v[0] === 'string' && v[0].startsWith('https://') ? v[0] : null;
}

/** Garde les images reçues avec des résultats de recherche ou une chaîne résolue. */
export function rememberAvatars(list: { id: string; avatar: string | null }[]): void {
  const map = avatarMap();
  let changed = false;
  for (const x of list) {
    if (x.avatar && x.avatar.startsWith('https://') && map[x.id]?.[0] !== x.avatar) { map[x.id] = [x.avatar, Date.now()]; changed = true; }
  }
  if (changed) saveAvatars();
}

/** Demande les images manquantes (ou vieilles d'une semaine) des chaînes suivies. Renvoie true si de nouvelles sont arrivées. */
export function loadAvatars(): Promise<boolean> {
  if (avatarsLoading) return avatarsLoading;
  const map = avatarMap();
  const now = Date.now();
  const stale = getChannels().filter((c) => { const v = map[c.id]; return !v || now - v[1] > AVATAR_TTL_MS; });
  if (!stale.length || now - avatarsTriedAt < 60e3) return Promise.resolve(false);
  avatarsTriedAt = now;
  const yt = stale.filter((c) => c.p === 'yt').slice(0, 20).map((c) => c.id);
  const tw = stale.filter((c) => c.p === 'tw').map((c) => c.id);
  avatarsLoading = requestJson<Record<string, string>>(ltUrl('channels/avatars', { yt: yt.join(','), tw: tw.join(',') }), { timeoutMs: 20_000 })
    .then((got) => {
      const list = Object.entries(got || {}).map(([id, avatar]) => ({ id, avatar }));
      // Sans image (chaîne sans avatar, page illisible) : on réessaie dans quelques heures, pas à chaque page.
      for (const c of [...yt, ...tw]) if (!got?.[c] && !map[c]) map[c] = ['', now - AVATAR_TTL_MS + AVATAR_RETRY_MS];
      rememberAvatars(list);
      saveAvatars();
      return list.length > 0;
    }, () => false)
    .finally(() => { avatarsLoading = null; });
  return avatarsLoading;
}

/** Tests : oublie l'état en mémoire. */
export function resetChannelsForTests(): void {
  upcomingCache = null;
  channels = null;
  later = null;
  loadedFor = '';
  loading = null;
  feedCache = null;
  avatars = null;
  avatarsLoading = null;
  avatarsTriedAt = 0;
  listeners.clear();
}
