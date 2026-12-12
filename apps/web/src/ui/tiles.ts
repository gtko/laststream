/* Port du prototype (voir tools/port-prototype.mjs). */
import { canonSummary } from '../data/series';
import { canonical } from './seasons';
import { fillMissingPosters } from './posters';
import { fallbackHTML } from './typo';
import { newEpisodeCount } from '../data/episodes';
import { userStore } from '../data/userStore';
import { keepVisible, onHomeChange } from '../data/homeFilters';
import { tmdb } from '../data/lt';
import { getRegion } from '../data/prefs';
import { IMAGE_LANGS } from '../data/titles';
import { certification, detailOf, pickLogo } from './catalog';
import { IMG } from './constants';
import { moreButtonHTML, removeButtonHTML } from './tileActions';
import { scoreText } from './ratings';
import { countdown, dayDiff, fmtShort, todayStr } from './dates';
import { getRemind } from './fiche.js';
import { ICON } from './icons';
import { progressResume, resumePillHTML } from './resume';
import { state } from './state.js';
import { esc, fmtDate, fmtMin, typeLabel } from './util';
import type { Json } from '../data/lt';

/** Élément de catalogue affiché en tuile (toItem, plus champs de rangée : upDate, upLabel, cinema…). */
type TileItem = Json;
/** Options d'une tuile (variante, rang, progression, sous-titre…). */
type TileOpts = Json;
/** Infos chargées paresseusement pour une tuile (fournisseur, logo, saisons, classification). */
type TileInfo = Json;

export const infoStore = new Map<string, TileInfo>(); // clé -> infos chargées paresseusement (fournisseur, logo, fraîcheur)
export const enrichCache = new Map<string, Promise<void>>();
export const enrichQueue: (() => Promise<void>)[] = [];
let enrichActive = 0;
let tileIO: IntersectionObserver | null = null;

export function freshText(it: TileItem, info?: TileInfo) {
  const age = (d: string | undefined) => (d ? -dayDiff(d) : NaN);
  const a = age(it.date);
  if (it.type === 'movie') return a >= 0 && a < 14 ? tr('Nouveau film') : '';
  if (a >= 0 && a < 14) return tr('Nouvelle série');
  if (info) {
    const s = age(info.seasonDate);
    if (info.seasonNum > 1 && s >= 0 && s < 14) return tr('Nouvelle saison');
  }
  return '';
}

