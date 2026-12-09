import { runtimeEnv } from '../platform/index.js';
import { isRecord } from '../sources/http.js';
import { getJson, LtError, ltRequest, type LtContext } from './context.js';

/*
 * Chaînes YouTube et Twitch suivies (LAST-1738, flag PostHog « youtube-twitch »). Tout est gratuit à l'usage :
 * - YouTube : le flux RSS public de chaque chaîne (15 dernières vidéos, sans clé ni quota). Une adresse ou un @pseudo
 *   se résout par l'API YouTube Data (clé gratuite, YOUTUBE_API_KEY, 1 unité de quota) si elle est configurée, sinon
 *   par la page publique de la chaîne (identifiant canonique).
 * - Twitch : l'API Helix avec un jeton d'application (TWITCH_CLIENT_ID et TWITCH_CLIENT_SECRET, application Twitch
 *   gratuite) dit qui est en direct. Sans ces réglages, les chaînes Twitch restent suivies mais l'état « en direct »
 *   n'est pas connu.
 *   Leur image vient alors de la page publique de la chaîne (balise Open Graph), comme pour YouTube.
 * La lecture se fait toujours dans les lecteurs officiels intégrés (publicités et règles des plateformes respectées) :
 * le serveur ne relaie aucune vidéo.
 */

const YT_ID = /^UC[A-Za-z0-9_-]{22}$/;
const YT_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YT_HANDLE = /^@?([A-Za-z0-9._-]{3,30})$/;
const TW_LOGIN = /^[A-Za-z0-9_]{3,25}$/;

/** Chaînes lues par requête au plus (le reste est ignoré) : borne aussi les sous-requêtes d'un Worker. */
export const MAX_YT_CHANNELS = 40;
export const MAX_TW_CHANNELS = 100;
const YT_CONCURRENCY = 6;
/** Vidéos gardées par chaîne (le flux en donne 15) et dans la réponse. */
const PER_CHANNEL = 15;
const MAX_VIDEOS = 120;
const FEED_TTL_MS = 20 * 60e3;
const FEED_EMPTY_TTL_MS = 5 * 60e3;
/** Liste « Vidéos » d'une chaîne (100 dernières, page publique) : relue toutes les 6 h. */
const UPLOADS_TTL_MS = 6 * 3600e3;
/** Vidéos par page du défilement infini de l'onglet Vidéos. */
const MORE_PAGE = 48;
const MAX_OFFSET = 5000;
const LIVE_TTL_MS = 60e3;
const RESOLVE_TTL_MS = 7 * 24 * 3600e3;
const MAX_TEXT = 200;
const RSS_MAX_BYTES = 1024 * 1024;
const PAGE_MAX_BYTES = 4 * 1024 * 1024;
/** Avatars lus au plus par requête sans clé YouTube ni application Twitch (une page publique par chaîne) : le reste vient aux appels suivants. */
export const MAX_AVATARS = 20;
const AVATAR_TTL_MS = 7 * 24 * 3600e3;
const AVATAR_MISS_TTL_MS = 24 * 3600e3;
/** Image YouTube introuvable : nouvel essai au bout d'une heure ; recherches de secours au plus par requête. */
const YT_AVATAR_MISS_TTL_MS = 3600e3;
const YT_AVATAR_SEARCHES = 6;

export type ChannelPlatform = 'yt' | 'tw';

export interface ChannelInfo {
  platform: ChannelPlatform;
  /** YouTube : identifiant UC… ; Twitch : login en minuscules. */
  id: string;
  name: string;
  avatar: string | null;
}

export interface ChannelVideo {
  platform: 'yt';
  id: string;
  title: string;
  channelId: string;
  channel: string;
  published: string;
  thumb: string;
  views: number | null;
}

export interface ChannelLive {
  platform: 'tw';
  login: string;
  channel: string;
  title: string;
  game: string;
  viewers: number;
  startedAt: string;
  thumb: string;
}

export interface ChannelFeed {
  videos: ChannelVideo[];
  lives: ChannelLive[];
  /** Nom des chaînes lues (YouTube : titre du flux). */
  names: Record<string, string>;
  /** L'état « en direct » de Twitch est connu (application Twitch configurée sur le serveur). */
  twitch: boolean;
  /** Des chaînes n'ont pas pu être lues cette fois (limite de lectures nouvelles par requête) : relire plus tard. */
  partial: boolean;
}

export function text(value: string | undefined, max = MAX_TEXT): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Décode les entités XML et HTML courantes d'un texte de flux ou de page. */
export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, code: string) => {
    const c = code.toLowerCase();
    if (c === 'amp') return '&';
    if (c === 'lt') return '<';
    if (c === 'gt') return '>';
    if (c === 'quot') return '"';
    if (c === 'apos') return "'";
    const n = c.startsWith('#x') ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
  });
}

const tag = (xml: string, name: string): string | undefined => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? decodeEntities(m[1] ?? '') : undefined;
};

/**
 * Vidéos d'un flux RSS de chaîne YouTube, les plus récentes d'abord. Les Shorts (lien /shorts/) sont écartés : ils
 * n'ont rien à faire dans « Nouvelles vidéos » sur une télé.
 */
