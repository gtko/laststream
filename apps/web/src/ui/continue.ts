/* « Reprendre la lecture » : cartes paysage 16:9 montrant où tu en es (épisode en cours, logo, temps restant, progression). */
import { nextSeasonNumber, seasonEpisodes } from './seasons';
import { fallbackHTML } from './typo';
import { userStore } from '../data/userStore';
import { getDetail, register, toItem } from './catalog';
import { IMG } from './constants';
import { dayDiff } from './dates';
import { ICON } from './icons';
import { progressResume } from './resume';
import { isSoonPlayable, playableBadge } from './soon';
import { playDirect } from './sources-ui';
import { moreButtonHTML, removeButtonHTML } from './tileActions';
import { esc, fmtMin } from './util';
import { t as tr } from '../i18n';
import { dubName, vfFoundFor, VF_CHANGED } from './vfWatch';

/** Progression (userStore) ou vidéo YouTube commencée, telle que la carte la lit. */
interface ContinueEntry {
  key: string; id: string | number; kind?: string; type?: string; title: string; channel?: string;
  position: number; duration: number; updatedAt?: number; finished?: boolean; suggested?: boolean;
  season?: number | null; episode?: number | null; poster?: string | null; backdrop?: string | null;
}

const placeholder = (t: string | null | undefined) => !t || /^\s*(é|e)pisode\s*\d+\s*$/i.test(t);

/**
 * Empreinte de ce qui s'affiche sur une carte : une carte inchangée est gardée telle quelle lors d'un rafraîchissement.
 */
export function continueSig(p: ContinueEntry): string {
  return [p.key, p.position, p.duration, p.updatedAt, p.finished ? 1 : 0, p.suggested ? 1 : 0, p.season, p.episode, p.title, p.poster, p.backdrop].join('|');
}

/** Séries dont la carte a été retirée (plus d'épisode suivant) : tant que leur progression ne change pas, elle reste absente. */
const endedSigs = new Set<string>();
export const isSeriesEnded = (p: ContinueEntry): boolean => endedSigs.has(continueSig(p));

/**
 * Vidéo YouTube commencée (espace Streaming) : miniature, chaîne, temps restant ; s'ouvre dans le lecteur YouTube.
 */
function videoContinueHTML(p: ContinueEntry) {
  const pct = Math.max(0, Math.min(100, Math.round((p.position / p.duration) * 100)));
  const left = Math.max(1, Math.round((p.duration - p.position) / 60));
  const restTxt = 'reste ' + (left >= 60 ? fmtMin(left) : tr('{left} min', { left }));
  return '<div role="button" tabindex="0" class="card tile tile-land cont-card cont-yt" data-tile="' + esc(p.key) + '" data-resume="' + esc(p.key) + '" data-next="" data-season="" data-episode=""' +
    ' data-sig="' + esc(continueSig(p)) + '" aria-label="' + esc(tr('Reprendre {title}', { title: p.title }) + (p.channel ? ', ' + p.channel : '') + tr(', reste {left} min', { left })) + '">' +
    '<span class="card-media"><img class="cont-img" src="https://i.ytimg.com/vi/' + esc(p.id) + '/hqdefault.jpg" alt="" loading="lazy" decoding="async">' +
    '<span class="cont-shade" aria-hidden="true"></span><span class="cont-src" aria-hidden="true">YouTube</span>' +
    '<span class="cont-play" aria-hidden="true">' + ICON.play + '</span>' +
    '<span class="cont-info"><span class="cont-name cont-name-yt">' + esc(p.title) + '</span>' +
    '<span class="cont-code">' + esc(p.channel || 'YouTube') + '</span><span class="cont-left">' + esc(restTxt) + '</span></span>' +
    removeButtonHTML(p.key, p.title) +
    '<span class="progress" aria-hidden="true"><span style="width:' + pct + '%"></span></span></span></div>';
}

