/* Modèle de l'édition du profil social (Social v3, lot F2) : brouillon, validation, différences à envoyer, cooldown du tag,
 * réordonnancement des favoris. Fonctions pures, sans DOM ni réseau : le formulaire (socialProfile.js) les appelle. */
import { validateHandle } from '../data/socialV2Api';
import { t as tr } from '../i18n';

export const BIO_MAX = 140;
export const STATUS_TEXT_MAX = 60;
export const FAVORITES_MAX = 4;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

interface Favorite { type: string; tmdbId: number; title?: string; poster?: string; backdrop?: string }
interface Banner { posY?: unknown; [k: string]: unknown }
type Prefs = Record<string, unknown> & { notify: Record<string, unknown> };
interface CustomStatus { emoji?: string; text?: string; expiresAt?: number }
/** Profil tel que le serveur le renvoie (champs lus par le brouillon). */
interface ProfileIn { handle: { name: string }; avatarColor: string; bio?: string | null; customStatus?: CustomStatus | null; banner?: Banner | null; favorites?: Favorite[] }
export interface Draft {
  name: string; avatarColor: string; avatar: string | null; bio: string; presence: string; emoji: string; statusText: string;
  expiry: string; expiresAt?: number; banner: Banner | null; favorites: Favorite[]; prefs: Prefs;
}

/** Couleurs d'avatar proposées (maquette). */
export const COLORS: [string, string][] = [['#ff5a36', tr('Corail')], ['#7b5cff', tr('Violet')], ['#1f9d77', tr('Vert')], ['#3b82c4', tr('Bleu')], ['#e0912f', tr('Ambre')], ['#c2417f', tr('Rose')]];
export const PRESENCE: [string, string, string][] = [['online', tr('En ligne'), '#3ddc84'], ['away', tr('Absent'), '#f5b700'], ['dnd', tr('Ne pas déranger'), '#ff5a6a'], ['invisible', tr('Invisible'), '#6b6778']];
export const EXPIRIES: [string, string][] = [['4h', tr('dans 4 h')], ['tonight', tr('ce soir')], ['never', 'jamais']];
/** Emojis proposés pour le statut personnalisé (écran Profil et éditeur de la sidebar). */
export const EMOJIS = ['🍿', '🎬', '🎥', '📺', '🛋️', '🌙', '☕', '🎧', '😴', '🤩', '😎', '🥳', '🤔', '🔥', '❤️', '👀', '🧠', '👾', '🚀', '🦇', '🧙', '🐉', '🎮', '🌧️'];

export const PREF_CHOICES: Record<string, [string, string][]> = {
  activityVisibility: [['friends', tr('Amis')], ['favorites', tr('Favoris')], ['nobody', tr('Personne')]],
  watchWith: [['open', tr('Libre')], ['ask', tr('Me demander')], ['never', tr('Jamais')]],
  libraryVisibility: [['friends', tr('Amis')], ['household', tr('Foyer')], ['private', tr('Privée')]],
  messagesFrom: [['friends', tr('Amis')], ['favorites', tr('Favoris')], ['household', tr('Foyer')]],
  playbackSocial: [['all', tr('Tout')], ['messages', tr('Messages seuls')], ['cinema', tr('Mode cinéma')]],
};