export function parseYoutubeFeed(xml: string): { name: string; videos: ChannelVideo[] } {
  const head = xml.split('<entry>')[0] ?? '';
  const name = text(tag(head, 'title'));
  const videos: ChannelVideo[] = [];
  for (const entry of xml.split('<entry>').slice(1)) {
    const id = tag(entry, 'yt:videoId')?.trim() ?? '';
    const channelId = tag(entry, 'yt:channelId')?.trim() ?? '';
    if (!YT_VIDEO_ID.test(id) || !YT_ID.test(channelId)) continue;
    const link = /<link[^>]*href="([^"]+)"/.exec(entry)?.[1] ?? '';
    if (link.includes('/shorts/')) continue;
    const published = tag(entry, 'published')?.trim() ?? '';
    if (Number.isNaN(Date.parse(published))) continue;
    const viewsRaw = /<media:statistics[^>]*views="(\d+)"/.exec(entry)?.[1];
    videos.push({
      platform: 'yt',
      id,
      title: text(tag(entry, 'title')),
      channelId,
      channel: text(tag(/<author>([\s\S]*?)<\/author>/.exec(entry)?.[1] ?? '', 'name')) || name,
      published: new Date(published).toISOString(),
      thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
      views: viewsRaw === undefined ? null : Number(viewsRaw),
    });
  }
  videos.sort((a, b) => b.published.localeCompare(a.published));
  return { name, videos };
}

/** Une entrée de l'utilisateur (adresse, @pseudo, identifiant) lue comme une chaîne YouTube ou Twitch, sinon null. */
export type ChannelInput =
  | { platform: 'yt'; kind: 'id'; value: string }
  | { platform: 'yt'; kind: 'handle'; value: string }
  | { platform: 'yt'; kind: 'path'; value: string }
  | { platform: 'tw'; kind: 'login'; value: string };

export function parseChannelInput(raw: string, prefer: ChannelPlatform): ChannelInput | null {
  const value = raw.trim().slice(0, 300);
  if (value === '') return null;
  let url: URL | null;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(value) ? value : /^(www\.|m\.)?(youtube\.com|youtu\.be|twitch\.tv)\//i.test(value) ? 'https://' + value : '');
  } catch {
    url = null;
  }
  if (url !== null) {
    const host = url.hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/, '');
    const parts = url.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
    if (host === 'twitch.tv') {
      const login = parts[0] ?? '';
      return TW_LOGIN.test(login) && !['directory', 'videos', 'settings', 'p'].includes(login.toLowerCase()) ? { platform: 'tw', kind: 'login', value: login.toLowerCase() } : null;
    }
    if (host === 'youtube.com') {
      const [first = '', second = ''] = parts;
      if (first === 'channel' && YT_ID.test(second)) return { platform: 'yt', kind: 'id', value: second };
      if (first.startsWith('@') && YT_HANDLE.test(first)) return { platform: 'yt', kind: 'handle', value: first.slice(1) };
      if ((first === 'c' || first === 'user') && /^[A-Za-z0-9._-]{1,60}$/.test(second)) return { platform: 'yt', kind: 'path', value: first + '/' + second };
      if (/^[A-Za-z0-9._-]{3,60}$/.test(first) && !['watch', 'shorts', 'playlist', 'results', 'feed', 'live', 'embed'].includes(first)) return { platform: 'yt', kind: 'path', value: 'c/' + first };
    }
    return null;
  }
  if (YT_ID.test(value)) return { platform: 'yt', kind: 'id', value };
  if (prefer === 'tw') {
    const login = value.replace(/^@/, '');
    return TW_LOGIN.test(login) ? { platform: 'tw', kind: 'login', value: login.toLowerCase() } : null;
  }
  const handle = YT_HANDLE.exec(value);
  return handle ? { platform: 'yt', kind: 'handle', value: handle[1] as string } : null;
}

export function env(name: string): string | undefined {
  const raw = runtimeEnv().get(name)?.trim();
  return raw ? raw : undefined;
}

/** Page publique YouTube (avec le cookie qui évite la page de consentement européenne). */
export async function youtubePage(ctx: LtContext, path: string): Promise<string> {
  const res = await ltRequest(ctx, 'https://www.youtube.com/' + path, { headers: { cookie: 'SOCS=CAI', 'accept-language': 'fr,en;q=0.8' } }, 10_000, { maxBytes: PAGE_MAX_BYTES });
  if (res.status === 404) throw new LtError(404, 'channel_not_found');
  if (!res.ok) throw new LtError(502, `upstream_${res.status}`, undefined, 'youtube');
  return Buffer.from(res.bytes).toString('utf8');
}

/** Identifiant, nom et image d'une chaîne lus dans sa page publique (balises canonique et Open Graph). */
export function parseChannelPage(html: string): ChannelInfo | null {
  const id = /<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})"/.exec(html)?.[1] ?? /"externalId":"(UC[A-Za-z0-9_-]{22})"/.exec(html)?.[1];
  if (id === undefined) return null;
  const meta = (prop: string): string => decodeEntities(new RegExp(`<meta property="${prop}" content="([^"]*)"`).exec(html)?.[1] ?? '');
  return { platform: 'yt', id, name: text(meta('og:title'), 80) || id, avatar: parseChannelAvatar(html) };
}

/**
 * Image d'une chaîne dans sa page publique : og:image, sinon twitter:image, thumbnailUrl ou l'avatar de l'en-tête
 * (ytInitialData). Plusieurs balises, car la page servie aux serveurs n'a pas toujours les mêmes.
 */
