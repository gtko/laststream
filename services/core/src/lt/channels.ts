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
const PER_CHANNEL = 8;
const MAX_VIDEOS = 120;
const FEED_TTL_MS = 20 * 60e3;
const FEED_EMPTY_TTL_MS = 5 * 60e3;
const LIVE_TTL_MS = 60e3;
const RESOLVE_TTL_MS = 7 * 24 * 3600e3;
const MAX_TEXT = 200;
const RSS_MAX_BYTES = 1024 * 1024;
const PAGE_MAX_BYTES = 4 * 1024 * 1024;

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

function text(value: string | undefined, max = MAX_TEXT): string {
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

function env(name: string): string | undefined {
  const raw = runtimeEnv().get(name)?.trim();
  return raw ? raw : undefined;
}

/** Page publique YouTube (avec le cookie qui évite la page de consentement européenne). */
async function youtubePage(ctx: LtContext, path: string): Promise<string> {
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
  const avatar = meta('og:image');
  return { platform: 'yt', id, name: text(meta('og:title'), 80) || id, avatar: /^https:\/\/yt3\.(ggpht|googleusercontent)\.com\//.test(avatar) ? avatar : null };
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
async function twitchAuth(ctx: LtContext): Promise<{ client: string; token: string } | undefined> {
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

async function helix(ctx: LtContext, path: string): Promise<unknown[] | undefined> {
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

async function resolveTwitch(ctx: LtContext, login: string): Promise<ChannelInfo> {
  const data = await ctx.state.cache.get(`ch:twu:${login}`, RESOLVE_TTL_MS, async () => (await helix(ctx, 'users?' + new URLSearchParams({ login }))) ?? null);
  if (data === null) return { platform: 'tw', id: login, name: login, avatar: null }; // Twitch non configuré : le login tel quel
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

async function youtubeFeed(ctx: LtContext, id: string): Promise<{ name: string; videos: ChannelVideo[] }> {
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