export function tileCard(it: TileItem, o?: TileOpts) {
  o = o || {};
  const variant = o.variant || 'poster';
  const land = variant !== 'poster';
  const upDate = ''; // « Prochainement » a sa propre carte (upCard)
  const rank = (upDate || o.soon) ? 0 : (o.rank || state.topBadge.get(it.key) || 0);
  const fresh = o.soon ? tr('Prochainement') : (!upDate && !rank ? freshText(it, infoStore.get(it.key)) : '');
  const src = land ? it.backdrop || it.poster : it.poster || it.backdrop; // sans affiche : le fond, recadré au centre
  const score = scoreText(detailOf(it).ratings) || it.vote;
  const metaTxt = o.sub || [it.genre, it.year, score ? '★ ' + score : ''].filter(Boolean).join(' · ');

  const label = [it.name];
  if (upDate) label.push(tr('Prochainement, le {upDate}', { upDate: fmtDate(upDate) }) + (it.upLabel ? ' (' + it.upLabel + ')' : ''));
  else if (rank) label.push(tr('Top 10 cette semaine, numéro {rank}', { rank }));
  else if (fresh) label.push(fresh);
  if (o.pct != null) label.push(o.pct + ' % vu');
  // Film entamé (affiche seulement) : pastille et barre de reprise. Masquées en CSS une fois le film vu.
  const rs = !land && it.type === 'movie' && o.pct == null ? progressResume(userStore.getProgress(it.key)) : null;
  if (rs && !userStore.isWatched(it.key)) label.push(tr('reprise {label}', { label: rs.label }));
  if (o.sub) label.push(o.sub);
  else if (!upDate && score) label.push(tr('note {score}', { score }));
  if (o.why) label.push(o.why);

  const ribbon = upDate
    ? '<span class="rib-up" aria-hidden="true"><span>' + tr('Prochainement') + '</span></span>'
    : rank ? '<span class="rib-top" aria-hidden="true">' + tr('<b>TOP</b><i>{rank}</i><em>cette semaine</em>', { rank }) + '</span>' : '';
  const badge = fresh ? '<span class="t-badge" aria-hidden="true">' + esc(fresh) + '</span>' : '';
  const dateBar = upDate
    ? '<span class="t-date" aria-hidden="true"><strong>' + esc((it.upLabel ? it.upLabel + ' · ' : '') + tr('Le {upDate}', { upDate: fmtShort(upDate) })) + '</strong><span>' + esc(countdown(upDate)) + '</span></span>' : '';
  const lazy = land || it.type === 'tv' || isKidProfile();

  const cls = tr('card tile') + (land ? ' tile-land' : '') + (variant === 'logo' ? ' tile-logo' : '') + (upDate ? ' is-upcoming' : '') + (o.current ? ' is-current' : '') + (o.alwaysMeta ? ' meta-on' : '');
  const media =
    '<span class="card-media' + (src ? '' : ' no-img') + '">' +
    (src ? '<img src="' + esc(src) + '" alt="' + (land ? '' : esc(it.name)) + '" data-fb="' + esc(it.poster) + '" loading="lazy" decoding="async">' : '') +
    fallbackHTML(it) + ribbon + badge + dateBar +
    (land ? '<span class="t-shade" aria-hidden="true"></span><span class="t-titlewrap"><span class="t-title">' + esc(it.name) + '</span></span><span class="t-prov"></span>' : '') +
    '<span class="t-meta" aria-hidden="true">' + esc(metaTxt) + '</span>' +
    (it.cinema ? '<span class="t-cinema" aria-hidden="true">' + tr('Au cinéma') + '</span>' : '') +
    moreButtonHTML(it.name) +
    (o.removable ? removeButtonHTML(it.key, it.name) : '') +
    ((o.watched || (it.type === 'movie' && userStore.isWatched(it.key))) ? '<span class="t-watched" aria-hidden="true" title="' + tr('Vu') + '">' + ICON.check + '</span>' : '') +
    (rs ? resumePillHTML(rs.label) : '') +
    (o.pct != null ? '<span class="progress" aria-hidden="true"><span style="width:' + o.pct + '%"></span></span>'
      : rs ? '<span class="progress resume-progress" aria-hidden="true"><span style="width:' + Math.round(rs.ratio * 100) + '%"></span></span>' : '') +
    '</span>';
  return '<div role="button" tabindex="0" class="' + cls + '" data-open="' + esc(it.key) + '" data-tile="' + esc(it.key) + '" data-variant="' + variant + '"' +
    (lazy ? ' data-lazy' : '') + (!upDate && !rank ? ' data-plain="1"' : '') + (fresh ? ' data-badge="1"' : '') +
    (o.current ? ' aria-current="true"' : '') + ' aria-label="' + esc(label.join(', ')) + '">' + media +
    (land ? '' : '<span class="card-title" aria-hidden="true">' + esc(it.name) + '</span>' +
      '<span class="card-meta" aria-hidden="true">' + esc(o.caption || (typeLabel(it) + (it.year ? ' · ' + it.year : ''))) + '</span>' +
      (o.why ? '<span class="card-why" aria-hidden="true">' + esc(o.why) + '</span>' : '')) +
    '</div>';
}

export const posterCard = (it: TileItem, o?: TileOpts) => tileCard(it, o);

export function topCard(it: TileItem, n: number) {
  return '<button type="button" class="top-item" data-open="' + esc(it.key) + '" data-tile="' + esc(it.key) + '"' + (isKidProfile() ? ' data-lazy' : '') + ' aria-label="' + n + tr('. {name}, Top 10 cette semaine', { name: esc(it.name) }) + '">' +
    '<span class="rank" aria-hidden="true">' + n + '</span>' +
    '<span class="card-media' + (it.poster ? '' : ' no-img') + '">' +
    (it.poster ? '<img src="' + esc(it.poster) + '" alt="" decoding="async">' : '') +
    fallbackHTML(it) +
    '<span class="rib-top" aria-hidden="true">' + tr('<b>TOP</b><i>{n}</i><em>cette semaine</em>', { n }) + '</span></span></button>';
}

// « Reprendre la lecture » : carte à logo avec la progression réelle.
export function continueCard(it: TileItem, pct: number) {
  const d = detailOf(it);
  const rem = d.minutes ? Math.round(d.minutes * (1 - pct / 100)) : 0;
  return tileCard(it, { variant: 'logo', pct, alwaysMeta: true, removable: true, sub: typeLabel(it) + (rem ? ' ' + tr('· reste {rem}', { rem: fmtMin(rem) }) : '') });
}