/** Nombre de caractères (graphèmes) d'un texte. */
export function charCount(s: unknown): number {
  const t = String(s || '');
  if (typeof Intl !== 'undefined' && Intl.Segmenter) return Array.from(new Intl.Segmenter('fr', { granularity: 'grapheme' }).segment(t)).length;
  return Array.from(t).length;
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

/**
 * Brouillon depuis les données du serveur. `avatar` : avatar illustré du profil (auth), `status` : présence.
 * `expiry` vaut 'keep' (échéance déjà posée, conservée), '4h', 'tonight' ou 'never'.
 */
export function makeDraft(profile: ProfileIn, prefs: Prefs, status?: string, avatar?: string | null): Draft {
  const cs: CustomStatus = profile.customStatus || {};
  return {
    name: profile.handle.name,
    avatarColor: profile.avatarColor,
    avatar: avatar || null,
    bio: profile.bio || '',
    presence: status || 'online',
    emoji: cs.emoji || '',
    statusText: cs.text || '',
    expiry: cs.expiresAt ? 'keep' : 'never',
    expiresAt: cs.expiresAt,
    banner: profile.banner ? clone(profile.banner) : null,
    favorites: clone(profile.favorites || []),
    prefs: clone(prefs),
  };
}

export const cloneDraft = clone;

/** Échéance (epoch ms) d'un choix « dans 4 h » / « ce soir » / « jamais » ; undefined pour jamais. */
function expiryAt(choice: string, now = Date.now()): number | undefined {
  if (choice === '4h') return now + 4 * HOUR_MS;
  if (choice === 'tonight') {
    const d = new Date(now);
    d.setHours(23, 59, 0, 0);
    return d.getTime() > now ? d.getTime() : now + 4 * HOUR_MS;
  }
  return undefined;
}

/** Erreurs de validation par champ ({} si le brouillon est valide). */
export function validateDraft(d: Draft): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = d.name.trim();
  if (!validateHandle(name + '#AAAA')) errors.name = tr('Le pseudo fait de 2 à 20 caractères : lettres, chiffres, espace, _ ou -.');
  if (charCount(d.bio) > BIO_MAX) errors.bio = tr('La bio fait {BIO_MAX} caractères au plus.', { BIO_MAX });
  if (charCount(d.statusText) > STATUS_TEXT_MAX) errors.status = tr('Le statut fait {STATUS_TEXT_MAX} caractères au plus.', { STATUS_TEXT_MAX });
  if (d.favorites.length > FAVORITES_MAX) errors.favorites = tr('Quatre favoris au plus.');
  return errors;
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Statut personnalisé à envoyer : objet, ou null pour l'effacer. */
export function customStatusOf(d: Pick<Draft, 'emoji' | 'statusText' | 'expiry' | 'expiresAt'>, now?: number): CustomStatus | null {
  const text = d.statusText.trim();
  if (!d.emoji && !text) return null;
  const out: CustomStatus = {};
  if (d.emoji) out.emoji = d.emoji;
  if (text) out.text = text;
  const at = d.expiry === 'keep' ? d.expiresAt : expiryAt(d.expiry, now);
  if (at) out.expiresAt = at;
  return out;
}

/**
 * Ce qui a changé entre `base` et `draft`, réparti selon les routes : { profile, avatar, prefs, presence }. Chaque entrée
 * n'existe que si elle change ; `profile` est le corps partiel de PUT /profile, `prefs` celui de PUT /prefs.
 */
export function diffDraft(base: Draft, draft: Draft, now = Date.now()): { profile?: Record<string, unknown>; avatar?: string | null; presence?: string; prefs?: Record<string, unknown> } {
  const out: { profile?: Record<string, unknown>; avatar?: string | null; presence?: string; prefs?: Record<string, unknown> } = {};
  const profile: Record<string, unknown> = {};
  const name = draft.name.trim();
  if (name !== base.name) profile.name = name;
  if (draft.avatarColor.toLowerCase() !== base.avatarColor.toLowerCase()) profile.avatarColor = draft.avatarColor;
  const bio = draft.bio.trim();
  if (bio !== base.bio.trim()) profile.bio = bio === '' ? null : bio;
  const baseHas = Boolean(base.emoji || base.statusText.trim());
  const statusChanged = draft.emoji !== base.emoji || draft.statusText.trim() !== base.statusText.trim() || draft.expiry !== base.expiry;
  if (statusChanged) {
    const after = customStatusOf(draft, now);
    if (after !== null || baseHas) profile.customStatus = after;
  }
  if (!sameJson(base.banner, draft.banner)) profile.banner = draft.banner;
  if (!sameJson(base.favorites, draft.favorites)) profile.favorites = draft.favorites;
  if (Object.keys(profile).length) out.profile = profile;
  if ((draft.avatar || null) !== (base.avatar || null)) out.avatar = draft.avatar;
  if (draft.presence !== base.presence) out.presence = draft.presence;
  const prefs: Record<string, unknown> = {};
  for (const k of Object.keys(draft.prefs)) {
    if (k === 'notify') continue;
    if (draft.prefs[k] !== base.prefs[k]) prefs[k] = draft.prefs[k];
  }
  const notify: Record<string, unknown> = {};
  for (const k of Object.keys(draft.prefs.notify)) if (draft.prefs.notify[k] !== base.prefs.notify[k]) notify[k] = draft.prefs.notify[k];
  if (Object.keys(notify).length) prefs.notify = notify;
  if (Object.keys(prefs).length) out.prefs = prefs;
  return out;
}

/** Temps restant avant le prochain tirage de tag : { locked, ms, label }. */
export function tagCooldown(profile: { tagChangeableAt?: number } | null | undefined, now = Date.now()): { locked: boolean; ms: number; label: string } {
  const at = profile && profile.tagChangeableAt;
  if (!at || at <= now) return { locked: false, ms: 0, label: '' };
  const ms = at - now;
  const days = Math.ceil(ms / DAY_MS);
  const label = days > 1 ? tr('Nouveau tag possible dans {days} jours', { days }) : ms > HOUR_MS ? tr('Nouveau tag possible dans {v} h', { v: Math.ceil(ms / HOUR_MS) }) : tr('Nouveau tag possible dans moins d’une heure');
  return { locked: true, ms, label };
}

/** Déplace le favori `from` à la position `to` (nouvelle liste ; l'ancienne reste intacte). */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list.slice();
  const next = list.slice();
  const [it] = next.splice(from, 1);
  next.splice(to, 0, it);
  return next;
}

