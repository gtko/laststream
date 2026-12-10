/* Social v3 (lot F4) : modèle pur de la fenêtre « Partager », des listes partagées et de la page publique d'un lien.
 * Aucun accès au réseau ni au DOM ; tout texte venant du serveur reste à afficher avec textContent. */
import { fold, posLabel } from './socialConvModel';
import { t as tr, intlLocale } from '../i18n';
import type { Json } from '../data/lt';
import type { ConvState } from './socialConvModel';

/** Média d'un partage, normalisé par `normalizeMedia`. */
export interface ShareMedia { type: 'movie' | 'series'; tmdbId: number; title: string; poster?: string; backdrop?: string; season?: number; episode?: number }
/** Destinataire de la fenêtre « Partager » : ami (`p:<pid>`) ou groupe (`g:<id>`). */
export interface ShareTarget { key: string; kind: 'friend' | 'group'; id: string; name: string; tag: string; full: string; avatar?: string; avatarColor: string | undefined; members?: string[] }
type MediaLike = Pick<ShareMedia, 'type'> & Partial<ShareMedia>;

export { posLabel };

/** Pas de réglage du moment partagé (secondes). */
export const MOMENT_STEP = 10;
/** Durée d'un extrait partagé : au moins 1 s, au plus 5 min (règle du serveur : 1 ≤ fin − début ≤ 300). */
export const CLIP_MIN_SEC = 1;
export const CLIP_MAX_SEC = 300;
export const NOTE_MAX = 140;
export const LIST_NAME_MAX = 40;

/** Chemin d'image TMDB (`/abc.jpg`), seule forme acceptée dans le message. */
const TMDB_PATH = /^\/[\w-]+\.(?:jpe?g|png|webp)$/i;

/** `tv` (interface) devient `series` (serveur) et inversement. */
const kindOf = (t: unknown): ShareMedia['type'] => (t === 'tv' || t === 'series' ? 'series' : 'movie');
const uiTypeOf = (t: unknown) => (t === 'series' || t === 'tv' ? 'tv' : 'movie');

/** Média du partage normalisé : { type: 'movie'|'series', tmdbId, title, poster?, season?, episode? } ; null si inutilisable. */
export function normalizeMedia(m: Json): ShareMedia | null {
  if (!m || typeof m !== 'object') return null;
  const tmdbId = Number(m.tmdbId);
  const title = typeof m.title === 'string' ? m.title.trim() : '';
  if (!Number.isInteger(tmdbId) || tmdbId <= 0 || !title) return null;
  const out: ShareMedia = { type: kindOf(m.type), tmdbId, title };
  if (typeof m.poster === 'string' && m.poster) out.poster = m.poster;
  if (typeof m.backdrop === 'string' && m.backdrop) out.backdrop = m.backdrop;
  if (Number.isInteger(m.season)) out.season = m.season;
  if (Number.isInteger(m.episode)) out.episode = m.episode;
  return out;
}

/** Un moment se partage seulement s'il y a une position et un contenu lisible (film, ou épisode précis). */
export function canShareMoment(media: MediaLike | null | undefined, pos: unknown): pos is number {
  if (!media || typeof pos !== 'number' || !(pos >= 0) || !Number.isFinite(pos)) return false;
  return media.type === 'movie' || (Number.isInteger(media.season) && Number.isInteger(media.episode));
}

const clampInt = (v: unknown, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));

/** Un extrait a une plage valable : début et fin entiers, 1 s ≤ fin − début ≤ 300 s. */
const clipRangeOk = (start: number, end: number) => Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end - start >= CLIP_MIN_SEC && end - start <= CLIP_MAX_SEC;

/**
 * Plage d'extrait valable et bornée à [0, durée]. `moved` ('start' | 'end') est la poignée que l'utilisateur déplace :
 * l'autre suit pour garder 1 s ≤ durée ≤ 300 s (la fenêtre glisse). Sans `moved`, le début s'ajuste (début et fin inversés
 * sont d'abord remis dans l'ordre). Durée inférieure à 1 s : plage vide { start: 0, end: durée entière }.
 */