export function parseChannelAvatar(html: string): string | null {
  const found = [
    /<meta[^>]+property="og:image"[^>]+content="([^"]*)"/.exec(html)?.[1],
    /<meta[^>]+name="twitter:image"[^>]+content="([^"]*)"/.exec(html)?.[1],
    /<link[^>]+itemprop="thumbnailUrl"[^>]+href="([^"]*)"/.exec(html)?.[1],
    /"avatar":\{"thumbnails":\[\{"url":"([^"]+)"/.exec(html)?.[1],
  ];
  for (const raw of found) {
    const url = ytImage(decodeEntities((raw ?? '').replace(/\\u0026/g, '&')));
    if (url) return url;
  }
  return null;
}

async function resolveYoutube(ctx: LtContext, input: Exclude<ChannelInput, { platform: 'tw' }>): Promise<ChannelInfo> {
  const key = env('YOUTUBE_API_KEY');
  if (key !== undefined && input.kind !== 'path') {
    const q: Record<string, string> = input.kind === 'id' ? { id: input.value } : { forHandle: '@' + input.value };
    const body = await getJson(ctx, `https://www.googleapis.com/youtube/v3/channels?${new URLSearchParams({ part: 'snippet', ...q, key })}`, {}, 8_000);
    const item = isRecord(body) && Array.isArray(body.items) ? body.items[0] : undefined;
    if (!isRecord(item) || typeof item.id !== 'string' || !YT_ID.test(item.id)) throw new LtError(404, 'channel_not_found');
    const snippet = isRecord(item.snippet) ? item.snippet : {};
    const thumbs = isRecord(snippet.thumbnails) ? snippet.thumbnails : {};
    const thumb = isRecord(thumbs.medium) ? thumbs.medium.url : isRecord(thumbs.default) ? thumbs.default.url : undefined;
    return { platform: 'yt', id: item.id, name: text(typeof snippet.title === 'string' ? snippet.title : '', 80) || item.id, avatar: typeof thumb === 'string' && thumb.startsWith('https://') ? thumb : null };
  }
  if (input.kind === 'id') {
    // Le flux RSS suffit à vérifier l'identifiant et à lire le nom ; l'image vient de la page, si elle répond.
    const feed = await youtubeFeed(ctx, input.value);
    const page = await youtubePage(ctx, 'channel/' + input.value).then(parseChannelPage, () => null);
    return { platform: 'yt', id: input.value, name: feed.name || page?.name || input.value, avatar: page?.avatar ?? null };
  }
  const page = parseChannelPage(await youtubePage(ctx, input.kind === 'handle' ? '@' + encodeURIComponent(input.value) : input.value));
  if (page === null) throw new LtError(404, 'channel_not_found');
  return page;
}

// ---------- Twitch (Helix) ----------

let twitchToken: { token: string; exp: number; client: string } | undefined;

/** Jeton d'application Twitch (client credentials), gardé jusqu'à une minute avant son expiration. Undefined sans réglages. */
export async function twitchAuth(ctx: LtContext): Promise<{ client: string; token: string } | undefined> {
  const client = env('TWITCH_CLIENT_ID');
  const secret = env('TWITCH_CLIENT_SECRET');
  if (client === undefined || secret === undefined) return undefined;
  if (twitchToken !== undefined && twitchToken.client === client && twitchToken.exp > Date.now()) return { client, token: twitchToken.token };
  const body = await getJson(ctx, 'https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: client, client_secret: secret, grant_type: 'client_credentials' }).toString(),
  }, 8_000);
  if (!isRecord(body) || typeof body.access_token !== 'string') throw new LtError(502, 'twitch_auth', undefined, 'twitch');
  const ttl = typeof body.expires_in === 'number' ? body.expires_in * 1000 : 3600e3;
  twitchToken = { token: body.access_token, exp: Date.now() + Math.max(60e3, ttl - 60e3), client };
  return { client, token: body.access_token };
}

export async function helix(ctx: LtContext, path: string): Promise<unknown[] | undefined> {
  const auth = await twitchAuth(ctx);
  if (auth === undefined) return undefined;
  const body = await getJson(ctx, 'https://api.twitch.tv/helix/' + path, { headers: { 'client-id': auth.client, authorization: 'Bearer ' + auth.token } }, 8_000);
  return isRecord(body) && Array.isArray(body.data) ? body.data : [];
}

/** Lives en cours parmi des logins Twitch (réponse de /helix/streams). */
export function parseTwitchStreams(data: unknown[]): ChannelLive[] {
  const out: ChannelLive[] = [];
  for (const raw of data) {
    if (!isRecord(raw) || raw.type !== 'live' || typeof raw.user_login !== 'string' || !TW_LOGIN.test(raw.user_login)) continue;
    const thumb = typeof raw.thumbnail_url === 'string' && raw.thumbnail_url.startsWith('https://') ? raw.thumbnail_url.replace('{width}', '640').replace('{height}', '360') : '';
    out.push({
      platform: 'tw',
      login: raw.user_login.toLowerCase(),
      channel: text(typeof raw.user_name === 'string' ? raw.user_name : raw.user_login, 60),
      title: text(typeof raw.title === 'string' ? raw.title : ''),
      game: text(typeof raw.game_name === 'string' ? raw.game_name : '', 80),
      viewers: typeof raw.viewer_count === 'number' ? raw.viewer_count : 0,
      startedAt: typeof raw.started_at === 'string' && !Number.isNaN(Date.parse(raw.started_at)) ? new Date(raw.started_at).toISOString() : '',
      thumb,
    });
  }
  return out.sort((a, b) => b.viewers - a.viewers);
}

