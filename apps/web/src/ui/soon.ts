/* Carte « Bientôt » d'un épisode à venir : fond flouté du fond de série, bloc date, compte à rebours, logo, S1 · É4.
 * Utilisée dans l'onglet Épisodes de la fiche, l'agenda du calendrier et « Cette semaine dans tes suivis ». */
import { userStore } from '../data/userStore';
import { playableSoon } from '../player/episodes';
import { dayDiff, fmtShort, todayStr } from './dates';
import { ICON } from './icons';
import { esc } from './util.js';
import './epStill'; // repli des vignettes cassées (voir epStill.js)
import { t as tr, intlLocale } from '../i18n';

/** Épisode à venir affiché par la carte. */
interface SoonCard { airDate?: string; time?: string; season: number | string; episode: number | string; epTitle?: string; still?: string; backdrop?: string; poster?: string; logo?: string; name?: string }

const IMG = (size: string, p?: string) => (p ? 'https://image.tmdb.org/t/p/' + size + p : '');

/** Titre générique de TMDB (« Épisode 4 ») : à ne pas répéter. */
export const isPlaceholderTitle = (t?: string) => !t || /^\s*(é|e)pisode\s*\d+\s*$/i.test(t);

export function countdownText(iso?: string, time?: string) {
  const n = dayDiff(iso);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n === 0) return time || tr('Ce soir');
  if (n === 1) return tr('Demain');
  if (n < 61) return tr('Dans {n} jours', { n });
  return tr('Dans {v} mois', { v: Math.round(n / 30) });
}

/** Pastille de la carte : compte à rebours, ou « Sorti » une fois la date passée (vide sans date valide). */
export function soonBadgeText(iso?: string, time?: string) {
  const t = countdownText(iso, time);
  if (t) return t;
  return dayDiff(iso) < 0 ? tr('Sorti') : '';
}

/** Diffusion dans les 14 prochains jours : l'épisode peut déjà être en ligne (lisible). Sans date ou plus loin : false. */
export const isSoonPlayable = (iso?: string) => playableSoon(iso as string, todayStr());

/** Badge d'un épisode lisible avant sa diffusion TV. */
export const playableBadge = (iso?: string) => tr('Diffusion TV le {iso} · déjà en ligne ?', { iso: fmtShort(iso) });

/**
 * Contenu de la carte. `o` : airDate, season, episode, epTitle, still (chemin), backdrop (chemin), poster (chemin),
 * logo (URL), name (série).
 */
export function soonInnerHTML(o: SoonCard) {
  const d = new Date(o.airDate + 'T00:00:00');
  const day = isNaN(d.getTime()) ? '' : d.getDate();
  const mon = isNaN(d.getTime()) ? '' : d.toLocaleDateString(intlLocale(), { month: 'short' }).replace('.', '').toUpperCase();
  // Fond net : image de l'épisode, sinon fond de la série. Le flou n'est que le tout dernier repli (affiche seule).
  const sharp = o.still ? IMG('w500', o.still) : IMG('w780', o.backdrop);
  const blurred = !sharp && !!o.poster;
  const bg = sharp || (blurred ? IMG('w500', o.poster) : '');
  const inset = !blurred && o.poster ? IMG('w342', o.poster) : '';
  // Repli d'une vignette d'épisode qui ne charge pas : le fond de la série (voir epStill.js), sinon le dégradé seul.
  const fb = o.still && o.backdrop ? IMG('w780', o.backdrop) : '';
  const real = !isPlaceholderTitle(o.epTitle);
  const avail = isSoonPlayable(o.airDate);
  const mark = o.logo && !inset
    ? '<img class="logo-img soon-logo is-big" src="' + esc(o.logo) + '" alt="' + esc(o.name || '') + '" data-logo="' + esc(o.name || '') + '" loading="lazy">'
    : '<span class="soon-series">' + esc(o.name || '') + '</span>';
  return '<span class="soon' + (o.still ? ' has-still' : '') + (blurred ? ' is-blur' : '') + (inset ? ' has-poster' : '') + '">' +
    '<span class="soon-bg">' + (bg ? '<img src="' + esc(bg) + '" alt="" loading="lazy" decoding="async" data-still' + (fb ? ' data-fb="' + esc(fb) + '"' : '') + '>' : '') + '</span>' +
    '<span class="soon-grad" aria-hidden="true"></span>' +
    (inset ? '<img class="soon-poster" src="' + esc(inset) + '" alt="" loading="lazy" decoding="async" data-still>' : '') +
    '<span class="soon-date" aria-hidden="true"><b>' + day + '</b><i>' + esc(mon) + '</i></span>' +
    '<span class="soon-count' + (avail ? ' is-avail' : '') + '">' + esc(avail ? playableBadge(o.airDate) : soonBadgeText(o.airDate, o.time)) + '</span>' +
    '<span class="soon-body">' + mark +
    '<span class="soon-code">S' + esc(o.season) + ' · É' + esc(o.episode) + '</span>' +
    (real ? '<span class="soon-title">' + esc(o.epTitle) + '</span>' : '') + '</span>' +
    '<span class="soon-dash" aria-hidden="true"></span></span>';
}

/** Bouton « Me prévenir » : suit la série (si elle ne l'est pas déjà). */
export function soonBell(tvKey: string) {
  const on = userStore.isFollowing(tvKey);
  return '<button type="button" class="soon-bell' + (on ? ' is-on' : '') + '" data-follow="' + esc(tvKey) + '" data-off-label="Me prévenir" aria-pressed="' + on + '" aria-label="' + (on ? tr('Suivi (ne plus suivre)') : tr('Me prévenir de la sortie')) + '">' +
    (on ? ICON.bellOn : ICON.bell) + '<span>' + (on ? tr('Suivi') : tr('Me prévenir')) + '</span></button>';
}

/**
 * Carte autonome (calendrier, rangée des suivis). Diffusion dans les 14 prochains jours : un clic lance la recherche de
 * sources de cet épisode ; sinon (au-delà, ce soir, sans date) un clic ouvre la fiche de la série sur cet épisode.
 */
export function soonItemHTML(o: SoonCard, tvKey: string) {
  const base = (o.name || '') + tr(', S{season} épisode {episode},', { season: o.season, episode: o.episode }) + ' ';
  if (!isSoonPlayable(o.airDate)) {
    return '<div class="soon-item"><button type="button" class="soon-card" data-open="' + esc(tvKey) + '" data-open-season="' + esc(o.season) + '" data-open-episode="' + esc(o.episode) + '" aria-label="' + esc(base + soonBadgeText(o.airDate)) + '">' + soonInnerHTML(o) + '</button>' + soonBell(tvKey) + '</div>';
  }
  return '<div class="soon-item"><button type="button" class="soon-card" data-play data-play-key="' + esc(tvKey) + '" data-name="' + esc(o.name || '') +
    '" data-play-season="' + esc(o.season) + '" data-play-episode="' + esc(o.episode) + '" data-air="' + esc(o.airDate) + '" aria-label="' + esc(base + playableBadge(o.airDate)) + '">' +
    soonInnerHTML(o) + '</button>' + soonBell(tvKey) + '</div>';
}
