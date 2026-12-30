import { hhmm, posLabel } from './socialChat';
import { t, intlLocale } from '../i18n';
import type { SocialState } from '../data/socialStore';
import type { ConversationV3, FriendV3, MessageV3 } from '../data/socialV3Api';

export type ConvState = Pick<SocialState, 'friends' | 'household' | 'groups' | 'conversations' | 'me'>;
type GroupData = NonNullable<Extract<ConversationV3, { group: unknown }>['group']>;
type Member = GroupData['members'][number];
export type ConvMessage = MessageV3;
export interface GroupConvInfo {
  conv: string; kind: 'group'; id: string; name: string; members: Member[]; unread: number; last: ConvMessage | null; ownerPid: string; owner: boolean;
}
export interface DmConvInfo {
  conv: string; kind: 'dm'; pid: string; name: string; tag: string; handle: FriendV3['handle']; avatar: string | undefined; avatarColor: string;
  status: string; watching: FriendV3['watching'] | undefined; known: boolean; household: boolean; unread: number; last: ConvMessage | null; friend: FriendV3 | null;
}
export type ConvInfo = (GroupConvInfo & Partial<Record<Exclude<keyof DmConvInfo, keyof GroupConvInfo>, undefined>>) | (DmConvInfo & Partial<Record<Exclude<keyof GroupConvInfo, keyof DmConvInfo>, undefined>>);
type TimelineItem = { day: string; msg?: undefined } | { msg: ConvMessage; day?: undefined };
type WinState = { active: string | null; min: string[] };

export { hhmm, posLabel };

export const QUICK_REACTIONS = [
  { emoji: '🔥', name: 'feu' }, { emoji: '😂', name: 'rire' }, { emoji: '❤️', name: t('cœur') },
  { emoji: '😱', name: 'choc' }, { emoji: '👍', name: 'pouce' },
];

export const EMOJI_TABS = [
  { id: 'recent', label: t('Récents'), list: [] },
  { id: 'cine', label: t('Ciné'), list: ['🍿', '🎬', '📺', '🎞️', '⭐', '👀', '💀', '🎭', '🎥', '📽️', '🎟️', '🏆', '🌟', '🎤', '🎧', '🎶', '🛋️', '🌙', '🔦', '🧨', '💥', '🤫'] },
  { id: 'faces', label: t('Visages'), list: ['😍', '🥲', '😴', '🤔', '😮', '🙌', '👍', '😀', '😁', '😅', '😎', '🥹', '😬', '🙄', '😤', '🤗', '😇', '🥳', '😏', '🫠', '😶', '🤭'] },
  { id: 'react', label: t('Réactions'), list: ['🔥', '😂', '😱', '🤯', '❤️', '👏', '😭', '💯', '👎', '🙏', '💔', '🤣', '😢', '😡', '🤩', '🫶', '✨', '🎉', '💪', '🤝', '🥵', '🤌'] },
];
const RECENT_EMOJIS_DEFAULT = ['🔥', '😂', '😱', '🤯', '❤️', '👏', '😭'];

export const GROUP_NAME_MAX = 40;
export const GROUP_MEMBERS_MIN = 2;
export const GROUP_MEMBERS_MAX = 19;
export const POLL_OPTIONS_MIN = 2;
export const POLL_OPTIONS_MAX = 6;
export const POLL_QUESTION_MAX = 120;
export const POLL_OPTION_MAX = 60;
export const MAX_TABS = 4;
export const MOBILE_MAX = 767;

export const dmConv = (pid: string): string => 'dm:' + pid;
const isGroup = (conv: unknown) => typeof conv === 'string' && conv.startsWith('g:');
const isConvId = (conv: unknown): conv is string => typeof conv === 'string' && /^(dm|g):.+/.test(conv);
export const normalizeConv = (x: unknown): string => (isConvId(x) ? x : typeof x === 'string' && x ? dmConv(x) : '');

export const colorOf = (c: unknown): string => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#3b3750');
export const initialOf = (name: string | null | undefined): string => (Array.from(name || '?')[0] || '?').toUpperCase();

export const fold = (s: unknown): string => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const findFriend = (s: Pick<ConvState, 'friends' | 'household'>, pid: string): FriendV3 | null => s.friends.find((f) => f.pid === pid) || s.household.find((f) => f.pid === pid) || null;

const withMyAvatar = (m: Member, me: ConvState['me']): Member => (me && m.pid === me.pid ? { ...m, avatarColor: me.avatarColor, avatar: me.avatar } : m);

