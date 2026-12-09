import { isRecord } from '../sources/http.js';
import { env, helix, text, twitchAuth, youtubeFeed, youtubePage } from './channels.js';
import { getJson, LtError, type LtContext } from './context.js';

/*
 * Prochaines diffusions des chaînes suivies (onglet « Pour toi » de Streaming). Gratuit à l'usage, comme le reste :
 * - YouTube : un live programmé ou une première apparaît dans le flux RSS de la chaîne avec 0 vue. Seules ces
 *   vidéos-là sont ouvertes (page publique de la vidéo) pour lire l'heure prévue (`scheduledStartTime`).
 * - Twitch : le planning public de chaque streamer (/helix/schedule, jeton d'application déjà utilisé pour les lives).
 * Rien n'est relayé : un clic ouvre la vidéo ou la chaîne dans le lecteur officiel.
 */

export interface ChannelUpcoming {
  platform: 'yt' | 'tw';
  /** YouTube : identifiant de la vidéo ; Twitch : identifiant du créneau. */
  id: string;
  /** YouTube : identifiant UC… ; Twitch : login. */
  channelId: string;
  channel: string;
  title: string;
  /** Début prévu (ISO). */
  start: string;
  /** Jeu ou catégorie (Twitch). */
  category: string;
  /** Miniature (YouTube) ; vide pour Twitch. */
  thumb: string;
  /** Première YouTube (vidéo diffusée une fois) plutôt qu'un live. */
  premiere: boolean;
}

/** Fenêtre affichée : les 7 prochains jours. Une diffusion prévue il y a moins de 15 min reste (en retard). */
export const UPCOMING_WINDOW_MS = 7 * 24 * 3600e3;
const LATE_MS = 15 * 60e3;
const MAX_ITEMS = 40;
/** Pages vidéo YouTube et plannings Twitch lus au plus par requête (le reste vient au prochain appel, grâce au cache). */
export const MAX_YT_PROBES = 20;
export const MAX_TW_SCHEDULES = 40;
const CONCURRENCY = 6;
const PROBE_TTL_MS = 30 * 60e3;
const NOT_UPCOMING_TTL_MS = 12 * 3600e3;
const SCHEDULE_TTL_MS = 30 * 60e3;
const USER_ID_TTL_MS = 7 * 24 * 3600e3;
const YT_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** Heure prévue d'une vidéo YouTube à venir, lue dans sa page publique ; null si elle n'est pas (ou plus) à venir. */
export function parseYoutubeUpcoming(html: string): { start: string; premiere: boolean } | null {
  if (!/"isUpcoming":true/.test(html)) return null;
  const secs = /"scheduledStartTime":"(\d{9,11})"/.exec(html)?.[1];
  const iso = /"liveBroadcastDetails":\{[^}]*"startTimestamp":"([^"]+)"/.exec(html)?.[1];
  const ms = secs !== undefined ? Number(secs) * 1000 : iso !== undefined ? Date.parse(iso) : Number.NaN;
  if (!Number.isFinite(ms)) return null;
  return { start: new Date(ms).toISOString(), premiere: /"isLiveContent":false/.test(html) };
}

/** Créneaux d'un planning Twitch (/helix/schedule), sans les annulés. */
export function parseTwitchSchedule(body: unknown, login: string): ChannelUpcoming[] {
  const data = isRecord(body) && isRecord(body.data) ? body.data : {};
  const channel = text(typeof data.broadcaster_name === 'string' ? data.broadcaster_name : login, 60);
  const out: ChannelUpcoming[] = [];
  for (const seg of Array.isArray(data.segments) ? data.segments : []) {
    if (!isRecord(seg) || typeof seg.id !== 'string' || typeof seg.start_time !== 'string' || seg.canceled_until) continue;
    const start = Date.parse(seg.start_time);
    if (Number.isNaN(start)) continue;
    const category = isRecord(seg.category) && typeof seg.category.name === 'string' ? seg.category.name : '';
    out.push({ platform: 'tw', id: seg.id.slice(0, 120), channelId: login, channel, title: text(typeof seg.title === 'string' ? seg.title : ''), start: new Date(start).toISOString(), category: text(category, 80), thumb: '', premiere: false });
  }
  return out;
}

