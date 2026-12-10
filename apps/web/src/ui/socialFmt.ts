/* Aides d'affichage partagées par la barre latérale des amis, la fiche ami et le fil d'activité (Social v3, lot F1) :
 * formats de durée, noms, avatars (rendu par collections avec repli lettre colorée), affiches. Tout texte venant du serveur
 * ou de l'utilisateur passe par esc() ; la couleur d'avatar est filtrée (aucun texte serveur dans un style). */
import { safeTmdbImage } from './safeImg';
import { UserApiError } from '../data/userApi';
import { avatarAttrs } from './avatar-art';
import { esc } from './util';
import { t } from '../i18n';

/** Personne vue par l'interface sociale (ami, membre, auteur). */
interface SocialPerson { handle?: { full?: string; name?: string; tag?: string } | null; nickname?: string | null; avatar?: string | null; avatarColor?: string | null }
type Person = SocialPerson | null | undefined;
/** Lecture en cours d'un ami. */
interface WatchInfo { type?: string; season?: number | null; episode?: number | null; pos?: unknown; paused?: boolean; at?: number; duration?: unknown; movedAt?: number }

export const STATUS_OPTIONS: [string, string][] = [['online', t('En ligne')], ['away', t('Absent')], ['dnd', t('Ne pas déranger')], ['invisible', t('Invisible')]];
export const SEEN_LABEL: Record<string, string> = { online: t('En ligne'), away: t('Absent'), dnd: t('Ne pas déranger'), offline: t('Hors ligne') };

export const ADD_ERRORS: Record<string, string> = {
  invalid_handle: t('Pseudo invalide : écris Nom#TAG (2 à 20 caractères, puis # et 4 caractères).'),
  handle_not_found: t('Aucun profil avec ce pseudo exact.'),
  already_friends: t('Vous êtes déjà amis.'),
  already_requested: t('Une demande est déjà en attente.'),
  self: t('Tu ne peux pas t’ajouter toi-même.'),
  friend_limit_reached: t('Limite d’amis atteinte.'),
  rate_limited: t('Trop de tentatives, réessaie dans un instant.'),
  forbidden: t('Action refusée.'),
};

/** Message lisible d'une erreur de l'API sociale (les codes inconnus restent visibles pour le diagnostic). */
export function socialErrorMessage(err: unknown): string {
  if (!(err instanceof UserApiError)) return t('Une erreur est survenue.');
  if (err.status === 0 || err.code === 'network') return t('Serveur injoignable pour le moment.');
  return ADD_ERRORS[err.code] || t('Erreur ({code}).', { code: err.code });
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** « S01E03 » pour une série avec saison et épisode ; chaîne vide sinon. */
export function episodeCode(w: WatchInfo | null | undefined): string {
  return w && w.type === 'series' && w.season != null && w.episode != null ? 'S' + pad(w.season) + 'E' + pad(w.episode) : '';
}

/** Durée d'une position en secondes : « 34:12 », ou « 1:02:03 » à partir d'une heure. */
export function clock(sec: unknown): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? h + ':' + pad(m) + ':' + pad(r) : m + ':' + pad(r);
}

/** Position estimée à `now` : le relevé vieillit tant que la lecture n'est pas en pause (plafonnée à la durée). */
export function livePos(w: WatchInfo, now = Date.now()): number {
  const base = Number(w.pos) || 0;
  if (w.paused) return base;
  const p = base + Math.max(0, now - (w.at || now)) / 1000;
  return w.duration ? Math.min(p, Number(w.duration)) : p;
}

/** « S01E03 · 34:12 » (ou « 1:02:03 » pour un film), suffixe « en pause » si la lecture est arrêtée. */
export function watchLine(w: WatchInfo): string {
  return [episodeCode(w), clock(livePos(w)), w.paused ? t('en pause') : ''].filter(Boolean).join(' · ');
}

/** Temps restant avant la fin : « reste 34 min », « reste 1 h 05 » ; chaîne vide si la durée est inconnue. */
export function remainingLabel(w: WatchInfo): string {
  const d = Number(w.duration) || 0;
  if (d <= 0) return '';
  const min = Math.ceil(Math.max(0, d - livePos(w)) / 60);
  if (min < 1) return t('terminé');
  return min < 60 ? t('reste {min} min', { min }) : t('reste {v} h {pad}', { v: Math.floor(min / 60), pad: pad(min % 60) });
}

/** État de la lecture d'un ami : « En lecture », ou « En pause » avec l'ancienneté de l'arrêt (`movedAt`) à partir d'une minute. */
export function watchState(w: WatchInfo, now = Date.now()): { paused: boolean; label: string } {
  if (!w.paused) return { paused: false, label: t('En lecture') };
  const since = w.movedAt && now - w.movedAt >= 60000 ? ago(w.movedAt, now) : '';
  return { paused: true, label: since ? t('En pause · {since}', { since }) : t('En pause') };
}