export function convInfo(conv: string, s: ConvState): ConvInfo | null {
  if (isGroup(conv)) {
    const g = s.groups.find((x) => x.conv === conv);
    const gr = g && (g as { group?: GroupData }).group;
    if (!g || !gr) return null;
    return {
      conv, kind: 'group', id: gr.id, name: gr.name, members: (gr.members || []).map((m) => withMyAvatar(m, s.me)), unread: g.unread || 0, last: g.last || null,
      ownerPid: gr.ownerPid || '', owner: !!(gr.ownerPid && s.me && s.me.pid === gr.ownerPid),
    };
  }
  const pid = conv.slice(3);
  const f = findFriend(s, pid);
  const c = s.conversations.find((x) => x.pid === pid);
  const p = f || c;
  if (!p) return null;
  return {
    conv, kind: 'dm', pid, name: (f && f.nickname) || p.handle.name, tag: p.handle.tag, handle: p.handle,
    avatar: f ? f.avatar : undefined, avatarColor: p.avatarColor, status: f ? f.status : 'offline', watching: f ? f.watching : undefined,
    known: !!f,
    household: !!(f && f.household), unread: c ? c.unread : 0, last: c ? (c.last as ConvMessage | undefined) || null : null, friend: f,
  };
}

export function hasPresence(pid: string, s: Pick<ConvState, 'friends' | 'household'>): boolean {
  return !!findFriend(s, pid);
}

export function personName(pid: string, s: ConvState): string {
  const f = findFriend(s, pid);
  if (f) return f.nickname || f.handle.name;
  for (const g of s.groups || []) {
    const gr = (g as { group?: GroupData }).group;
    const m = gr && (gr.members || []).find((x) => x.pid === pid);
    if (m) return m.nickname || m.handle.name;
  }
  const c = (s.conversations || []).find((x) => x.pid === pid);
  return c ? c.handle.name : t('Quelqu’un');
}

export function authorName(pid: string, info: ConvInfo | null | undefined, s: Pick<ConvState, 'me'>): string {
  if (s.me && pid === s.me.pid) return t('Toi');
  if (info && info.kind === 'group') {
    const m = info.members.find((x) => x.pid === pid);
    return m ? m.nickname || m.handle.name : t('Un ancien membre');
  }
  return info ? info.name : '';
}

export function messageText(m: Pick<ConvMessage, 'kind' | 'title' | 'moment' | 'party' | 'poll' | 'body'>): string {
  switch (m.kind) {
    case 'title': return m.title ? m.title.title : t('un titre');
    case 'moment': return m.moment ? m.moment.title + (typeof m.moment.end === 'number' && m.moment.end > m.moment.pos ? ' ' + t('de {pos} à {end}', { pos: posLabel(m.moment.pos), end: posLabel(m.moment.end) }) : ' à ' + posLabel(m.moment.pos)) : t('un moment');
    case 'party': return m.party ? t('Watch party : {title}', { title: m.party.title }) : t('Watch party');
    case 'poll': return m.poll ? t('Sondage : {question}', { question: m.poll.question }) : t('Sondage');
    default: return m.body || '';
  }
}