// Chargement paresseux (tuiles visibles seulement) : fournisseur FR ou chaîne, logo du titre, fraîcheur.
import { isKidProfile, kidMaxAge } from '../data/auth';
import { kidAllows, kidGenreOk } from '../data/kid';
import { t as tr, intlLocale } from '../i18n';

export function enrich(it: TileItem, needLogo?: boolean) {
  const ck = it.key + (needLogo ? '#l' : '');
  if (!enrichCache.has(ck)) {
    const job = new Promise<void>((resolve) => {
      enrichQueue.push(async () => {
        try {
          const raw = await tmdb(it.type + '/' + it.id, {
            append_to_response: 'watch/providers' + (needLogo ? ',images' : '') + (isKidProfile() ? (it.type === 'tv' ? ',content_ratings' : ',release_dates') : ''),
            include_image_language: IMAGE_LANGS,
          });
          const fr = (raw['watch/providers'] && raw['watch/providers'].results && raw['watch/providers'].results[getRegion().code]) || {};
          const fl = (fr.flatrate || []).filter((x: Json) => x.logo_path).sort((a: Json, b: Json) => (a.display_priority || 99) - (b.display_priority || 99))[0];
          const net = (raw.networks || []).find((n: Json) => n.logo_path);
          const t = todayStr();
          const ss = (raw.seasons || []).filter((s: Json) => s.season_number > 0 && s.air_date && s.air_date <= t);
          const last = ss[ss.length - 1];
          const info = Object.assign({}, infoStore.get(it.key), {
            provider: fl ? { name: fl.provider_name, logo: IMG('w92', fl.logo_path) } : net ? { name: net.name, logo: IMG('w92', net.logo_path) } : null,
            seasonNum: last ? last.season_number : 0,
            seasonDate: last ? last.air_date : '',
            epDate: (raw.last_episode_to_air && raw.last_episode_to_air.air_date) || '',
            cert: certification(raw, it.type),
            seasons: (raw.seasons || []).map((s: Json) => ({ season_number: s.season_number, episode_count: s.episode_count })),
            lastAired: raw.last_episode_to_air ? { season_number: raw.last_episode_to_air.season_number, episode_number: raw.last_episode_to_air.episode_number } : null,
            genreIds: (raw.genres || []).map((g: Json) => g.id),
          });
          if (needLogo) info.logo = pickLogo(raw.images && raw.images.logos, 'w300', raw.original_language);
          infoStore.set(it.key, info);
          applyEnrich(it.key);
        } catch (_) {
          // Profil enfant : sans classification vérifiée, la tuile est retirée.
          if (isKidProfile()) removeTiles(it.key);
        }
        resolve();
      });
      pumpEnrich();
    });
    enrichCache.set(ck, job);
  }
  return enrichCache.get(ck)!.then(() => applyEnrich(it.key));
}

export function pumpEnrich() {
  while (enrichActive < 4 && enrichQueue.length) {
    const job = enrichQueue.shift()!;
    enrichActive++;
    job().then(() => { enrichActive--; pumpEnrich(); });
  }
}

/** Retire du DOM toutes les tuiles d'un titre (profil enfant). */
export function removeTiles(key: string) {
  document.querySelectorAll('[data-tile="' + key + '"]').forEach((el) => (el.closest('.up-item') || el).remove());
}

/** Badge « +N » (épisodes diffusés depuis le dernier vu) pour les séries suivies ou entamées, « Sorti » pour un film suivi. */
// Zones gérées à part, hors de ce balayage : reprendre (renderContinue, même filtre), suivis, bibliothèque, calendrier, TV en direct.
const OUT_OF_HOME = '#cont-slot,#follow-slot,#lib-slot,#later-slot,#tonight-slot,#live-slot,#shows-slot';

/** Retire de l'accueil les tuiles devenues vues, masquées ou aux genres bannis, sans rechargement. */
export function pruneHomeTiles() {
  document.querySelectorAll<HTMLElement>('#app [data-tile]').forEach((el) => {
    const key = el.dataset.tile || '';
    if (!/^(movie|tv):\d+$/.test(key) || el.closest(OUT_OF_HOME)) return;
    const [type, id] = key.split(':');
    const it = state.byKey.get(key) || { key, type, id: Number(id) };
    if (!keepVisible([it]).length) (el.closest('.up-item') || el).remove();
  });
  renumberTop();
}
onHomeChange(pruneHomeTiles);