export function clampClip(start: unknown, end: unknown, duration: unknown, moved?: 'start' | 'end' | string | null): { start: number; end: number } {
  const dur = Math.max(0, Math.floor(Number(duration) || 0));
  if (dur < CLIP_MIN_SEC) return { start: 0, end: dur };
  let s = clampInt(start, 0, dur);
  let e = clampInt(end, 0, dur);
  if (!moved && e < s) [s, e] = [e, s];
  if (moved === 'start') {
    if (e - s < CLIP_MIN_SEC) e = s + CLIP_MIN_SEC;
    if (e > dur) { e = dur; s = dur - CLIP_MIN_SEC; }
    if (e - s > CLIP_MAX_SEC) e = s + CLIP_MAX_SEC;
  } else {
    if (e - s < CLIP_MIN_SEC) s = e - CLIP_MIN_SEC;
    if (s < 0) { s = 0; e = CLIP_MIN_SEC; }
    if (e - s > CLIP_MAX_SEC) s = e - CLIP_MAX_SEC;
  }
  return { start: s, end: e };
}

/** Temps saisi (« 41:12 », « 1:02:03 », ou des secondes seules) en secondes entières ; null si illisible. */
export function parseTimecode(str: unknown): number | null {
  const t = String(str === undefined || str === null ? '' : str).trim();
  if (!t) return null;
  const parts = t.split(':');
  if (parts.length > 3 || !parts.every((x) => /^\d{1,6}$/.test(x))) return null;
  const n = parts.map(Number);
  if (n.length > 1 && n.slice(1).some((x) => x > 59)) return null;
  return n.reduce((acc, x) => acc * 60 + x, 0);
}

/** « 41:12 → 42:03 ». */
export const clipLabel = (start: number, end: number): string => posLabel(start) + ' → ' + posLabel(end);

/** Un extrait se partage si le moment de départ se partage, que la plage est valable (1 s à 5 min) et tient dans la durée connue. */
export function canShareClip(media: MediaLike | null | undefined, start: unknown, end: number, duration: unknown): boolean {
  if (!canShareMoment(media, start)) return false;
  if (!(typeof duration === 'number' && Number.isFinite(duration) && duration >= CLIP_MIN_SEC)) return false;
  return clipRangeOk(start, end) && end <= Math.floor(duration);
}

/** Position décalée de `delta` secondes, jamais négative, arrondie à la seconde. */
export const shiftPos = (pos: unknown, delta: number): number => Math.max(0, Math.round((Number(pos) || 0) + delta));

/**
 * Destinataires possibles : amis (foyer compris, sans doublon) puis groupes.
 * { key: 'p:<pid>' | 'g:<id>', kind, id, name, tag, full, avatar?, avatarColor, members? }
 */
export function buildTargets(s: Partial<Pick<ConvState, 'friends' | 'household' | 'groups'>>): ShareTarget[] {
  const out: ShareTarget[] = [];
  const seen = new Set<string>();
  for (const f of [...(s.friends || []), ...(s.household || [])]) {
    if (!f || seen.has(f.pid)) continue;
    seen.add(f.pid);
    out.push({
      key: 'p:' + f.pid, kind: 'friend', id: f.pid, name: f.nickname || f.handle.name, tag: f.handle.tag, full: f.handle.full || f.handle.name + '#' + f.handle.tag,
      avatar: f.avatar, avatarColor: f.avatarColor,
    });
  }
  for (const c of s.groups || []) {
    const g = c as Json;
    if (!g || !g.group) continue;
    out.push({
      key: 'g:' + g.group.id, kind: 'group', id: g.group.id, name: g.group.name, tag: '', full: g.group.name,
      avatarColor: g.group.members && g.group.members[0] ? g.group.members[0].avatarColor : undefined,
      members: (g.group.members || []).map((m: { pid: string }) => m.pid),
    });
  }
  return out;
}

/** Filtre sur le nom, le pseudo#TAG (accents et casse ignorés). */
export function filterTargets<T extends Pick<ShareTarget, 'name' | 'full'>>(list: T[], q: unknown): T[] {
  const n = fold(q).trim();
  if (!n) return list;
  return list.filter((t) => fold(t.name).includes(n) || fold(t.full).includes(n));
}