export function previewOf(info: ConvInfo, s: ConvState): string {
  const m = info.last;
  if (!m) return t('Aucun message');
  const mine = !!(s.me && m.from === s.me.pid);
  let text;
  switch (m.kind) {
    case 'title': text = (mine ? t('tu as partagé :') + ' ' : t('a partagé :') + ' ') + messageText(m); break;
    case 'moment': text = (mine ? t('tu as partagé un moment :') + ' ' : t('a partagé un moment :') + ' ') + messageText(m); break;
    case 'party': text = mine ? t('tu as invité à une watch party') : t('t’invite à une watch party'); break;
    case 'poll': text = (mine ? t('tu as lancé un') + ' ' : t('a lancé un') + ' ') + messageText(m).toLowerCase(); break;
    default: text = m.body || '';
  }
  if (info.kind === 'group') return authorName(m.from, info, s) + (m.kind && m.kind !== 'text' ? ' ' : ' : ') + text;
  if (mine) return m.kind && m.kind !== 'text' ? t('Toi, {text}', { text }) : t('Toi : {text}', { text });
  return m.kind && m.kind !== 'text' ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

const WEEKDAYS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const startOfDay = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
const DAY = 86_400_000;

export function listTime(ms: number, now: number = Date.now()): string {
  if (!Number.isFinite(ms)) return '';
  const diff = startOfDay(now) - startOfDay(ms);
  if (diff <= 0) return hhmm(ms);
  if (diff < 2 * DAY) return 'hier';
  if (diff < 7 * DAY) return WEEKDAYS[new Date(ms).getDay()] as string;
  const d = new Date(ms);
  return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0');
}

export function dayLabel(ms: number, now: number = Date.now()): string {
  const diff = startOfDay(now) - startOfDay(ms);
  if (diff <= 0) return t('Aujourd’hui · {ms}', { ms: hhmm(ms) });
  if (diff < 2 * DAY) return t('Hier');
  return new Date(ms).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long' });
}

export function timeline(list: readonly ConvMessage[], now: number = Date.now()): TimelineItem[] {
  const out: TimelineItem[] = [];
  let key = '';
  for (const m of list) {
    const k = Number.isFinite(m.createdAt) ? String(startOfDay(m.createdAt)) : '';
    if (k !== key) {
      key = k;
      if (k) out.push({ day: dayLabel(m.createdAt, now) });
    }
    out.push({ msg: m });
  }
  return out;
}

export function pollShare(poll: { options: readonly { votes?: number }[] }, option: { votes?: number }): number {
  const total = poll.options.reduce((n, o) => n + (o.votes || 0), 0);
  return total > 0 ? Math.round(((option.votes || 0) / total) * 100) : 0;
}
export const pollTotal = (poll: { options: readonly { votes?: number }[] }): number => poll.options.reduce((n, o) => n + (o.votes || 0), 0);

export function watchingLine(w: { pos?: unknown; paused?: boolean; at?: number; duration?: unknown; type?: string; season?: unknown; episode?: unknown; title?: string } | null | undefined, now: number = Date.now()): string {
  if (!w) return '';
  const base = Number(w.pos) || 0;
  let pos = w.paused ? base : base + Math.max(0, now - (w.at || now)) / 1000;
  if (w.duration) pos = Math.min(pos, Number(w.duration));
  const ep = w.type === 'series' && Number.isInteger(w.season) && Number.isInteger(w.episode)
    ? ' S' + String(w.season).padStart(2, '0') + 'E' + String(w.episode).padStart(2, '0') : '';
  return t('Regarde {v}{ep} · {pos}', { v: (w.title || t('un titre')), ep, pos: posLabel(pos) }) + (w.paused ? ' ' + t('(en pause)') : '');
}

export function typingText(names: readonly string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return t('{v} écrit…', { v: names[0] });
  if (names.length === 2) return t('{v} et {v2} écrivent…', { v: names[0], v2: names[1] });
  return t('{v}, {v2} et {v3} autre{v4} écrivent…', { v: names[0], v2: names[1], v3: (names.length - 2), v4: (names.length > 3 ? 's' : '') });
}

export const STATUS_COLOR: Record<string, string> = { online: '#3ddc84', away: '#f5b700', dnd: '#ef4444', offline: '' };

const WIN_KEY = 'laststream.social.convwin.';

export function loadWinState(profileId: string | null | undefined): WinState {
  try {
    const raw = JSON.parse(localStorage.getItem(WIN_KEY + (profileId || '')) || 'null');
    if (!raw || typeof raw !== 'object') return { active: null, min: [] };
    const active = isConvId(raw.active) ? raw.active : null;
    const min = Array.isArray(raw.min) ? raw.min.filter(isConvId).filter((c: string) => c !== active).slice(0, MAX_TABS) : [];
    return { active, min };
  } catch {
    return { active: null, min: [] };
  }
}

export function saveWinState(profileId: string | null | undefined, st: WinState): void {
  try {
    localStorage.setItem(WIN_KEY + (profileId || ''), JSON.stringify({ active: st.active, min: st.min }));
  } catch {}
}

const RECENT_KEY = 'laststream.social.emoji.recent';

export function loadRecentEmojis(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || 'null');
    if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === 'string').slice(0, 14);
  } catch {}
  return [...RECENT_EMOJIS_DEFAULT];
}

export function pushRecentEmoji(emoji: string): string[] {
  const list = [emoji, ...loadRecentEmojis().filter((x) => x !== emoji)].slice(0, 14);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch {}
  return list;
}

const activeSubs = new Set<(conv: string | null) => void>();
let activeConv: string | null = null;
export const getActiveConv = () => activeConv;
export function setActiveConv(conv: string | null): void {
  if (conv === activeConv) return;
  activeConv = conv;
  activeSubs.forEach((f) => f(conv));
}
export function onActiveConv(fn: (conv: string | null) => void): () => void {
  activeSubs.add(fn);
  return () => { activeSubs.delete(fn); };
}