/** Part de la durée déjà vue, en pourcentage entier (0 si la durée est inconnue). */
export function progressPct(w: WatchInfo): number {
  const d = Number(w.duration) || 0;
  return d > 0 ? Math.max(0, Math.min(100, Math.round((livePos(w) / d) * 100))) : 0;
}

/** Durée écoulée depuis `ts` (epoch ms) : « 12 min », « 3 h », « 2 j ». Chaîne vide si inconnue. */
export function ago(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return '';
  const m = Math.max(0, Math.round((now - ts) / 60000));
  if (m < 1) return t('à l’instant');
  if (m < 60) return t('{m} min', { m });
  const h = Math.round(m / 60);
  if (h < 24) return t('{h} h', { h });
  return t('{d} j', { d: Math.round(h / 24) });
}

/** « à l’instant » ou « il y a 12 min » (vide si inconnu). */
export function agoText(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return '';
  const a = ago(ts, now);
  return Math.round((now - ts) / 60000) < 1 ? a : t('il y a {ago}', { ago: a });
}

/** Couleur d'avatar : seulement une couleur hexadécimale, sinon une couleur neutre. */
const colorOf = (c: unknown): string => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#3b3750');
/** Nom#TAG complet. */
export const nameOf = (p: Person): string => (p && p.handle && p.handle.full) || '?';
/** Nom affiché : le surnom privé s'il existe, sinon le nom. */
export const shortName = (p: Person): string => (p && (p.nickname || (p.handle && p.handle.name))) || '?';
const tagOf = (p: Person): string => (p && p.handle && p.handle.tag ? '#' + p.handle.tag : '');
const initialOf = (p: Person): string => (Array.from(shortName(p))[0] || '?').toUpperCase();
export const byName = (a: Person, b: Person): number => shortName(a).localeCompare(shortName(b), 'fr');

/** Nom et #TAG en HTML (le tag en gris). */
export const nameHTML = (p: Person): string => esc(shortName(p)) + (tagOf(p) ? '<span class="ss-tag">' + esc(tagOf(p)) + '</span>' : '');

/** Affiche d'une source : URL https telle quelle, chemin TMDB converti ; sinon rien. */
export function posterSrc(p: unknown): string {
  return safeTmdbImage(p, 'w342') || '';
}

/** Couleur de repli d'une affiche sans image, stable pour un titre. */
function posterTint(title: unknown): string {
  const tints = ['#a0552a', '#2d5d73', '#3c4a5c', '#7a2e2e', '#2f5a3e', '#5b3a7a'];
  let h = 0;
  for (const c of String(title || '')) h = (h * 31 + (c.codePointAt(0) as number)) >>> 0;
  return tints[h % tints.length];
}

/** Affiche : image si la source est valide, sinon bloc coloré avec le début du titre. `cls` dimensionne (ss-poster-*). */
export function posterBox(src: unknown, title: unknown, cls: string): string {
  const url = posterSrc(src);
  if (url) return '<span class="ss-poster ' + cls + '"><img src="' + esc(url) + '" alt="" loading="lazy"></span>';
  return '<span class="ss-poster ' + cls + '" style="background:' + posterTint(title) + '" aria-hidden="true">' + esc(String(title || '').slice(0, 14).toUpperCase()) + '</span>';
}

/**
 * Avatar : illustration de la collection du profil (lettre colorée tant qu'elle n'est pas posée ou en repli), pastille de
 * présence facultative (`status` : online, away, dnd, offline). `size` : classe de taille (ss-av-m, ss-av-l, ss-av-xl).
 */
export function avatarHTML(p: Person, size = '', status = ''): string {
  const dot = status ? '<i class="ss-pdot is-' + esc(status) + '" aria-hidden="true"></i>' : '';
  return '<span class="ss-av ' + size + '"' + avatarAttrs(p && p.avatar, colorOf(p && p.avatarColor)) + '>' +
    '<span class="ss-ini" aria-hidden="true">' + esc(initialOf(p)) + '</span>' + dot + '</span>';
}

/** Libellé de statut personnalisé : « 🍿 Soirée SF », ou chaîne vide. Ignoré s'il est expiré. */
export function customStatusText(cs: { emoji?: string; text?: string; expiresAt?: number } | null | undefined, now = Date.now()): string {
  if (!cs || (cs.expiresAt && cs.expiresAt < now)) return '';
  return [cs.emoji, cs.text].filter(Boolean).join(' ');
}