/** Clés présélectionnées : pids d'amis (`to`) et conversation (`conv` : « dm:<pid> » ou « g:<id> »), limitées aux destinataires connus. */
export function preselect(targets: readonly Pick<ShareTarget, 'key'>[], to: unknown, conv: unknown): string[] {
  const keys: string[] = [];
  const known = new Set(targets.map((t) => t.key));
  const add = (k: string) => { if (known.has(k) && !keys.includes(k)) keys.push(k); };
  if (Array.isArray(to)) to.forEach((pid) => add('p:' + pid));
  if (typeof conv === 'string') {
    if (conv.startsWith('dm:')) add('p:' + conv.slice(3));
    else if (conv.startsWith('g:')) add('g:' + conv.slice(2));
  }
  return keys;
}

/** Corps `to` de POST /share. */
const toOf = (keys: readonly string[]) => keys.map((k) => (k.startsWith('g:') ? { group: k.slice(2) } : { pid: k.slice(2) }));

/** Pids d'amis visés (amis choisis et membres des groupes choisis, sans doublon), pour la watch party. */
export function friendPids(targets: readonly Pick<ShareTarget, 'key' | 'kind' | 'id' | 'members'>[], keys: readonly string[], mePid: string | null | undefined): string[] {
  const out = new Set<string>();
  for (const t of targets) {
    if (!keys.includes(t.key)) continue;
    if (t.kind === 'friend') out.add(t.id);
    else (t.members || []).forEach((p) => { if (p !== mePid) out.add(p); });
  }
  return [...out];
}

/** Libellé du bouton d'envoi : « Envoyer à Léa et Hugo », « Envoyer à Léa, Hugo et 2 autres ». */
export function sendLabel(targets: readonly Pick<ShareTarget, 'key' | 'name'>[], keys: readonly string[], clip = false): string {
  const names = targets.filter((t) => keys.includes(t.key)).map((t) => t.name);
  const send = clip ? tr('Envoyer l’extrait') : tr('Envoyer');
  if (!names.length) return send;
  if (names.length === 1) return send + ' à ' + names[0];
  if (names.length === 2) return tr('{send} à {v} et {v2}', { send, v: names[0], v2: names[1] });
  const rest = names.length - 2;
  return tr('{send} à {v}, {v2} et {rest} autre', { send, v: names[0], v2: names[1], rest }) + (rest > 1 ? 's' : '');
}

/** Référence « titre » d'un message (TitleRef). */
function titleRefOf(media: ShareMedia) {
  const t: { type: string; tmdbId: number; title: string; poster?: string } = { type: media.type, tmdbId: media.tmdbId, title: media.title };
  if (media.poster) t.poster = media.poster;
  return t;
}

/** Référence « moment » d'un message (MomentRef). */
function momentRefOf(media: ShareMedia, pos: number, end?: number) {
  const m: { type: string; tmdbId: number; title: string; pos: number; end?: number; season?: number; episode?: number; still?: string } = { type: media.type, tmdbId: media.tmdbId, title: media.title, pos: shiftPos(pos, 0) };
  if (end !== undefined) m.end = shiftPos(end, 0);
  if (Number.isInteger(media.season)) m.season = media.season;
  if (Number.isInteger(media.episode)) m.episode = media.episode;
  // Visuel de la carte : le fond du titre s'il est connu (sinon le destinataire le retrouve par l'identifiant).
  if (typeof media.backdrop === 'string' && TMDB_PATH.test(media.backdrop)) m.still = media.backdrop;
  return m;
}

/** Mode 'clip' utilisable : moment partageable et plage de 1 s à 5 min (la durée du titre est vérifiée par la fenêtre). */
const clipOk = (media: MediaLike | null | undefined, pos: unknown, end: unknown): pos is number => canShareMoment(media, pos) && clipRangeOk(shiftPos(pos, 0), typeof end === 'number' ? shiftPos(end, 0) : NaN);