/** Image de profil Twitch lue dans la page publique de la chaîne (og:image), sans réglage Twitch. */
export function parseTwitchPage(html: string): string | null {
  const raw = /<meta[^>]+property="og:image"[^>]+content="([^"]*)"/.exec(html)?.[1] ?? /<meta[^>]+content="([^"]*)"[^>]+property="og:image"/.exec(html)?.[1];
  const url = decodeEntities(raw ?? '');
  return /^https:\/\/static-cdn\.jtvnw\.net\/jtv_user_pictures\/[^"'<>\s]+$/.test(url) ? url : null;
}

/** Image d'une chaîne Twitch sans Helix : page publique, gardée une semaine (un jour si absente). */
async function twitchPageAvatar(ctx: LtContext, login: string): Promise<string> {
  return ctx.state.cache.get(`ch:twp:${login}`, (v: string) => (v ? AVATAR_TTL_MS : AVATAR_MISS_TTL_MS), async () => {
    const res = await ltRequest(ctx, 'https://www.twitch.tv/' + encodeURIComponent(login), { headers: { 'accept-language': 'fr,en;q=0.8' } }, 10_000, { maxBytes: PAGE_MAX_BYTES });
    return res.ok ? parseTwitchPage(Buffer.from(res.bytes).toString('utf8')) ?? '' : '';
  }).catch(() => '');
}

/** Images Twitch par les pages publiques, quelques-unes à la fois (au plus MAX_AVATARS par requête). */
async function twitchPageAvatars(ctx: LtContext, logins: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const queue = logins.slice(0, MAX_AVATARS);
  const worker = async (): Promise<void> => {
    for (let login = queue.shift(); login !== undefined; login = queue.shift()) {
      const url = await twitchPageAvatar(ctx, login);
      if (url) out[login] = url;
    }
  };
  await Promise.all(Array.from({ length: Math.min(YT_CONCURRENCY, queue.length) }, worker));
  return out;
}

async function resolveTwitch(ctx: LtContext, login: string): Promise<ChannelInfo> {
  const data = await ctx.state.cache.get(`ch:twu:${login}`, RESOLVE_TTL_MS, async () => (await helix(ctx, 'users?' + new URLSearchParams({ login }))) ?? null);
  // Twitch non configuré : le login tel quel, l'image par la page publique.
  if (data === null) return { platform: 'tw', id: login, name: login, avatar: (await twitchPageAvatar(ctx, login)) || null };
  const user = data[0];
  if (!isRecord(user)) throw new LtError(404, 'channel_not_found');
  const avatar = typeof user.profile_image_url === 'string' && user.profile_image_url.startsWith('https://') ? user.profile_image_url : null;
  return { platform: 'tw', id: login, name: text(typeof user.display_name === 'string' ? user.display_name : login, 60), avatar };
}

/** GET /channels/resolve : une adresse ou un @pseudo devient une chaîne suivable. */
export async function resolveChannel(ctx: LtContext, raw: string, prefer: ChannelPlatform): Promise<ChannelInfo> {
  const input = parseChannelInput(raw, prefer);
  if (input === null) throw new LtError(400, 'invalid_channel');
  if (input.platform === 'tw') return resolveTwitch(ctx, input.value);
  return ctx.state.cache.get(`ch:ytr:${input.kind}:${input.value.toLowerCase()}`, RESOLVE_TTL_MS, () => resolveYoutube(ctx, input));
}

// ---------- Flux ----------

export async function youtubeFeed(ctx: LtContext, id: string): Promise<{ name: string; videos: ChannelVideo[] }> {
  return ctx.state.cache.get(
    `ch:yt:${id}`,
    (v: { videos: ChannelVideo[] }) => (v.videos.length ? FEED_TTL_MS : FEED_EMPTY_TTL_MS),
    async () => {
      const res = await ltRequest(ctx, 'https://www.youtube.com/feeds/videos.xml?channel_id=' + id, {}, 8_000, { maxBytes: RSS_MAX_BYTES });
      if (res.status === 404) return { name: '', videos: [] };
      if (!res.ok) throw new LtError(502, `upstream_${res.status}`, undefined, 'youtube');
      const parsed = parseYoutubeFeed(Buffer.from(res.bytes).toString('utf8'));
      return { name: parsed.name, videos: parsed.videos.slice(0, PER_CHANNEL) };
    },
    { swr: true },
  );
}

/** Liste d'identifiants séparés par des virgules, filtrée par le motif, sans doublon, bornée. */
export function idList(raw: string | undefined, pattern: RegExp, max: number, lower = false): string[] {
  const out = new Set<string>();
  for (const part of (raw ?? '').split(',')) {
    const v = lower ? part.trim().toLowerCase() : part.trim();
    if (pattern.test(v)) out.add(v);
    if (out.size >= max) break;
  }
  return [...out];
}

export const YT_ID_PATTERN = YT_ID;
export const TW_LOGIN_PATTERN = TW_LOGIN;

/** GET /channels/feed?yt=UC…,UC…&tw=login,login : nouvelles vidéos YouTube et lives Twitch des chaînes suivies. */
export async function channelFeed(ctx: LtContext, yt: string[], tw: string[]): Promise<ChannelFeed> {
  const names: Record<string, string> = {};
  const videos: ChannelVideo[] = [];
  let partial = false;
  const queue = [...yt];
  const worker = async (): Promise<void> => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      try {
        const feed = await youtubeFeed(ctx, id);
        if (feed.name) names['yt:' + id] = feed.name;
        videos.push(...feed.videos);
      } catch {
        partial = true; // une chaîne en panne n'empêche pas les autres
      }
    }
  };
  const live = (async (): Promise<{ lives: ChannelLive[]; twitch: boolean }> => {
    if (!tw.length) return { lives: [], twitch: env('TWITCH_CLIENT_ID') !== undefined };
    try {
      const key = 'ch:twl:' + [...tw].sort().join(',');
      const data = await ctx.state.cache.get(key, LIVE_TTL_MS, async () => (await helix(ctx, 'streams?' + tw.map((l) => 'user_login=' + encodeURIComponent(l)).join('&') + '&first=100')) ?? null);
      return data === null ? { lives: [], twitch: false } : { lives: parseTwitchStreams(data), twitch: true };
    } catch {
      return { lives: [], twitch: true };
    }
  })();
  await Promise.all(Array.from({ length: Math.min(YT_CONCURRENCY, yt.length) }, worker));
  videos.sort((a, b) => b.published.localeCompare(a.published));
  const { lives, twitch } = await live;
  return { videos: videos.slice(0, MAX_VIDEOS), lives, names, twitch, partial };
}

