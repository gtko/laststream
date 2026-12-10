/* Chaînes YouTube et Twitch (LAST-1738) : cartes 16:9 partagées par l'accueil, Ma liste et le mode TV. */
import './channels.css';
import { avatarOf, isLaterVideo, toggleLaterVideo, type Feed, type LaterVideo } from '../../data/channels';
import { toast, toastError } from '../dom.js';
import { isVideoSeen } from '../../data/videoSeen';
import { seenButtonHTML, seenThumbHTML } from './seenMarks';
import { intlLocale, t as tr } from '../../i18n';
import { ICON } from '../icons';
import { esc } from '../util';

type Live = Feed['lives'][number];
/** Champs d'une vidéo lus par la carte. */
interface CardVideo { id: string; title: string; channel: string; published: string; thumb: string }

const PALETTE = ['#7dd3fc', '#fcd34d', '#c4b5fd', '#fca5a5', '#86efac', '#fdba74', '#f9a8d4', '#a5b4fc'];

/**
 * Pastille d'une chaîne : son image si on la connaît, posée sur ses initiales (couleur stable tirée de l'identifiant).
 * `id` : identifiant UC… ou login Twitch.
 */
export function avatarHTML(id: string, name: string, cls = 'ch-ava'): string {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const words = String(name || id).replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/);
  const ini = ((words[0] || '?')[0] + (words[1] ? words[1][0] : (words[0] || '')[1] || '')).toUpperCase();
  const url = avatarOf(String(id));
  return '<span class="' + cls + '" aria-hidden="true" data-ava="' + esc(String(id)) + '" style="background:' + PALETTE[h % PALETTE.length] + '">' + esc(ini) +
    (url ? '<img class="ch-ava-img" src="' + esc(url) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">' : '') + '</span>';
}

/**
 * Ajoute les images arrivées après l'affichage (loadAvatars) aux pastilles de `root`.
 */
export function paintAvatars(root: ParentNode): void {
  root.querySelectorAll('[data-ava]').forEach((el) => {
    if (el.querySelector('.ch-ava-img')) return;
    const url = avatarOf(el.getAttribute('data-ava') || '');
    if (!url) return;
    const img = document.createElement('img');
    img.className = 'ch-ava-img';
    img.alt = '';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.src = url;
    el.appendChild(img);
  });
}

// Image qui ne charge pas (chaîne renommée, lien expiré) : les initiales restent.
document.addEventListener('error', (e) => {
  if (e.target instanceof HTMLImageElement && e.target.classList.contains('ch-ava-img')) e.target.remove();
}, true);

/** « il y a 3 heures », « hier »… dans la langue de l'interface. */
function ago(iso: string, now = Date.now()) {
  const diff = (Date.parse(iso) - now) / 1000;
  if (!Number.isFinite(diff)) return '';
  const rtf = new Intl.RelativeTimeFormat(intlLocale(), { numeric: 'auto' });
  const abs = Math.abs(diff);
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 7 * 86400) return rtf.format(Math.round(diff / 86400), 'day');
  return rtf.format(Math.round(diff / (7 * 86400)), 'week');
}

const fmtCount = (n: number): string => new Intl.NumberFormat(intlLocale(), { notation: n >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(n);

/** Vidéo YouTube : moins de 24 h = « Nouveau » (sauf déjà vue). Bouton horloge pour la mettre de côté, coche pour vu / pas vu. */
export function videoCardHTML(v: CardVideo, opts: { noNew?: boolean; noLater?: boolean } = {}): string {
  const seen = isVideoSeen(v.id);
  const fresh = !seen && Date.now() - Date.parse(v.published) < 24 * 3600e3;
  const on = isLaterVideo(v.id);
  const label = on ? tr('Retirer de « À regarder plus tard »') : tr('À regarder plus tard');
  return '<div class="ch-card' + (seen ? ' is-seen' : '') + '" data-ch-video="' + esc(v.id) + '">' +
    '<a class="ch-thumb" href="#/video/yt/' + esc(v.id) + '" data-go aria-label="' + esc(v.title + ' · ' + v.channel) + '">' +
    '<img src="' + esc(v.thumb) + '" alt="" loading="lazy" decoding="async">' +
    (fresh && !opts.noNew ? '<span class="ch-badge is-new">' + tr('NOUVEAU') + '</span>' : '') +
    '<span class="ch-badge is-src">YouTube</span>' + seenThumbHTML(v.id) + '</a>' + seenButtonHTML(v.id) +
    (opts.noLater ? '' : '<button type="button" class="ch-later" data-ch-later="' + esc(v.id) + '" data-ch-t="' + esc(v.title) + '" data-ch-c="' + esc(v.channel) + '" aria-pressed="' + on + '" aria-label="' + esc(label) + '" data-tip="' + esc(label) + '">' + ICON.clock + '</button>') +
    '<div class="ch-meta"><div class="ch-meta-t"><span class="ch-title">' + esc(v.title) + '</span>' +
    '<span class="ch-sub">' + esc(v.channel) + (v.published ? ' · ' + esc(ago(v.published)) : '') + '</span></div></div></div>';
}

/** Live Twitch : badge EN DIRECT, spectateurs, catégorie. */
export function liveCardHTML(l: Live): string {
  return '<a class="ch-card is-live" href="#/live/tw/' + esc(l.login) + '" data-go aria-label="' + esc(tr('{name} est en direct', { name: l.channel }) + ' · ' + l.title) + '">' +
    '<span class="ch-thumb">' + (l.thumb ? '<img src="' + esc(l.thumb) + '" alt="" loading="lazy" decoding="async">' : '') +
    '<span class="ch-badge is-live">' + tr('EN DIRECT') + '</span>' +
    '<span class="ch-badge is-views">' + esc(tr('{n} spectateurs', { n: fmtCount(l.viewers) })) + '</span>' +
    '<span class="ch-badge is-src">Twitch</span></span>' +
    '<span class="ch-meta">' + avatarHTML(l.login, l.channel) + '<span class="ch-meta-t"><span class="ch-title">' + esc(l.title || l.channel) + '</span>' +
    '<span class="ch-sub">' + esc(l.channel + (l.game ? ' · ' + l.game : '')) + '</span></span></span></a>';
}

/** Vidéo mise de côté (sans image connue du serveur : celle de YouTube, par son identifiant). */
export function laterCardHTML(v: LaterVideo): string {
  return videoCardHTML({ id: v.id, title: v.t || v.id, channel: v.c, published: '', thumb: 'https://i.ytimg.com/vi/' + v.id + '/mqdefault.jpg' }, { noNew: true });
}

/** Bouton horloge des cartes (où qu'elles soient) : met la vidéo de côté ou l'en retire, sur le compte. */
document.addEventListener('click', (e) => {
  const b = e.target instanceof Element ? e.target.closest('[data-ch-later]') : null;
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  const id = b.getAttribute('data-ch-later') || '';
  toggleLaterVideo({ id, t: b.getAttribute('data-ch-t') || '', c: b.getAttribute('data-ch-c') || '' }).then((on) => {
    document.querySelectorAll('[data-ch-later="' + CSS.escape(id) + '"]').forEach((x) => {
      const label = on ? tr('Retirer de « À regarder plus tard »') : tr('À regarder plus tard');
      x.setAttribute('aria-pressed', String(on));
      x.setAttribute('aria-label', label);
      x.setAttribute('data-tip', label);
    });
    toast(on ? tr('Ajoutée à « À regarder plus tard »') : tr('Retirée de « À regarder plus tard »'));
  }, (err) => toastError(tr('Impossible de mettre cette vidéo de côté.'), err, 'chaines'));
}, true);