/** Après le retrait d'une tuile du Top 10, les rangs repartent de 1 jusqu'à n, sans trou. */
function renumberTop() {
  document.querySelectorAll('#app .row').forEach((row) => {
    (Array.from(row.children) as HTMLElement[]).filter((el) => el.classList.contains('top-item')).forEach((el, i) => {
      const n = i + 1;
      const title = (state.byKey.get(el.dataset.tile || '') || {}).name || '';
      el.querySelectorAll('.rank, .rib-top i').forEach((x) => { x.textContent = String(n); });
      el.setAttribute('aria-label', n + tr('. {title}, Top 10 cette semaine', { title }));
    });
  });
}

export function paintNewBadge(el: Element, it: TileItem, info: TileInfo) {
  const media = el.querySelector('.card-media');
  if (!media || !it) return;
  let text = '';
  let label = '';
  if (it.type === 'tv' && info && info.seasons) {
    const watched = userStore.watchedEpisodes(it.key);
    if (userStore.isFollowing(it.key) || watched.length) {
      let seasons = info.seasons;
      let lastAired = info.lastAired;
      if (info.canon) ({ seasons, lastAired } = info.canon);
      else if (info.canon === undefined) {
        // Une seule fois par série : la numérotation canonique remplace celle de TMDB, puis le badge est recalculé.
        info.canon = null;
        canonical(it.id).then((c: Json) => {
          if (!c) return;
          const s = canonSummary(c, new Date().toISOString().slice(0, 10));
          info.canon = { seasons: s.seasons, lastAired: s.lastAired };
          document.querySelectorAll('[data-tile="' + it.key + '"]').forEach((t) => paintNewBadge(t, it, info));
        });
      }
      const n = newEpisodeCount(seasons, lastAired, watched);
      if (n > 0) { text = '+' + n; label = n === 1 ? tr('1 nouvel épisode') : tr('{n} nouveaux épisodes', { n }); }
    }
  } else if (it.type === 'movie' && userStore.isFollowing(it.key) && !userStore.isWatched(it.key)) {
    const age = it.date ? -dayDiff(it.date) : NaN;
    if (age >= 0 && age <= 45) { text = tr('Sorti'); label = tr('Nouveau film sorti'); }
  }
  let badge = media.querySelector('.t-new');
  if (!text) { if (badge) badge.remove(); return; }
  if (!badge) { media.insertAdjacentHTML('beforeend', '<span class="t-new" role="img"></span>'); badge = media.querySelector('.t-new')!; } // eslint-disable-line laststream/no-html-sink -- textes échappés par esc()
  badge.textContent = text;
  badge.setAttribute('aria-label', label);
}

export function refreshNewBadges() {
  document.querySelectorAll<HTMLElement>('[data-tile]').forEach((el) => {
    const it = state.byKey.get(el.dataset.tile);
    if (it) paintNewBadge(el, it, infoStore.get(el.dataset.tile || ''));
  });
}

export function applyEnrich(key: string) {
  const info = infoStore.get(key);
  const it = state.byKey.get(key);
  if (!info || !it) return;
  if (isKidProfile()) {
    if (!kidAllows(info.cert, kidMaxAge() as number) || !kidGenreOk(info.genreIds)) { removeTiles(key); return; }
    document.querySelectorAll<HTMLElement>('[data-tile="' + key + '"]').forEach((el) => { el.dataset.kid = 'ok'; });
  }
  document.querySelectorAll<HTMLElement>('[data-tile="' + key + '"]').forEach((el) => {
    paintNewBadge(el, it, info);
    const prov = el.querySelector('.t-prov');
    if (prov && info.provider && !prov.firstChild) {
      prov.innerHTML = '<img src="' + esc(info.provider.logo) + '" alt="" title="' + esc(info.provider.name) + '" width="26" height="26">'; // eslint-disable-line laststream/no-html-sink -- textes échappés par esc()
      el.setAttribute('aria-label', tr('{v}, disponible sur {name}', { v: el.getAttribute('aria-label'), name: info.provider.name }));
    }
    if (el.dataset.plain === '1' && !el.dataset.badge) {
      const ft = freshText(it, info);
      const media = el.querySelector('.card-media');
      if (ft && media) {
        el.dataset.badge = '1';
        media.insertAdjacentHTML('beforeend', '<span class="t-badge" aria-hidden="true">' + esc(ft) + '</span>'); // eslint-disable-line laststream/no-html-sink -- textes échappés par esc()
        el.setAttribute('aria-label', el.getAttribute('aria-label') + ', ' + ft);
      }
    }
    if (el.dataset.variant === 'logo' && info.logo) {
      const t = el.querySelector('.t-title');
      if (t) t.outerHTML = '<img class="logo-img t-logo" src="' + esc(info.logo) + '" alt="' + esc(it.name) + '" data-logo="' + esc(it.name) + '">'; // eslint-disable-line laststream/no-html-sink -- textes échappés par esc()
    }
  });
}