export function continueCardHTML(p: ContinueEntry): string {
  if (p.kind === 'yt') return videoContinueHTML(p);
  const sig = continueSig(p);
  const raw: Record<string, unknown> = { id: p.id, poster_path: p.poster, backdrop_path: p.backdrop || '' };
  raw[p.type === 'tv' ? 'name' : 'title'] = p.title;
  const it = register(toItem(raw, p.type));
  const next = p.suggested ? 'self' : p.finished ? 'after' : '';
  const pct = next || !p.duration ? 0 : Math.max(0, Math.min(100, Math.round((p.position / p.duration) * 100)));
  const left = !next && p.duration ? Math.max(1, Math.round((p.duration - p.position) / 60)) : 0;
  const rs = next ? null : progressResume(p); // timecode + pourcentage, absents hors de la plage affichée
  const restTxt = left ? 'reste ' + (left >= 60 ? fmtMin(left) : tr('{left} min', { left })) : '';
  const code = p.type === 'tv' && p.season != null ? 'S' + p.season + ' · É' + p.episode : '';
  const src = IMG('w780', p.backdrop) || IMG('w500', p.poster);
  const info = next ? tr('À suivre') + (code ? ' : ' + code : '') : (code || (left ? '' : tr('Film')));
  return '<div role="button" tabindex="0" class="card tile tile-land cont-card" data-tile="' + esc(it.key) + '" data-resume="' + esc(it.key) + '" data-next="' + next + '"' +
    ' data-season="' + (p.season != null ? p.season : '') + '" data-episode="' + (p.episode != null ? p.episode : '') + '" data-variant="logo" data-sig="' + esc(sig) + '"' +
    ' aria-label="' + esc(tr('Reprendre {title}', { title: p.title }) + (code ? ', ' + code : '') + (rs ? tr(', reprise à {label}', { label: rs.label }) : '') + (left ? tr(', reste {left} min', { left }) : '')) + '">' +
    '<span class="card-media' + (src ? '' : ' no-img') + '">' +
    (src ? '<img class="cont-img" src="' + esc(src) + '" alt="" loading="lazy" decoding="async">' : '') +
    fallbackHTML({ name: p.title, type: p.type }) +
    '<span class="cont-shade" aria-hidden="true"></span>' +
    '<span class="cont-new" aria-hidden="true" hidden>' + tr('Nouveau') + '</span>' +
    '<span class="cont-play" aria-hidden="true">' + ICON.play + '</span>' +
    '<span class="cont-info"><span class="cont-name">' + esc(p.title) + '</span>' +
    '<span class="cont-code">' + esc(info) + '</span>' +
    '<span class="cont-left">' + esc([rs ? rs.label : '', restTxt].filter(Boolean).join(' · ')) + '</span></span>' +
    moreButtonHTML(p.title) + removeButtonHTML(it.key, p.title) +
    '<span class="progress" aria-hidden="true"><span style="width:' + pct + '%"></span></span></span></div>';
}

async function episodeAfter(id: string, season: number, episode: number) {
  let s = await seasonEpisodes(id, season);
  let e = (s.episodes || []).find((x) => x.episode_number === episode + 1);
  if (e) return { season, e };
  const nxt = await nextSeasonNumber(id, season);
  if (nxt == null) return null;
  s = await seasonEpisodes(id, nxt);
  e = (s.episodes || []).sort((a, b) => a.episode_number - b.episode_number)[0];
  return e ? { season: nxt, e } : null;
}

async function hydrateCard(card: HTMLElement) {
  const key = card.dataset.resume as string;
  const [type, id] = key.split(':');
  const it = (await import('./state')).state.byKey.get(key);
  const media = card.querySelector('.card-media');
  // Logo de la série ou du film (sinon son nom reste affiché).
  if (it) {
    getDetail(it).then((d: { logo?: string } | null) => {
      if (!d || !d.logo || !card.isConnected) return;
      const name = card.querySelector('.cont-name');
      if (name) name.outerHTML = '<img class="logo-img cont-logo" src="' + esc(d.logo) + '" alt="' + esc(it.name) + '" data-logo="' + esc(it.name) + '">'; // eslint-disable-line laststream/no-html-sink -- valeurs échappées par esc()
    });
  }
  if (type !== 'tv' || card.dataset.season === '') return;
  let season = Number(card.dataset.season);
  let episode = Number(card.dataset.episode);
  try {
    let ep;
    if (card.dataset.next === 'after') {
      const nx = await episodeAfter(id, season, episode);
      if (!nx) { removeCard(card); return; } // série terminée
      season = nx.season;
      ep = nx.e;
      episode = ep.episode_number;
      card.dataset.season = String(season);
      card.dataset.episode = String(episode);
    } else {
      const s = await seasonEpisodes(id, season);
      ep = (s.episodes || []).find((x) => x.episode_number === episode);
      // Épisode suggéré par le serveur (dernier vu + 1) au-delà de la fin de saison : premier épisode de la saison suivante.
      if (!ep && card.dataset.next === 'self' && episode > 1 && (s.episodes || []).length) {
        const nx = await episodeAfter(id, season, episode - 1);
        if (!nx) { removeCard(card); return; } // série terminée
        season = nx.season;
        ep = nx.e;
        episode = ep.episode_number;
        card.dataset.season = String(season);
        card.dataset.episode = String(episode);
      }
    }
    paintVf(card);
    if (!ep || !card.isConnected) return;
    const code = 'S' + season + ' · É' + episode + (placeholder(ep.name) ? '' : ' · ' + ep.name);
    (card.querySelector('.cont-code') as HTMLElement).textContent = card.dataset.next ? tr('À suivre : {code}', { code }) : code;
    // Épisode diffusé dans les 14 prochains jours : lisible, la lecture lance la recherche de sources (data-air).
    if (card.dataset.next && isSoonPlayable(ep.air_date)) {
      card.dataset.air = ep.air_date;
      const left = card.querySelector<HTMLElement>('.cont-left');
      if (left) left.textContent = playableBadge(ep.air_date);
    }
    if (ep.still_path) {
      const img = card.querySelector<HTMLImageElement>('.cont-img');
      if (img) img.src = IMG('w780', ep.still_path);
      else if (media) { media.insertAdjacentHTML('afterbegin', '<img class="cont-img" src="' + IMG('w780', ep.still_path) + '" alt="" decoding="async">'); media.classList.remove('no-img'); } // eslint-disable-line laststream/no-html-sink -- adresse TMDB construite par IMG()
    }
    const age = ep.air_date ? -dayDiff(ep.air_date) : NaN;
    const fresh = card.querySelector<HTMLElement>('.cont-new');
    if (fresh && card.dataset.next && age >= 0 && age <= 7) fresh.hidden = false;
  } catch (_) { /* la carte reste telle quelle */ }
}

