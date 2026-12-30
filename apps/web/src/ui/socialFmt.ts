import { safeTmdbImage } from './safeImg';
import { UserApiError } from '../data/userApi';
import { avatarAttrs } from './avatar-art';
import { esc } from './util';
import { t } from '../i18n';

interface SocialPerson { handle?: { full?: string; name?: string; tag?: string } | null; nickname?: string | null; avatar?: string | null; avatarColor?: string | null }
type Person = SocialPerson | null | undefined;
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

export function socialErrorMessage(err: unknown): string {
  if (!(err instanceof UserApiError)) return t('Une erreur est survenue.');
  if (err.status === 0 || err.code === 'network') return t('Serveur injoignable pour le moment.');
  return ADD_ERRORS[err.code] || t('Erreur ({code}).', { code: err.code });
}

const pad = (n: number): string => String(n).padStart(2, '0');

export function episodeCode(w: WatchInfo | null | undefined): string {
  return w && w.type === 'series' && w.season != null && w.episode != null ? 'S' + pad(w.season) + 'E' + pad(w.episode) : '';
}

export function clock(sec: unknown): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? h + ':' + pad(m) + ':' + pad(r) : m + ':' + pad(r);
}

export function livePos(w: WatchInfo, now = Date.now()): number {
  const base = Number(w.pos) || 0;
  if (w.paused) return base;
  const p = base + Math.max(0, now - (w.at || now)) / 1000;
  return w.duration ? Math.min(p, Number(w.duration)) : p;
}

export function watchLine(w: WatchInfo): string {
  return [episodeCode(w), clock(livePos(w)), w.paused ? t('en pause') : ''].filter(Boolean).join(' · ');
}

export function remainingLabel(w: WatchInfo): string {
  const d = Number(w.duration) || 0;
  if (d <= 0) return '';
  const min = Math.ceil(Math.max(0, d - livePos(w)) / 60);
  if (min < 1) return t('terminé');
  return min < 60 ? t('reste {min} min', { min }) : t('reste {v} h {pad}', { v: Math.floor(min / 60), pad: pad(min % 60) });
}

export function watchState(w: WatchInfo, now = Date.now()): { paused: boolean; label: string } {
  if (!w.paused) return { paused: false, label: t('En lecture') };
  const since = w.movedAt && now - w.movedAt >= 60000 ? ago(w.movedAt, now) : '';
  return { paused: true, label: since ? t('En pause · {since}', { since }) : t('En pause') };
}

export function progressPct(w: WatchInfo): number {
  const d = Number(w.duration) || 0;
  return d > 0 ? Math.max(0, Math.min(100, Math.round((livePos(w) / d) * 100))) : 0;
}

export function ago(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return '';
  const m = Math.max(0, Math.round((now - ts) / 60000));
  if (m < 1) return t('à l’instant');
  if (m < 60) return t('{m} min', { m });
  const h = Math.round(m / 60);
  if (h < 24) return t('{h} h', { h });
  return t('{d} j', { d: Math.round(h / 24) });
}

export function agoText(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return '';
  const a = ago(ts, now);
  return Math.round((now - ts) / 60000) < 1 ? a : t('il y a {ago}', { ago: a });
}

const colorOf = (c: unknown): string => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#3b3750');
export const nameOf = (p: Person): string => (p && p.handle && p.handle.full) || '?';
export const shortName = (p: Person): string => (p && (p.nickname || (p.handle && p.handle.name))) || '?';
const tagOf = (p: Person): string => (p && p.handle && p.handle.tag ? '#' + p.handle.tag : '');
const initialOf = (p: Person): string => (Array.from(shortName(p))[0] || '?').toUpperCase();
export const byName = (a: Person, b: Person): number => shortName(a).localeCompare(shortName(b), 'fr');

export const nameHTML = (p: Person): string => esc(shortName(p)) + (tagOf(p) ? '<span class="ss-tag">' + esc(tagOf(p)) + '</span>' : '');

export function posterSrc(p: unknown): string {
  return safeTmdbImage(p, 'w342') || '';
}

function posterTint(title: unknown): string {
  const tints = ['#a0552a', '#2d5d73', '#3c4a5c', '#7a2e2e', '#2f5a3e', '#5b3a7a'];
  let h = 0;
  for (const c of String(title || '')) h = (h * 31 + (c.codePointAt(0) as number)) >>> 0;
  return tints[h % tints.length];
}

export function posterBox(src: unknown, title: unknown, cls: string): string {
  const url = posterSrc(src);
  if (url) return '<span class="ss-poster ' + cls + '"><img src="' + esc(url) + '" alt="" loading="lazy"></span>';
  return '<span class="ss-poster ' + cls + '" style="background:' + posterTint(title) + '" aria-hidden="true">' + esc(String(title || '').slice(0, 14).toUpperCase()) + '</span>';
}

export function avatarHTML(p: Person, size = '', status = ''): string {
  const dot = status ? '<i class="ss-pdot is-' + esc(status) + '" aria-hidden="true"></i>' : '';
  return '<span class="ss-av ' + size + '"' + avatarAttrs(p && p.avatar, colorOf(p && p.avatarColor)) + '>' +
    '<span class="ss-ini" aria-hidden="true">' + esc(initialOf(p)) + '</span>' + dot + '</span>';
}

export function customStatusText(cs: { emoji?: string; text?: string; expiresAt?: number } | null | undefined, now = Date.now()): string {
  if (!cs || (cs.expiresAt && cs.expiresAt < now)) return '';
  return [cs.emoji, cs.text].filter(Boolean).join(' ');
}