// ---------- Défilement infini : les vidéos plus anciennes ----------

const AGE_UNITS: [RegExp, number][] = [
  [/^(sec|second)/, 1e3],
  [/^(min|minute)/, 60e3],
  [/^(h|heure|hour)/, 3600e3],
  [/^(jour|day)/, 86400e3],
  [/^(semaine|week)/, 7 * 86400e3],
  [/^(mois|month)/, 30 * 86400e3],
  [/^(an|year)/, 365 * 86400e3],
];

/**
 * Âge en millisecondes d'un texte relatif de YouTube (« il y a 2 semaines », « Diffusé il y a 3 jours », « 5 months ago »),
 * null s'il ne se lit pas. La page publique ne donne pas de date exacte : l'ordre reste juste à l'unité près.
 */
export function relativeAge(label: string): number | null {
  const m = /(\d+)\s*([a-zA-Zé]+)/.exec(label.replace(/[\u00a0\u202f]/g, ' ').toLowerCase());
  if (m === null || !/il y a|ago/i.test(label)) return null;
  const unit = AGE_UNITS.find(([re]) => re.test(m[2] ?? ''));
  return unit ? Number(m[1]) * unit[1] : null;
}

/** Nombre de vues d'un libellé entier (« 1 234 vues », « 8 views ») ; null pour un nombre abrégé (« 1,2 k vues »). */
function viewsOf(label: string): number | null {
  const m = /^([\d\s\u00a0\u202f.,]+)\s*(vues?|views?)$/i.exec(label.trim());
  if (m === null) return null;
  const n = Number((m[1] ?? '').replace(/\D/g, ''));
  return Number.isFinite(n) ? n : null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const at = (v: unknown, ...path: string[]): unknown => path.reduce<unknown>((o, k) => (isRecord(o) ? o[k] : undefined), v);

/** Une vidéo lue dans la page « Vidéos » d'une chaîne (bloc lockupViewModel ou ancien playlistVideoRenderer). */
interface UploadItem { id: string; title: string; channel: string; age: string; views: string }

function uploadItemOf(key: string, node: unknown): UploadItem | null {
  if (key === 'lockupViewModel') {
    if (at(node, 'contentType') !== 'LOCKUP_CONTENT_TYPE_VIDEO') return null;
    const meta = at(node, 'metadata', 'lockupMetadataViewModel');
    const rows = at(meta, 'metadata', 'contentMetadataViewModel', 'metadataRows');
    const parts = (Array.isArray(rows) ? rows : []).flatMap((r) => {
      const p = at(r, 'metadataParts');
      return Array.isArray(p) ? p.map((x) => str(at(x, 'accessibilityLabel')) || str(at(x, 'text', 'content'))) : [];
    });
    return {
      id: str(at(node, 'contentId')),
      title: str(at(meta, 'title', 'content')),
      channel: parts[0] ?? '',
      age: parts.find((x) => /il y a|ago/i.test(x)) ?? '',
      views: parts.find((x) => /vues?$|views?$/i.test(x.trim())) ?? '',
    };
  }
  if (key === 'playlistVideoRenderer') {
    const info = ytText(at(node, 'videoInfo'));
    return {
      id: str(at(node, 'videoId')),
      title: ytText(at(node, 'title')),
      channel: ytText(at(node, 'shortBylineText')),
      age: info.split('•').find((x) => /il y a|ago/i.test(x)) ?? '',
      views: info.split('•').find((x) => /vues?\s*$|views?\s*$/i.test(x)) ?? '',
    };
  }
  return null;
}

/**
 * Vidéos de la page publique « Vidéos » d'une chaîne (liste UULF… : sans les Shorts), les plus récentes d'abord. La date
 * vient du texte relatif ; chaque vidéo garde une seconde d'écart avec la précédente pour que l'ordre de la chaîne tienne.
 */
export function parseYoutubeUploads(html: string, channelId: string, now: number): ChannelVideo[] {
  const out: ChannelVideo[] = [];
  const seen = new Set<string>();
  const walk = (node: unknown, depth: number): void => {
    if (depth > 60 || out.length >= 100) return;
    if (Array.isArray(node)) { for (const x of node) walk(x, depth + 1); return; }
    if (!isRecord(node)) return;
    for (const [k, v] of Object.entries(node)) {
      const item = uploadItemOf(k, v);
      if (item === null) { walk(v, depth + 1); continue; }
      const age = relativeAge(item.age);
      if (!YT_VIDEO_ID.test(item.id) || seen.has(item.id) || age === null) continue;
      seen.add(item.id);
      out.push({
        platform: 'yt',
        id: item.id,
        title: text(item.title),
        channelId,
        channel: text(item.channel, 80),
        published: new Date(now - age - out.length * 1e3).toISOString(),
        thumb: `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`,
        views: viewsOf(item.views),
      });
    }
  };
  walk(ytInitialData(html), 0);
  return out;
}

async function youtubeUploads(ctx: LtContext, id: string): Promise<ChannelVideo[]> {
  return ctx.state.cache.get(
    `ch:ytu:${id}`,
    (v: ChannelVideo[]) => (v.length ? UPLOADS_TTL_MS : FEED_EMPTY_TTL_MS),
    async () => {
      const url = 'https://www.youtube.com/playlist?list=UULF' + id.slice(2);
      const res = await ltRequest(ctx, url, { headers: { cookie: 'SOCS=CAI', 'accept-language': 'fr,en;q=0.8' } }, 10_000, { maxBytes: PAGE_MAX_BYTES });
      if (res.status === 404) return [];
      if (!res.ok) throw new LtError(502, `upstream_${res.status}`, undefined, 'youtube');
      return parseYoutubeUploads(Buffer.from(res.bytes).toString('utf8'), id, Date.now());
    },
    { swr: true },
  );
}

export interface ChannelVideosPage {
  videos: ChannelVideo[];
  /** Il reste des vidéos après cette page. */
  more: boolean;
  partial: boolean;
}

/**
 * Fusionne le flux RSS (dates exactes) et la page « Vidéos » (dates relatives) : une vidéo présente dans les deux garde
 * la date exacte du flux. Les plus récentes d'abord ; à âge égal, l'identifiant départage (ordre stable entre deux pages).
 */
export function mergeChannelVideos(lists: ChannelVideo[][]): ChannelVideo[] {
  const byId = new Map<string, ChannelVideo>();
  for (const list of lists) for (const v of list) if (!byId.has(v.id)) byId.set(v.id, v);
  return [...byId.values()].sort((a, b) => b.published.localeCompare(a.published) || a.id.localeCompare(b.id));
}

/** GET /channels/videos?yt=UC…&offset=N : toutes les vidéos des chaînes suivies, page par page (onglet Vidéos). */
export async function channelVideos(ctx: LtContext, yt: string[], offset: number): Promise<ChannelVideosPage> {
  const start = Math.min(Math.max(0, Math.floor(offset) || 0), MAX_OFFSET);
  const lists: ChannelVideo[][] = [];
  let partial = false;
  const queue = [...yt];
  const worker = async (): Promise<void> => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      const [feed, uploads] = await Promise.allSettled([youtubeFeed(ctx, id), youtubeUploads(ctx, id)]);
      if (feed.status === 'fulfilled') lists.unshift(feed.value.videos);
      if (uploads.status === 'fulfilled') lists.push(uploads.value);
      if (feed.status === 'rejected' || uploads.status === 'rejected') partial = true;
    }
  };
  await Promise.all(Array.from({ length: Math.min(YT_CONCURRENCY, yt.length) }, worker));
  const all = mergeChannelVideos(lists);
  return { videos: all.slice(start, start + MORE_PAGE), more: start + MORE_PAGE < all.length, partial };
}

