import type { UpcomingItem } from '../../data/channels';
import { intlLocale, t as tr } from '../../i18n';
import { ICON } from '../icons';
import { esc } from '../util';
import { avatarHTML } from './cards';

const DAY_MS = 24 * 3600e3;

const dayStart = (ms: number): number => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

export function whenLabel(iso: string, now = Date.now()): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const min = Math.round((at - now) / 60e3);
  if (min <= 0) return tr('D’un instant à l’autre');
  if (min < 60) return tr('Dans {m} min', { m: min });
  const hour = new Intl.DateTimeFormat(intlLocale(), { hour: '2-digit', minute: '2-digit' }).format(at);
  const days = Math.round((dayStart(at) - dayStart(now)) / DAY_MS);
  if (days === 0) return tr('Aujourd’hui · {h}', { h: hour });
  if (days === 1) return tr('Demain · {h}', { h: hour });
  const day = new Intl.DateTimeFormat(intlLocale(), { weekday: 'short', day: 'numeric', month: 'short' }).format(at);
  return day + ' · ' + hour;
}

const hrefOf = (u: UpcomingItem): string => (u.platform === 'yt' ? '#/video/yt/' + u.id : '#/live/tw/' + u.channelId);

export function upcomingCardHTML(u: UpcomingItem, now = Date.now()): string {
  const when = whenLabel(u.start, now);
  const kind = u.platform === 'yt' && u.premiere ? tr('Première') : tr('Live');
  const sub = [u.channel, u.category].filter(Boolean).join(' · ');
  const media = u.thumb
    ? '<img src="' + esc(u.thumb) + '" alt="" loading="lazy" decoding="async">'
    : '<span class="ch-up-bg" aria-hidden="true">' + avatarHTML(u.channelId, u.channel, 'ch-ava ch-up-ava') + '</span>';
  return '<a class="ch-card is-upcoming" href="' + esc(hrefOf(u)) + '" data-go aria-label="' + esc(when + ' · ' + kind + ' · ' + (u.title || u.channel) + ' · ' + u.channel) + '">' +
    '<span class="ch-thumb">' + media +
    '<span class="ch-badge is-when">' + ICON.calendar + esc(when) + '</span>' +
    '<span class="ch-badge is-views">' + esc(kind) + '</span>' +
    '<span class="ch-badge is-src">' + (u.platform === 'yt' ? 'YouTube' : 'Twitch') + '</span></span>' +
    '<span class="ch-meta">' + avatarHTML(u.channelId, u.channel) + '<span class="ch-meta-t"><span class="ch-title">' + esc(u.title || u.channel) + '</span>' +
    '<span class="ch-sub">' + esc(sub) + '</span></span></span></a>';
}

export function upcomingRowHTML(items: UpcomingItem[] | null, now = Date.now()): string {
  if (!items?.length) return '';
  return '<section class="row-section st-row" aria-labelledby="st-up-h"><div class="ch-head"><h2 class="row-title" id="st-up-h">' + esc(tr('Prochaines diffusions')) + '</h2>' +
    '<a class="row-link" href="#/streaming/live" data-hubtab>' + esc(tr('Tout voir')) + '</a></div>' +
    '<div class="ch-row" data-nav>' + items.map((u) => upcomingCardHTML(u, now)).join('') + '</div></section>';
}

export function upcomingGridHTML(items: UpcomingItem[] | null, now = Date.now()): string {
  if (!items?.length) return '';
  return '<section class="st-sec st-pad" aria-labelledby="st-up-h"><h2 class="row-title" id="st-up-h">' + esc(tr('Prochaines diffusions')) + '</h2>' +
    '<div class="st-grid st-grid-live" data-nav>' + items.map((u) => upcomingCardHTML(u, now)).join('') + '</div></section>';
}

export function withoutUpcoming<T extends { id: string }>(videos: T[], items: UpcomingItem[] | null): T[] {
  if (!items?.length) return videos;
  const ids = new Set(items.filter((u) => u.platform === 'yt').map((u) => u.id));
  return videos.filter((v) => !ids.has(v.id));
}