/** Garde ce qui commence dans la fenêtre, du plus proche au plus lointain, sans doublon. */
export function upcomingWindow(items: ChannelUpcoming[], now = Date.now()): ChannelUpcoming[] {
  const seen = new Set<string>();
  return items
    .filter((i) => { const t = Date.parse(i.start); return t >= now - LATE_MS && t <= now + UPCOMING_WINDOW_MS; })
    .sort((a, b) => a.start.localeCompare(b.start))
    .filter((i) => { const k = i.platform + ':' + i.id; if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, MAX_ITEMS);
}

/** Lance `run` sur chaque élément, `CONCURRENCY` à la fois ; une erreur n'arrête pas les autres. */
async function pool<T>(list: T[], run: (x: T) => Promise<void>): Promise<void> {
  const queue = [...list];
  const worker = async (): Promise<void> => {
    for (let x = queue.shift(); x !== undefined; x = queue.shift()) await run(x).catch(() => undefined);
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
}

async function youtubeUpcoming(ctx: LtContext, yt: string[]): Promise<ChannelUpcoming[]> {
  const candidates: ChannelUpcoming[] = [];
  await pool(yt, async (id) => {
    const feed = await youtubeFeed(ctx, id);
    for (const v of feed.videos) {
      if (v.views !== 0 || !YT_VIDEO_ID.test(v.id)) continue;
      candidates.push({ platform: 'yt', id: v.id, channelId: v.channelId, channel: v.channel, title: v.title, start: '', category: '', thumb: v.thumb, premiere: false });
    }
  });
  const out: ChannelUpcoming[] = [];
  await pool(candidates.slice(0, MAX_YT_PROBES), async (c) => {
    const got = await ctx.state.cache.get(`ch:ytu:${c.id}`, (v: { start: string } | null) => (v ? PROBE_TTL_MS : NOT_UPCOMING_TTL_MS), async () =>
      parseYoutubeUpcoming(await youtubePage(ctx, 'watch?v=' + c.id)));
    if (got) out.push({ ...c, start: got.start, premiere: got.premiere });
  });
  return out;
}

/** Identifiants Twitch (planning demandé par identifiant, pas par login). */
async function twitchIds(ctx: LtContext, logins: string[]): Promise<Record<string, string> | null> {
  return ctx.state.cache.get('ch:twid:' + [...logins].sort().join(','), USER_ID_TTL_MS, async () => {
    const data = await helix(ctx, 'users?' + logins.slice(0, 100).map((l) => 'login=' + encodeURIComponent(l)).join('&'));
    if (data === undefined) return null;
    const out: Record<string, string> = {};
    for (const u of data) if (isRecord(u) && typeof u.login === 'string' && typeof u.id === 'string') out[u.login.toLowerCase()] = u.id;
    return out;
  });
}

async function twitchUpcoming(ctx: LtContext, tw: string[]): Promise<ChannelUpcoming[] | null> {
  if (!tw.length) return [];
  const ids = await twitchIds(ctx, tw);
  if (ids === null) return null;
  const out: ChannelUpcoming[] = [];
  await pool(tw.filter((l) => ids[l]).slice(0, MAX_TW_SCHEDULES), async (login) => {
    const items = await ctx.state.cache.get(`ch:tws2:${login}`, SCHEDULE_TTL_MS, async () => {
      const auth = await twitchAuth(ctx);
      if (auth === undefined) return [];
      const url = 'https://api.twitch.tv/helix/schedule?' + new URLSearchParams({ broadcaster_id: ids[login] as string, first: '10' }).toString();
      // Sans planning, Twitch répond 404 : c'est une réponse (rien de prévu), pas une panne.
      const body = await getJson(ctx, url, { headers: { 'client-id': auth.client, authorization: 'Bearer ' + auth.token } }, 8_000)
        .catch((err: unknown) => { if (err instanceof LtError && err.code === 'upstream_404') return null; throw err; });
      return parseTwitchSchedule(body, login);
    });
    out.push(...items);
  });
  return out;
}

/** GET /channels/upcoming?yt=…&tw=… : lives et premières prévus dans les 7 prochains jours. */
export async function channelUpcoming(ctx: LtContext, yt: string[], tw: string[]): Promise<{ items: ChannelUpcoming[]; twitch: boolean }> {
  const [y, t] = await Promise.all([youtubeUpcoming(ctx, yt), twitchUpcoming(ctx, tw).catch(() => [])]);
  return { items: upcomingWindow([...y, ...(t ?? [])]), twitch: t !== null && env('TWITCH_CLIENT_ID') !== undefined };
}