// ---------- Avatars, recherche et découverte ----------

/** Chaîne proposée par la recherche ou la découverte (« Mes chaînes »). */
export interface ChannelHit {
  platform: ChannelPlatform;
  id: string;
  name: string;
  avatar: string | null;
  /** Abonnés (YouTube), jeu et spectateurs (Twitch)… : une courte ligne. */
  meta: string;
  live: boolean;
}

const SEARCH_TTL_MS = 24 * 3600e3;
const BROWSE_TW_TTL_MS = 5 * 60e3;
const MAX_HITS = 24;

/** Adresse https d'une image YouTube (les pages donnent souvent « //yt3… »), agrandie à `size` px. */
function ytImage(raw: unknown, size = 176): string | null {
  if (typeof raw !== 'string') return null;
  const url = raw.startsWith('//') ? 'https:' + raw : raw;
  if (!/^https:\/\/yt3\.(ggpht|googleusercontent)\.com\//.test(url)) return null;
  return url.replace(/=s\d+(-[^/?#]*)?$/, `=s${size}$1`);
}

/** Texte d'un champ YouTube ({ simpleText } ou { runs: [{ text }] }). */
function ytText(raw: unknown): string {
  if (!isRecord(raw)) return '';
  if (typeof raw.simpleText === 'string') return raw.simpleText;
  return Array.isArray(raw.runs) ? raw.runs.map((r) => (isRecord(r) && typeof r.text === 'string' ? r.text : '')).join('') : '';
}

/** Objet JSON `ytInitialData` d'une page YouTube (null s'il manque ou ne se lit pas). */
function ytInitialData(html: string): unknown {
  const start = /(?:var |window\[["'])ytInitialData["']?\]?\s*=\s*/.exec(html);
  if (start === null) return null;
  const from = start.index + start[0].length;
  const end = html.indexOf(';</script>', from);
  if (end < 0) return null;
  try {
    return JSON.parse(html.slice(from, end));
  } catch {
    return null;
  }
}

/** Bloc `channelRenderer` d'une page de recherche YouTube → chaîne proposée (null s'il est illisible). */
function channelHitOf(r: unknown): ChannelHit | null {
  if (!isRecord(r) || typeof r.channelId !== 'string' || !YT_ID.test(r.channelId)) return null;
  const thumbs = isRecord(r.thumbnail) && Array.isArray(r.thumbnail.thumbnails) ? r.thumbnail.thumbnails : [];
  const last: unknown = thumbs[thumbs.length - 1];
  // Nouvelle mise en page : `subscriberCountText` porte le @pseudo et `videoCountText` les abonnés.
  const meta = [ytText(r.videoCountText), ytText(r.subscriberCountText)].map((s) => text(s, 60)).find((s) => s && !s.startsWith('@') && /\d/.test(s)) ?? '';
  return { platform: 'yt', id: r.channelId, name: text(ytText(r.title), 80) || r.channelId, avatar: ytImage(isRecord(last) ? last.url : undefined), meta, live: false };
}

/** Chaînes d'une page de résultats de recherche YouTube (blocs `channelRenderer`, où qu'ils soient). */
export function parseYoutubeSearch(html: string): ChannelHit[] {
  const out: ChannelHit[] = [];
  const seen = new Set<string>();
  const walk = (node: unknown, depth: number): void => {
    if (depth > 40 || out.length >= MAX_HITS) return;
    if (Array.isArray(node)) { for (const x of node) walk(x, depth + 1); return; }
    if (!isRecord(node)) return;
    const hit = 'channelRenderer' in node ? channelHitOf(node.channelRenderer) : null;
    if (hit) {
      if (!seen.has(hit.id)) { seen.add(hit.id); out.push(hit); }
      return;
    }
    for (const v of Object.values(node)) walk(v, depth + 1);
  };
  walk(ytInitialData(html), 0);
  return out;
}

/** Résultats de /helix/search/channels. */
export function parseTwitchSearch(data: unknown[]): ChannelHit[] {
  const out: ChannelHit[] = [];
  for (const raw of data) {
    if (!isRecord(raw) || typeof raw.broadcaster_login !== 'string' || !TW_LOGIN.test(raw.broadcaster_login)) continue;
    const avatar = typeof raw.thumbnail_url === 'string' && raw.thumbnail_url.startsWith('https://') ? raw.thumbnail_url : null;
    out.push({
      platform: 'tw',
      id: raw.broadcaster_login.toLowerCase(),
      name: text(typeof raw.display_name === 'string' ? raw.display_name : raw.broadcaster_login, 60),
      avatar,
      meta: text(typeof raw.game_name === 'string' ? raw.game_name : '', 60),
      live: raw.is_live === true,
    });
  }
  return out.slice(0, MAX_HITS);
}

/** Thèmes de la découverte YouTube : chacun est une recherche de chaînes en français. */
const YT_BROWSE: Record<string, string> = {
  sciences: 'vulgarisation scientifique',
  jeux: 'jeux vidéo',
  humour: 'humour',
  cuisine: 'recettes de cuisine',
  tech: 'high-tech',
  histoire: 'histoire',
  cinema: 'cinéma critique',
  musique: 'musique',
  actu: 'actualité',
  sport: 'sport',
};

async function youtubeSearch(ctx: LtContext, q: string): Promise<ChannelHit[]> {
  return ctx.state.cache.get(`ch:yts:${q.toLowerCase()}`, (v: ChannelHit[]) => (v.length ? SEARCH_TTL_MS : FEED_EMPTY_TTL_MS), async () => {
    // Filtre « Chaînes » de la page de recherche (sp=EgIQAg==), en français : gratuit, sans quota.
    const html = await youtubePage(ctx, 'results?' + new URLSearchParams({ search_query: q, sp: 'EgIQAg==', hl: 'fr', gl: 'FR' }).toString());
    return parseYoutubeSearch(html);
  });
}

async function twitchSearch(ctx: LtContext, q: string): Promise<ChannelHit[] | null> {
  return ctx.state.cache.get(`ch:tws:${q.toLowerCase()}`, 10 * 60e3, async () => {
    const data = await helix(ctx, 'search/channels?' + new URLSearchParams({ query: q, first: '24' }).toString());
    return data === undefined ? null : parseTwitchSearch(data);
  });
}

/** Avatars Twitch d'une liste de logins (/helix/users, 100 par appel). */
async function twitchUsers(ctx: LtContext, logins: string[]): Promise<Record<string, string> | null> {
  if (!logins.length) return {};
  const key = 'ch:twa:' + [...logins].sort().join(',');
  return ctx.state.cache.get(key, AVATAR_MISS_TTL_MS, async () => {
    const data = await helix(ctx, 'users?' + logins.slice(0, 100).map((l) => 'login=' + encodeURIComponent(l)).join('&'));
    if (data === undefined) return null;
    const out: Record<string, string> = {};
    for (const u of data) {
      if (isRecord(u) && typeof u.login === 'string' && typeof u.profile_image_url === 'string' && u.profile_image_url.startsWith('https://')) out[u.login.toLowerCase()] = u.profile_image_url;
    }
    return out;
  });
}

/** GET /channels/search?q=…&p=yt|tw : chaînes trouvées par leur nom. `twitch: false` : Twitch n'est pas configuré. */
export async function searchChannels(ctx: LtContext, raw: string, p: ChannelPlatform): Promise<{ hits: ChannelHit[]; twitch: boolean }> {
  const q = text(raw, 80);
  if (q.length < 2) throw new LtError(400, 'invalid_query');
  if (p === 'tw') {
    const hits = await twitchSearch(ctx, q);
    return { hits: hits ?? [], twitch: hits !== null };
  }
  return { hits: await youtubeSearch(ctx, q), twitch: env('TWITCH_CLIENT_ID') !== undefined };
}

/** GET /channels/browse?p=yt&cat=sciences | p=tw : chaînes à découvrir (thème YouTube, lives Twitch en français). */
export async function browseChannels(ctx: LtContext, p: ChannelPlatform, cat: string): Promise<{ hits: ChannelHit[]; twitch: boolean }> {
  if (p === 'yt') {
    const q = YT_BROWSE[cat];
    if (q === undefined) throw new LtError(400, 'invalid_category');
    return { hits: await youtubeSearch(ctx, q), twitch: env('TWITCH_CLIENT_ID') !== undefined };
  }
  const hits = await ctx.state.cache.get('ch:twb:fr', BROWSE_TW_TTL_MS, async () => {
    const data = await helix(ctx, 'streams?language=fr&type=live&first=' + MAX_HITS);
    if (data === undefined) return null;
    const lives = parseTwitchStreams(data);
    const avatars = (await twitchUsers(ctx, lives.map((l) => l.login)).catch(() => null)) ?? {};
    return lives.map((l): ChannelHit => ({
      platform: 'tw', id: l.login, name: l.channel, avatar: avatars[l.login] ?? null,
      meta: [l.game, l.viewers ? new Intl.NumberFormat('fr-FR').format(l.viewers) + ' spectateurs' : ''].filter(Boolean).join(' · '), live: true,
    }));
  });
  return { hits: hits ?? [], twitch: hits !== null };
}

/** Image d'une chaîne YouTube : API YouTube Data si une clé est posée (lot de 50, 1 unité), sinon sa page publique. */
async function youtubeAvatars(ctx: LtContext, ids: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (!ids.length) return out;
  const key = env('YOUTUBE_API_KEY');
  if (key !== undefined) {
    const got = await ctx.state.cache.get('ch:yta:' + [...ids].sort().join(','), AVATAR_TTL_MS, async () => {
      const body = await getJson(ctx, `https://www.googleapis.com/youtube/v3/channels?${new URLSearchParams({ part: 'snippet', id: ids.slice(0, 50).join(','), key })}`, {}, 8_000);
      const map: Record<string, string> = {};
      for (const item of isRecord(body) && Array.isArray(body.items) ? body.items : []) {
        if (!isRecord(item) || typeof item.id !== 'string') continue;
        const thumbs = isRecord(item.snippet) && isRecord(item.snippet.thumbnails) ? item.snippet.thumbnails : {};
        const url = isRecord(thumbs.medium) ? thumbs.medium.url : isRecord(thumbs.default) ? thumbs.default.url : undefined;
        if (typeof url === 'string' && url.startsWith('https://')) map[item.id] = url;
      }
      return map;
    }).catch(() => ({}));
    return got;
  }
  const queue = ids.slice(0, MAX_AVATARS);
  let searches = YT_AVATAR_SEARCHES;
  const worker = async (): Promise<void> => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      const cid = id;
      // ava2 : les absences gardées par l'ancienne lecture (og:image seule) sont oubliées.
      const url = await ctx.state.cache.get(`ch:ava2:${cid}`, (v: string) => (v ? AVATAR_TTL_MS : YT_AVATAR_MISS_TTL_MS), async () => {
        const fromPage = await youtubePage(ctx, 'channel/' + cid).then(parseChannelAvatar, () => null);
        if (fromPage) return fromPage;
        // Page illisible depuis le serveur : la recherche « Chaînes » (celle de Découvrir) donne aussi l'image.
        if (searches <= 0) return '';
        searches--;
        const hits = await youtubeSearch(ctx, cid).catch(() => []);
        return hits.find((h) => h.id === cid)?.avatar ?? '';
      }).catch(() => '');
      if (url) out[cid] = ytImage(url) ?? url;
    }
  };
  await Promise.all(Array.from({ length: Math.min(YT_CONCURRENCY, queue.length) }, worker));
  return out;
}

/** GET /channels/avatars?yt=UC…&tw=login : images des chaînes suivies (identifiant → adresse). */
export async function channelAvatars(ctx: LtContext, yt: string[], tw: string[]): Promise<Record<string, string>> {
  const [y, t] = await Promise.all([youtubeAvatars(ctx, yt), twitchUsers(ctx, tw).catch(() => null)]);
  // Sans application Twitch sur le serveur (null), ou logins que Helix n'a pas rendus : pages publiques.
  const missing = tw.filter((l) => !t?.[l]);
  const p = missing.length ? await twitchPageAvatars(ctx, missing) : {};
  return { ...y, ...p, ...t };
}