/** Ajoute un titre aux favoris (refusé si déjà présent ou si la liste est pleine). */
export function addFavorite(list: Favorite[], fav: Favorite): Favorite[] {
  if (list.length >= FAVORITES_MAX || list.some((f) => f.tmdbId === fav.tmdbId && f.type === fav.type)) return list;
  return [...list, fav];
}

/** Cadrage vertical de la bannière en % (0 = haut de l'image, 100 = bas) ; 50 quand il n'est pas réglé. */
export function bannerPosY(banner: Banner | null | undefined): number {
  const y = banner ? Number(banner.posY) : NaN;
  return Number.isFinite(y) ? Math.min(100, Math.max(0, Math.round(y))) : 50;
}

/** Valeur CSS de `background-position` pour une bannière. */
export const bannerPosCss = (banner: Banner | null | undefined): string => tr('center {banner}%', { banner: bannerPosY(banner) });

/** Nouveau cadrage après un glissé de `dy` px (l'image suit le doigt) sur une zone `w`×`h` ; les backdrops TMDB sont en 16/9. */
export function panBannerY(startY: number, dy: number, w: number, h: number): number {
  const range = Math.max(h, w * 9 / 16) - h;
  if (!(range > 0)) return startY;
  return Math.min(100, Math.max(0, Math.round(startY - (dy / range) * 100)));
}

/** Titre TMDB (search/multi) -> { type, tmdbId, title, poster, backdrop } ; null pour une personne ou un résultat sans id. */
export function mediaOf(r: { media_type?: string; id?: number; title?: string; name?: string; poster_path?: string | null; backdrop_path?: string | null } | null | undefined): Favorite & { title: string; poster: string; backdrop: string } | null {
  if (!r || (r.media_type !== 'movie' && r.media_type !== 'tv') || !r.id) return null;
  return {
    type: r.media_type === 'tv' ? 'series' : 'movie',
    tmdbId: r.id as number,
    title: r.title || r.name || '',
    poster: r.poster_path || '',
    backdrop: r.backdrop_path || '',
  };
}