/**
 * Corps de POST /share. `mode` : 'moment', 'clip' (extrait : `pos` à `end`) ou 'title'. Renvoie null s'il n'y a pas de destinataire ou de contenu valable.
 * @param {{ keys: string[], media: any, mode?: string, pos?: number, end?: number, body?: string }} o
 */
export function buildShareInput({ keys, media, mode, pos, end, body }: { keys: string[]; media: ShareMedia | null; mode?: string; pos?: number; end?: number; body?: string }) {
  if (!keys.length || !media) return null;
  const text = String(body || '').trim();
  const extra = text ? { body: text.slice(0, 1000) } : {};
  if (mode === 'moment' && canShareMoment(media, pos)) return { to: toOf(keys), kind: 'moment', moment: momentRefOf(media, pos), ...extra };
  if (mode === 'clip' && clipOk(media, pos, end)) return { to: toOf(keys), kind: 'moment', moment: momentRefOf(media, pos, end as number), ...extra };
  return { to: toOf(keys), kind: 'title', title: titleRefOf(media), ...extra };
}

/**
 * Corps de POST /share-links.
 * @param {{ media: any, mode?: string, pos?: number, end?: number, withInvite?: boolean, note?: string }} o
 * @returns {{ type: string, tmdbId: number, withInvite: boolean, pos?: number, end?: number, note?: string }}
 */
export function buildLinkInput({ media, mode, pos, end, withInvite, note }: { media: ShareMedia; mode?: string; pos?: number; end?: number; withInvite?: boolean; note?: string }) {
  const out: { type: string; tmdbId: number; withInvite: boolean; pos?: number; end?: number; note?: string } = { type: media.type, tmdbId: media.tmdbId, withInvite: !!withInvite };
  if (mode === 'moment' && canShareMoment(media, pos)) out.pos = shiftPos(pos, 0);
  if (mode === 'clip' && clipOk(media, pos, end)) { out.pos = shiftPos(pos, 0); out.end = shiftPos(end, 0); }
  const n = String(note || '').trim();
  if (n) out.note = n.slice(0, NOTE_MAX);
  return out;
}

/** Clé de cache d'un lien créé : le même choix redonne le même lien (sans réserver une autre invitation). */
export const linkKey = (o: { type: string; tmdbId: number; pos?: number; end?: number; withInvite?: boolean; note?: string }): string => [o.type, o.tmdbId, o.pos === undefined ? '' : o.pos, o.end === undefined ? '' : o.end, o.withInvite ? 1 : 0, o.note || ''].join('|');

/** Invitations libres du compte, depuis la réponse de /invites. */
export const freeInvites = (d: Json): number => (d && Array.isArray(d.invites) ? d.invites.filter((i: { state?: string }) => i.state === 'free').length : 0);

export const invitesText = (n: number): string => (n > 0 ? tr('Il en reste {n}.', { n }) : tr('Il ne t’en reste plus.'));

/** Texte qui accompagne le lien dans un message, un e-mail ou le partage système. */
export function shareText(media: ShareMedia, pos: unknown, mode?: string, end?: number): string {
  if (mode === 'clip' && clipOk(media, pos, end)) return tr('{title} de {pos} à {end} sur Laststream', { title: media.title, pos: posLabel(pos), end: posLabel(end as number) });
  return mode === 'moment' && canShareMoment(media, pos)
    ? tr('{title} à {pos} sur Laststream', { title: media.title, pos: posLabel(pos) })
    : tr('{title} sur Laststream', { title: media.title });
}

/** Code d'un lien public : `#/t/<code>` ou chemin `/t/<code>` (page servie par le Worker). Chaîne vide sinon. */
export function shareCodeFrom(hash: string | null | undefined, pathname: string | null | undefined): string {
  const h = /^#\/t\/([A-Za-z0-9_-]{10,64})\/?$/.exec(hash || '');
  if (h) return h[1] as string;
  const p = /^\/t\/([A-Za-z0-9_-]{10,64})\/?$/.exec(pathname || '');
  return p ? (p[1] as string) : '';
}