export function observeTiles(root: ParentNode | null | undefined) {
  if (!root || !root.querySelectorAll) return;
  // Tuiles sans image : on cherche une image dans TMDB avant de laisser l'affiche typographique.
  const missing: TileItem[] = [];
  root.querySelectorAll('[data-tile] .card-media.no-img').forEach((m) => {
    const it = state.byKey.get(m.closest<HTMLElement>('[data-tile]')!.dataset.tile);
    if (it && it.type && !it.noImage) missing.push(it);
  });
  if (missing.length) fillMissingPosters(missing);
  root.querySelectorAll<HTMLElement>('[data-lazy]:not([data-obs])').forEach((el) => {
    el.dataset.obs = '1';
    const go1 = () => {
      const it = state.byKey.get(el.dataset.tile);
      if (it) enrich(it, el.dataset.variant === 'logo');
    };
    if (!('IntersectionObserver' in window)) { go1(); return; }
    if (!tileIO) {
      tileIO = new IntersectionObserver((entries) => {
        entries.forEach((e) => {
          if (!e.isIntersecting) return;
          const target = e.target as HTMLElement;
          tileIO!.unobserve(target);
          const it = state.byKey.get(target.dataset.tile);
          if (it) enrich(it, target.dataset.variant === 'logo');
        });
      }, { rootMargin: '200px 100px' });
    }
    tileIO.observe(el);
  });
}

// Carte « Prochainement » : paysage net, logo du titre, bloc date calendrier, compte à rebours.
export function upCard(it: TileItem) {
  const d = new Date(String(it.upDate) + 'T00:00:00');
  const day = d.getDate();
  const mon = d.toLocaleDateString(intlLocale(), { month: 'short' }).replace('.', '').toUpperCase();
  const cd = countdown(it.upDate);
  const cdTxt = cd ? cd.charAt(0).toUpperCase() + cd.slice(1).replace(/^Dans/, 'Dans') : '';
  const type = it.type === 'tv' ? it.upLabel || tr('Série') : tr('Film');
  const on = getRemind().includes(it.key);
  const src = it.backdrop || it.poster;
  const label = tr('{name}, Prochainement, le {upDate}{v}, {cd}', { name: it.name, upDate: fmtDate(it.upDate), v: (it.upLabel ? ' (' + it.upLabel + ')' : ''), cd });
  return '<div class="up-item"><button type="button" class="up-card" data-open="' + esc(it.key) + '" data-tile="' + esc(it.key) + '" data-variant="logo" data-lazy aria-label="' + esc(label) + '">' +
    '<span class="up-media' + (src ? '' : ' no-img') + '">' + (src ? '<img src="' + esc(src) + '" alt="" loading="lazy" decoding="async">' : '') +
    '<span class="up-shade" aria-hidden="true"></span>' +
    '<span class="up-date" aria-hidden="true"><b>' + day + '</b><i>' + esc(mon) + '</i></span>' +
    (cdTxt ? '<span class="up-count" aria-hidden="true">' + esc(cdTxt) + '</span>' : '') +
    '<span class="t-titlewrap"><span class="t-title">' + esc(it.name) + '</span></span></span>' +
    '<span class="up-title" aria-hidden="true">' + esc(it.name) + '</span><span class="up-type" aria-hidden="true">' + esc(type) + '</span></button>' +
    '<button type="button" class="up-bell" data-remindkey="' + esc(it.key) + '" aria-pressed="' + on + '" aria-label="' + (on ? tr('Rappel activé :') + ' ' : tr('Me rappeler :') + ' ') + esc(it.name) + '" data-tip="' + (on ? tr('Rappel activé') : tr('Me rappeler')) + '">' + (on ? ICON.check : ICON.bell) + '</button></div>';
}