/**
 * Doublage trouvé pour l'épisode de la carte : bandeau « VF disponible » en tête du bloc de texte et liseré de la carte,
 * pour qu'il se voie dans la rangée (le message de la découverte, lui, ne dure que quelques secondes).
 */
export function paintVf(card: HTMLElement): void {
  const key = card.dataset.resume || '';
  const season = card.dataset.season === '' ? NaN : Number(card.dataset.season);
  const episode = card.dataset.episode === '' ? NaN : Number(card.dataset.episode);
  const found = key.startsWith('tv:') && Number.isInteger(season) && Number.isInteger(episode) ? vfFoundFor(key, season, episode) : null;
  let tag = card.querySelector<HTMLElement>('.cont-vf');
  card.classList.toggle('has-vf', !!found);
  if (card.dataset.aria == null) card.dataset.aria = card.getAttribute('aria-label') || '';
  if (!found) { tag?.remove(); card.setAttribute('aria-label', card.dataset.aria); return; }
  if (!tag) {
    tag = document.createElement('span');
    tag.className = 'cont-vf';
    const info = card.querySelector('.cont-info');
    if (info) info.prepend(tag); else card.appendChild(tag);
  }
  const text = tr('{v} disponible', { v: dubName(found.lang) });
  tag.textContent = text;
  tag.title = found.tag ? text + ' (' + found.tag + ')' : text;
  card.setAttribute('aria-label', card.dataset.aria + ', ' + text);
}

function removeCard(card: HTMLElement) {
  const sec = card.closest('.row-section');
  if (card.dataset.sig) endedSigs.add(card.dataset.sig);
  card.remove();
  if (sec && !sec.querySelector('.cont-card')) sec.remove();
}

/** Complète les cartes affichées : épisode en cours, visuel, logo, « Nouveau ». */
export function hydrateContinue(root: ParentNode | null): void {
  if (!root) return;
  root.querySelectorAll<HTMLElement>('.cont-card:not(.cont-yt)').forEach((c) => { paintVf(c); if (!c.dataset.hyd) { c.dataset.hyd = '1'; hydrateCard(c); } });
}

if (typeof document !== 'undefined') {
  document.addEventListener(VF_CHANGED, () => {
    document.querySelectorAll<HTMLElement>('#cont-slot .cont-card:not(.cont-yt)').forEach(paintVf);
  });
}

/** Reprend la lecture à la position enregistrée, sans passer par le tiroir de sources quand une source convient. */
export async function resumeCard(card: HTMLElement): Promise<void> {
  const key = card.dataset.resume as string;
  const [type, id] = key.split(':') as [string, string];
  const entry = userStore.continueWatching().find((p) => p.key === key);
  const it = (await import('./state')).state.byKey.get(key);
  const season = card.dataset.season !== '' ? Number(card.dataset.season) : null;
  const episode = card.dataset.episode !== '' ? Number(card.dataset.episode) : null;
  await playDirect({ type, id, name: (it && it.name) || (entry && entry.title) || '', season: type === 'tv' ? season : null, episode: type === 'tv' ? episode : null, key }, card,
    card.dataset.air ? { notYetAired: card.dataset.air } : {});
}

document.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t || t.closest('.t-more, .t-remove')) return;
  const card = t.closest<HTMLElement>('.cont-card');
  if (!card) return;
  e.preventDefault();
  e.stopPropagation();
  const key = card.dataset.resume || '';
  if (key.startsWith('yt:')) { location.hash = '#/video/yt/' + key.slice(3); return; }
  resumeCard(card);
}, true);