/** Liste partagée : `#/list/<id>`. */
export function listIdFrom(hash: string | null | undefined): string {
  const m = /^#\/list\/([A-Za-z0-9_-]{1,64})\/?$/.exec(hash || '');
  return m ? (m[1] as string) : '';
}

/** Adresse de la fiche d'un titre dans l'application. */
export const ficheHash = (type: unknown, tmdbId: number | string): string => '#/' + uiTypeOf(type) + '/' + tmdbId;

/** Lien vers l'inscription existante avec le code d'invitation (`/?invite=<code>`), relatif à l'origine donnée. */
export function signupUrl(origin: string, code: string): string {
  return String(origin).replace(/\/+$/, '') + '/?invite=' + encodeURIComponent(code);
}

/** Texte « Recommandé de X à Y » (extrait) ou « À partir de 1:12:34 » du moment recommandé, ou '' pour un titre entier. */
export function momentNote(view: { pos?: unknown; end?: unknown } | null | undefined): string {
  if (!view || typeof view.pos !== 'number') return '';
  if (typeof view.end === 'number' && view.end > view.pos) return tr('Recommandé de {pos} à {end}', { pos: posLabel(view.pos), end: posLabel(view.end) });
  return view.pos > 0 ? tr('Recommandé à partir de {pos}', { pos: posLabel(view.pos) }) : '';
}

/** Nom de celui qui a ajouté un élément : « toi », le pseudo d'un membre, ou « un ancien membre ». */
export function adderName(pid: string, list: { members?: { pid: string; nickname?: string; handle: { name: string } }[] }, mePid: string | null | undefined): string {
  if (pid === mePid) return 'toi';
  const m = (list.members || []).find((x) => x.pid === pid);
  return m ? m.nickname || m.handle.name : tr('un ancien membre');
}

// ---- Mes liens publics (section « Mes liens » de la fenêtre Partager) ----

const dayMonth = (ms: number) => new Date(ms).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short' });

/**
 * Textes d'une ligne de « Mes liens » : titre (avec le moment s'il y en a un) et ligne d'état.
 * Un lien expiré (`expired`, ou `expiresAt` passé) n'est plus lisible : on l'indique et on ne propose que « Révoquer ».
 */
export function linkRow(l: { expired?: boolean; expiresAt?: number; pos?: number; end?: number; createdAt?: number; title?: string }, now: number = Date.now()): { title: string; sub: string; expired: boolean } {
  const expired = !!l.expired || (Number.isFinite(l.expiresAt) && (l.expiresAt as number) <= now);
  const at = typeof l.pos === 'number' && typeof l.end === 'number' && l.end > l.pos
    ? ' ' + tr('· de {pos} à {end}', { pos: posLabel(l.pos), end: posLabel(l.end) })
    : typeof l.pos === 'number' && l.pos > 0 ? ' · à ' + posLabel(l.pos) : '';
  const made = Number.isFinite(l.createdAt) ? tr('Créé le {createdAt}', { createdAt: dayMonth(l.createdAt as number) }) : '';
  const left = !expired && Number.isFinite(l.expiresAt)
    ? tr('expire le {expiresAt}', { expiresAt: dayMonth(l.expiresAt as number) })
    : '';
  return {
    title: (l.title || tr('Lien')) + at,
    sub: expired ? [made, tr('expiré')].filter(Boolean).join(' · ') : [made, left].filter(Boolean).join(' · '),
    expired,
  };
}

/** Message d'une erreur sur « Mes liens » (lecture ou révocation). */
export function linksErrorText(e: { status?: number; code?: string } | null | undefined, action?: string): string {
  if (e && e.status === 404 && action === 'revoke') return tr('Ce lien n’existe déjà plus.');
  if (e && e.status === 429) return tr('Trop de demandes d’un coup : réessaie dans une minute.');
  if (e && (e.status === 0 || e.code === 'network')) return tr('Serveur injoignable pour le moment.');
  return action === 'revoke' ? tr('Impossible de révoquer le lien pour le moment.') : tr('Tes liens ne peuvent pas s’afficher pour le moment.');
}
