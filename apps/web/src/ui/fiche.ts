/* Port du prototype (voir tools/port-prototype.mjs). */
import { stopInfinite } from './infinite';
import { followBtn } from './follows';
import { ficheRateHTML } from './rate';
import { userStore } from '../data/userStore';
import { isKidProfile, isServerMode, kidMaxAge } from '../data/auth';
import { eveningsAvailable } from '../data/eveningsStore';
import { kidAllows } from '../data/kid';
import { watchedBefore } from '../data/prevDue';
import { getRegion } from '../data/prefs';
import { IMG, isTvLite, REDUCE } from './constants';
import { countdown, isFuture } from './dates';
import { detailEl } from './dom';
import { fetchFull } from './ficheModel';
import { inProgressRef } from './epFocus';
import { fillCollection, fillNext, fillRatings, loadSeason } from './ficheSections';
import { topBar } from './fragments';
import { ficheQuietSetup, ficheQuietStop } from './ficheQuiet';
import { heroVideoSetup, heroVideoStop } from './heroVideo';
import { startFichePoolPreview, stopFichePoolPreview } from './preview';
import { ICON } from './icons';
import { syncReadyBadges } from './prelaunchBadge';
import { armFichePrelaunch, stopFichePrelaunch } from './fichePrelaunch';
import { laterButtonHTML } from './library';
import { ficheDownloadHTML, hydrateDownloads, seasonDownloadHTML } from './downloadBtn';
import { autoPlayOn, createTrailerPlay } from './trailerPlay';
import { fillProviders } from './providers';
import { movieEndsText, refreshFicheEnds } from './ficheEnds';
import { applyRestore } from './router';
import { state } from './state';
import { observeTiles, posterCard } from './tiles';
import { tv } from './tv';
import { esc, fmtDate, fmtMin, store } from './util';
import { t as tr, tn, intlLocale } from '../i18n';
import { SOURCE_PRESENCE_CHANGED } from '../mediaServers/presence';
import { canPlayTitle, OWNED_CHANGED } from '../mediaServers/owned';
import { checkCinemaSources } from './cinemaSources';
import type { FicheModel } from './ficheModel';
import type { Json } from '../data/lt';

/** Titre de la fiche (modèle complet). */
type M = FicheModel;
/** Ce que lisent les boutons principaux : la fiche ouverte. */
type PrimaryModel = M;

let ficheIO: IntersectionObserver | null = null;
// ---------- Fiche : rendu ----------

function metaLine(m: M) {
  const out = [];
  if (m.year) out.push('<li>' + esc(m.year) + '</li>');
  if (m.cert) out.push('<li><span class="cert-badge" title="' + tr('Classification {label}', { label: esc(getRegion().label) }) + '">' + esc(m.cert) + '</span></li>');
  if (m.type === 'tv') {
    const parts = [];
    if (m.nSeasons) parts.push(tn(m.nSeasons, '{n} saison', '{n} saisons'));
    if (m.nEpisodes) parts.push(tn(m.nEpisodes, '{n} épisode', '{n} épisodes'));
    if (parts.length) out.push('<li>' + parts.join(' · ') + '</li>');
    if (m.minutes) out.push('<li>' + tr('{minutes} / épisode', { minutes: fmtMin(m.minutes) }) + '</li>');
  } else if (m.minutes) {
    out.push('<li>' + fmtMin(m.minutes) + '</li>');
  }
  if (m.genres.length) out.push('<li>' + esc(m.genres.slice(0, 3).join(' · ')) + '</li>');
  // « Fini vers 1 h 55 si tu lances maintenant » (LAST-1703), en fin de ligne ; tenu à jour par ficheEnds.js.
  if (m.type !== 'tv' && m.minutes) out.push('<li class="f-ends" data-ends-movie hidden>' + esc(movieEndsText(m)) + '</li>');
  return out.join('');
}

const personLink = (p: { id: string | number; name: string }) =>
  '<a href="#/person/' + esc(p.id) + '" data-person="' + esc(p.id) + '">' + esc(p.name) + '</a>';

function tabsFor(m: M) {
  const t = [];
  if (m.type === 'tv' && m.seasons.length) t.push('eps');
  if (m.cast.length) t.push('cast');
  if (m.videos.length) t.push('extras');
  if (m.collection) t.push('coll');
  if (m.recs.length) t.push('sim');
  t.push('infos');
  return t;
}

// Prochain épisode à regarder, d'après les épisodes marqués « vus » (localStorage).
export function nextToWatch(m: M) {
  if (m.type !== 'tv' || !m.seasons.length) return null;
  const seasons = m.seasons.filter((s) => s.season_number > 0);
  const list = seasons.length ? seasons : m.seasons;
  const seen = new Set(userStore.watchedEpisodes(m.key).map((x) => x.season + ':' + x.episode));
  const today = new Date().toISOString().slice(0, 10);
  let last: { s: number; e: number } | null = null;
  for (const s of list) {
    const air = (s as { air_date?: string }).air_date;
    if (air && air > today) continue; // saison pas encore diffusée
    for (let e = 1; e <= (s.episode_count || 0); e++) {
      last = { s: s.season_number, e };
      if (!seen.has(s.season_number + ':' + e)) return { s: s.season_number, e, resume: seen.size > 0 };
    }
  }
  const first = list[0]!.season_number;
  if (!seen.size) return { s: first, e: 1, resume: false };
  return last ? { s: last.s, e: last.e, resume: true } : { s: first, e: 1, resume: false };
}

function playText(m: M) {
  const n = nextToWatch(m);
  return n ? (n.resume ? tr('Reprendre ·') + ' ' : tr('Lecture') + ' ') + 'S' + n.s + ' É' + n.e : tr('Lecture');
}

const isUnreleased = (m: { releaseFR?: string | null }) => isFuture(m.releaseFR as string);
export const getRemind = () => store('ls_remind') || [];
function remindBtn(m: { key: string }, cls: string, extra?: string) {
  const on = getRemind().includes(m.key);
  return '<button type="button" class="' + cls + '" data-remind aria-pressed="' + on + '"' + (extra || '') + '>' + (on ? ICON.check : ICON.bell) +
    '<span class="f-play-label">' + (on ? tr('Rappel activé') : tr('Me rappeler')) + '</span></button>';
}
/** Sans source qui l'ait (aucune source, ou titre absent de mes serveurs), rien ne serait lu : la bande-annonce prend la place de « Lecture » (désactivée s'il n'y en a pas). */
function trailerPrimary(m: PrimaryModel, cls: string, extra?: string) {
  const label = '<span>' + tr('Bande-annonce') + '</span>';
  return m.trailer
    ? '<button type="button" class="' + cls + '" data-ftrailer data-vid="' + esc(m.trailer) + '"' + (m.trailerVO ? ' data-vo="1"' : '') +
      ' data-vtitle="' + esc(tr('Bande-annonce : {name}', { name: m.name })) + '"' + (extra || '') + '>' + ICON.play + label + '</button>'
    : '<button type="button" class="' + cls + '" data-ftrailer disabled title="' + tr('Bande-annonce indisponible') + '"' + (extra || '') + '>' + ICON.play + label + '</button>';
}
const playable = (m: PrimaryModel) => canPlayTitle(m.key, m.imdbId ?? undefined);
function playOrTrailer(m: PrimaryModel, cls: string, extra?: string) {
  return playable(m)
    ? '<button type="button" class="' + cls + '" data-play' + (extra || '') + '>' + ICON.play + '<span class="f-play-label">' + esc(playText(m)) + '</span></button>'
    : trailerPrimary(m, cls, extra);
}
function primaryBtn(m: PrimaryModel) {
  if (m.cinemaSince) return followBtn(m.key, 'btn btn-primary btn-pill is-cinema', '', tr('Me prévenir'));
  return isUnreleased(m) ? remindBtn(m, 'btn btn-primary btn-pill') : playOrTrailer(m, 'btn btn-primary btn-pill');
}
function stickyBtn(m: PrimaryModel) {
  if (m.cinemaSince) return followBtn(m.key, 'btn btn-primary', ' tabindex="-1"', tr('Me prévenir'));
  return isUnreleased(m) ? remindBtn(m, 'btn btn-primary', ' tabindex="-1"') : playOrTrailer(m, 'btn btn-primary', ' tabindex="-1"');
}

for (const ev of [SOURCE_PRESENCE_CHANGED, OWNED_CHANGED]) window.addEventListener(ev, () => refreshPrimaryBtn(state.model));

/** Sources ajoutées ou retirées pendant que la fiche est ouverte : « Lecture » ou « Bande-annonce » suit. */
function refreshPrimaryBtn(m: PrimaryModel | null) {
  if (!m || !detailEl || m.cinemaSince || isUnreleased(m)) return;
  const root = detailEl;
  const swap = (sel: string, html: string) => {
    const el = root.querySelector(sel);
    if (!el) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = html; // eslint-disable-line laststream/no-html-sink -- playOrTrailer : textes passés par esc()
    const next = tmp.firstElementChild;
    if (next && el.outerHTML !== next.outerHTML) { if (el instanceof HTMLElement && next instanceof HTMLElement && el.tabIndex === 0) next.tabIndex = 0; el.replaceWith(next); }
  };
  const art = root.querySelector('article.fiche');
  if (art) art.classList.toggle('is-unplayable', !playable(m)); // CSS : boutons « Télécharger » masqués
  swap('#f-actions > [data-play], #f-actions > [data-ftrailer]', primaryBtn(m));
  swap('#f-sticky > [data-play], #f-sticky > [data-ftrailer]', stickyBtn(m));
  syncReadyBadges(root); // badge « Prêt » remis sur les boutons recréés
  preparePlay(state.model as M);
}

/** Sous l'action principale : avancement de la reprise (film entamé, ou épisode à suivre entamé). */
function resumeBarHTML(m: M) {
  const p = userStore.continueWatching().find((x) => x.key === m.key);
  if (!p || p.finished || p.suggested || !p.duration || !(p.position > 0)) return '';
  const n = nextToWatch(m);
  if (m.type === 'tv' && (!n || p.season !== n.s || p.episode !== n.e)) return '';
  const pct = Math.max(1, Math.min(99, Math.round((p.position / p.duration) * 100)));
  const left = Math.max(1, Math.round((p.duration - p.position) / 60));
  return '<div class="f-resume"><span class="f-resume-bar" aria-hidden="true"><i style="width:' + pct + '%"></i></span>' +
    '<span class="f-resume-t">' + tr('reste {v}', { v: esc(left >= 60 ? fmtMin(left) : tr('{left} min', { left })) }) + '</span></div>';
}

export function updatePlayLabel(m: M) {
  if (isUnreleased(m)) return;
  detailEl.querySelectorAll('.f-play-label').forEach((el) => { el.textContent = playText(m); });
  // Lecteur refermé ou épisode fini : la reprise suit (LAST-500).
  const actions = detailEl.querySelector('#f-actions');
  if (!actions || m.cinemaSince) return;
  const old = actions.querySelector('.f-resume');
  const html = resumeBarHTML(m);
  if (old) {
    // eslint-disable-next-line laststream/no-html-sink -- resumeBarHTML : pourcentage borné, temps restant passé par esc()
    if (html) old.outerHTML = html; else old.remove();
    return;
  }
  const primary = actions.querySelector(':scope > .btn-pill');
  // eslint-disable-next-line laststream/no-html-sink -- resumeBarHTML : pourcentage borné, temps restant passé par esc()
  if (html && primary) primary.insertAdjacentHTML('afterend', html);
}

export function markNext(m: M) {
  const list = detailEl.querySelector('#f-eplist');
  if (!list) return;
  list.querySelectorAll('.ep.is-next').forEach((el) => el.classList.remove('is-next'));
  const n = nextToWatch(m);
  if (!n) return;
  const card = list.querySelector('.ep[data-ep="' + n.s + ':' + n.e + '"]');
  if (card) card.classList.add('is-next');
  return card;
}

export function ficheHeroShell(m: { backdropPath?: string | null } | null, it: Json) {
  const bgPath = m ? m.backdropPath : it && it.backdropPath;
  const bgSrc = m ? IMG('original', bgPath) : it ? it.backdrop : '';
  const fb = m ? IMG('w1280', bgPath) : '';
  return '<div class="f-bg' + (bgSrc ? '' : ' no-img') + '">' +
    (bgSrc ? '<img src="' + esc(bgSrc) + '" alt=""' + (fb ? ' data-fb="' + esc(fb) + '"' : '') + ' fetchpriority="high" decoding="async">' : '') +
    '</div><div class="f-scrim" aria-hidden="true"></div>';
}


export function ficheSkeleton(it: Json) {
  return topBar(false) +
    '<article class="fiche is-loading" aria-busy="true" tabindex="-1" aria-label="' + esc(it ? it.name : tr('Chargement de la fiche')) + '">' +
    ficheHeroShell(null, it) +
    '<section class="f-first"><div class="f-info"><p class="sr-only" role="status">' + tr('Chargement de la fiche…') + '</p>' +
    '<span class="sk sk-title"></span><span class="sk sk-line"></span><span class="sk sk-line short"></span>' +
    '<span class="sk sk-para"></span><span class="sk sk-para"></span>' +
    '<div class="f-actions"><span class="sk sk-btn"></span><span class="sk sk-round"></span><span class="sk sk-round"></span></div></div></section>' +
    '</article>';
}

const fsec = (name: string, title: string, inner: string) =>
  '<section class="f-sec" id="f-p-' + name + '" aria-labelledby="f-p-' + name + '-h"><h2 class="f-sec-title" id="f-p-' + name + '-h">' + title + '</h2>' + inner + '</section>';

/** « Watch party » du menu « … » : compte connecté, titre sorti. 'with' : feuille « Regarder avec… » (adulte : amis en salon, à inviter, soirée) ;
 * 'party' : boîte « Watch party » (les profils enfants n'y créent que des salons privés) ; null : hors compte, au cinéma ou pas encore sorti
 * (le menu garde alors l'entrée de socialItems, qui répond par un message pour un titre indisponible). */
export const partyKind = (m: { key: string; releaseFR?: string | null; cinemaSince?: string | null }) => {
  if (!isServerMode() || isUnreleased(m) || m.cinemaSince) return null;
  return eveningsAvailable() ? 'with' : 'party';
};


/** « Avec qui ? » (maquette « Refonte Amis », 2026-12-12) : feuille des amis classés pour ce titre (watchWith.ts), ouverte par events.ts. */
const withBtn = () => '<button type="button" class="btn-round f-with" data-fiche-with data-tip="' + tr('Avec qui ?') + '" aria-label="' + tr('Avec qui regarder ?') + '">' + ICON.users + '</button>';

/** Menu « … » de la fiche : bande-annonce, bibliothèque, vu, sources, suivre, partage, watch party, « Ne plus proposer » (menu contextuel de l'app, voir ctxmenu.js). Les boutons ronds y sont rangés pour libérer la place. */
const moreBtn = () =>
  '<button type="button" class="btn-round f-more" data-fiche-more aria-haspopup="menu" aria-expanded="false" data-tip="' + tr('Plus d’actions') + '" aria-label="' + tr('Plus d’actions') + '">' + ICON.dots + '</button>';


function ficheHTML(m: M) {
  const tabs = tabsFor(m);
  const seasonN = (nextToWatch(m) || {}).s;

  const title = m.logo
    ? '<h1 class="f-title" id="f-title" tabindex="-1"><img class="logo-img f-logo" src="' + esc(m.logo) + '" alt="' + esc(m.name) + '" data-logo="' + esc(m.name) + '"></h1>'
    : '<h1 class="f-title" id="f-title" tabindex="-1"><span class="title-text">' + esc(m.name) + '</span></h1>';

  const soon = !!m.cinemaSince || isUnreleased(m);
  const info =
    '<div class="f-info">' + title +
    '<ul class="meta f-meta">' + metaLine(m) + '</ul>' +
    (m.cinemaSince ? '<p class="f-release"><span>' + tr('Au cinéma') + '</span> ' + tr('depuis le <strong>{cinemaSince}</strong> · pas encore disponible en streaming', { cinemaSince: esc(fmtDate(m.cinemaSince)) }) + '</p>' : '') +
    (isUnreleased(m) ? '<p class="f-release"><span>' + tr('Prochainement') + '</span> ' + tr('Sortie le <strong>{releaseFR}</strong> · {releaseFR2}', { releaseFR: esc(fmtDate(m.releaseFR)), releaseFR2: esc(countdown(m.releaseFR)) }) + '</p>' : '') +
    '<div class="f-score" id="f-rates" role="group" aria-label="' + tr('Notes') + '"></div>' +
    '<div class="f-prov" id="f-prov" data-nav></div>' +
    '<div class="f-syn" data-nav><p class="f-ov">' + esc(m.overview || tr('Pas de synopsis disponible.')) + '</p>' +
    (m.overview.length > 150 ? '<button type="button" class="link-btn" data-more>' + tr('Plus') + '</button>' : '') + '</div>' +
    '<div class="f-actions" id="f-actions" data-nav>' +
    primaryBtn(m) +
    // Au cinéma ou pas encore sorti : la ligne de sortie le dit déjà, ni téléchargement ni note (LAST-500).
    (soon ? '' : resumeBarHTML(m) + ficheDownloadHTML(m, nextToWatch(m), '')) +
    laterButtonHTML(m.key) +
    (partyKind(m) === 'with' ? withBtn() : '') +
    moreBtn() +
    '</div>' + (m.type === 'tv' && !soon ? '<div class="f-prev" id="f-prev" data-nav hidden></div>' : '') +
    (soon ? '' : '<div class="f-rate" id="f-rate" data-nav>' + ficheRateHTML(m) + '</div>') + '</div>';

  const panels = [];
  if (tabs.includes('eps')) {
    panels.push(fsec('eps', tr('Épisodes') + ' <span class="f-newcount" id="f-newcount" hidden></span>',
      '<div class="f-eps-head"><div class="pills" data-nav role="group" aria-label="' + tr('Saison') + '">' + m.seasons.map((s) =>
        '<button type="button" class="pill" data-season="' + s.season_number + '" aria-pressed="' + (s.season_number === seasonN) + '">' +
        esc(s.season_number === 0 ? tr('Bonus') : tr('Saison {season_number}', { season_number: s.season_number })) + '</button>').join('') + '</div>' +
      seasonDownloadHTML() +
      '<button type="button" class="btn btn-ghost btn-sm" data-season-watch>' + ICON.check + '<span class="sw-l">' + tr('Marquer la saison comme vue') + '</span><span class="sw-s">' + tr('Saison vue') + '</span></button>' +
      '<span class="ep-menu-wrap"><button type="button" class="btn btn-ghost btn-sm ep-more" data-eps-menu aria-haspopup="menu" aria-expanded="false" aria-label="' + tr('Plus d’actions sur la série') + '">…</button>' +
      '<span class="ep-menu glass" role="menu" hidden><button type="button" role="menuitem" data-series-watch="1">' + tr('Marquer toute la série comme vue') + '</button>' +
      '<button type="button" role="menuitem" data-series-watch="0">' + tr('Marquer toute la série comme non vue') + '</button></span></span>' +
      '<p class="f-next" id="f-next"></p><p class="f-endsat" id="f-endsat" hidden></p>' +
      '</div>' +
      '<ol class="row eps" id="f-eplist" data-nav aria-live="polite"><li class="sk sk-ep"></li><li class="sk sk-ep"></li><li class="sk sk-ep"></li></ol>'));
  }
  if (tabs.includes('cast')) {
    panels.push(fsec('cast', tr('Casting'), '<ul class="cast-row" data-nav>' + m.cast.map((p: { id: string | number; name: string; photo?: string; role: string }) =>
      '<li><a class="cast" href="#/person/' + esc(p.id) + '" data-person="' + esc(p.id) + '">' +
      '<span class="cast-ph' + (p.photo ? '' : ' no-img') + '">' + (p.photo ? '<img src="' + esc(p.photo) + '" alt="' + esc(p.name) + '" loading="lazy" decoding="async">' : '') +
      '<span class="cast-ini" aria-hidden="true">' + esc(p.name.split(' ').map((w: string) => w[0]).slice(0, 2).join('')) + '</span></span>' +
      '<span class="cast-name">' + esc(p.name) + '</span><span class="cast-role">' + esc(p.role) + '</span></a></li>').join('') + '</ul>'));
  }
  if (tabs.includes('extras')) {
    panels.push(fsec('extras', tr('Bandes-annonces et bonus'), '<ul class="vid-row" data-nav>' + m.videos.map((v) =>
      '<li><button type="button" class="vid" data-vid="' + esc(v.key) + '"' + (v.vo ? ' data-vo="1"' : '') + ' data-vtitle="' + esc(v.label) + '" aria-label="' + esc(v.label + ' : ' + v.name) + '">' +
      '<span class="vid-th"><img src="https://img.youtube.com/vi/' + encodeURIComponent(v.key as string) + '/hqdefault.jpg" alt="" loading="lazy" decoding="async">' +
      '<span class="vid-play" aria-hidden="true">' + ICON.play + '</span></span>' +
      '<span class="vid-type">' + esc(v.label) + '</span><span class="vid-name">' + esc(v.name) + '</span></button></li>').join('') + '</ul>'));
  }
  if (tabs.includes('coll')) panels.push(fsec('coll', tr('Collection'), '<div class="row f-posters" id="f-coll" data-nav><span class="sk sk-card"></span><span class="sk sk-card"></span><span class="sk sk-card"></span></div>'));
  if (tabs.includes('sim')) panels.push(fsec('sim', tr('Titres similaires'), '<div class="row f-posters" data-nav>' + m.recs.map((it) => posterCard(it)).join('') + '</div>'));
  panels.push(fsec('infos', tr('Infos'), infosHTML(m)));

  return topBar(true) +
    '<article class="fiche' + (soon || playable(m) ? '' : ' is-unplayable') + '" aria-labelledby="f-title" data-key="' + esc(m.key) + '">' + ficheHeroShell(m, null) +
    '<section class="f-first" aria-label="' + tr('Présentation') + '">' + info + '</section>' +
    '<div class="f-panels">' + panels.join('') + '</div></article>' +
    '<div class="f-sticky" id="f-sticky" aria-hidden="true"><span class="f-sticky-title">' + esc(m.name) + '</span>' +
    stickyBtn(m) + '</div>';
}

/** Notes de chaque site (IMDb, Rotten Tomatoes…), remplies par fillRatings une fois reçues. */
const notesSlot = () => '<div class="f-notes" id="f-notes" hidden><h3 class="f-sub">' + tr('Notes') + '</h3><dl class="f-infos"></dl></div>';

function infosHTML(m: M) {
  const rows: [string, string][] = [];
  const money = (n: number) => new Intl.NumberFormat(intlLocale(), { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
  if (m.original && m.original !== m.name) rows.push([tr('Titre original'), m.original]);
  else if (m.translated && m.translated !== m.name) rows.push([tr('Titre traduit'), m.translated]);
  if (m.countries.length) rows.push([tr('Pays'), m.countries.join(', ')]);
  if (m.origLang) rows.push([tr('Langue originale'), m.origLang]);
  if (m.spoken.length > 1) rows.push([tr('Langues audio'), m.spoken.join(', ')]);
  const studios = m.type === 'tv' ? m.networks : m.companies;
  if (studios.length) rows.push([m.type === 'tv' ? tr('Chaînes') : tr('Studios'), studios.join(', ')]);
  if (m.type === 'tv' && m.companies.length) rows.push([tr('Production'), m.companies.slice(0, 3).join(', ')]);
  if (m.type === 'movie' && m.budget) rows.push([tr('Budget'), money(m.budget)]);
  if (m.type === 'movie' && m.revenue) rows.push([tr('Recettes'), money(m.revenue)]);
  if (m.releaseFR) rows.push([m.type === 'tv' ? tr('Première diffusion') : tr('Sortie en France'), fmtDate(m.releaseFR)]);
  if (m.type === 'tv' && m.lastAir) rows.push([tr('Dernière diffusion'), fmtDate(m.lastAir)]);
  if (m.status) rows.push([tr('Statut'), m.status]);

  const creditsRows: [string, string][] = [];
  if (m.directors.length) creditsRows.push([m.type === 'tv' ? tr('Création') : tr('Réalisation'), m.directors.map(personLink).join(', ')]);
  if (m.writers.length) creditsRows.push([tr('Scénario'), m.writers.map(personLink).join(', ')]);
  if (m.cast.length) creditsRows.push([tr('Avec'), m.cast.slice(0, 6).map(personLink).join(', ')]);

  return '<div class="f-infos-wrap"><div class="f-infos-text"><h3 class="f-sub">' + tr('Synopsis') + '</h3>' +
    (m.tagline ? '<p class="f-tagline">' + esc(m.tagline) + '</p>' : '') +
    '<p class="f-ov-full">' + esc(m.overview || tr('Pas de synopsis disponible.')) + '</p>' +
    (creditsRows.length ? '<dl class="f-credits">' + creditsRows.map((r) => '<div><dt>' + esc(r[0]) + '</dt><dd>' + r[1] + '</dd></div>').join('') + '</dl>' : '') +
    '</div>' +
    (rows.length ? '<div><h3 class="f-sub">' + tr('Détails') + '</h3><dl class="f-infos">' +
      rows.map((r) => '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>').join('') + '</dl>' + notesSlot() + '</div>' : '<div>' + notesSlot() + '</div>') +
    '<p class="f-attrib">' + tr('Disponibilités : JustWatch via TMDB') + '</p></div>';
}

function ficheError(type: string, id: string | number) {
  return topBar(false) +
    '<article class="fiche f-error" tabindex="-1"><div class="state" role="alert"><p>' + tr('Cette fiche n’a pas pu être chargée.') + '</p>' +
    '<div class="f-actions"><button type="button" class="btn btn-primary" data-fretry="' + esc(type + ':' + id) + '">' + tr('Réessayer') + '</button>' +
    '<button type="button" class="btn btn-ghost" data-back>' + tr('Retour') + '</button></div></div></article>';
}

export function scrollToSection(name: string) {
  const el = detailEl.querySelector('#f-p-' + name);
  if (el) el.scrollIntoView({ behavior: REDUCE ? 'auto' : 'smooth', block: 'start' });
}
export function teardownFiche() {
  stopInfinite();
  if (state.svcIO) state.svcIO.disconnect();
  state.svcIO = null;
  const tvIO = tv.io as IntersectionObserver | null;
  if (tvIO) tvIO.disconnect();
  detailEl.classList.remove('is-quiet', 'is-handoff', 'is-scrolled');
  state.model = null;
  state.token++;
  heroVideoStop();
  stopFichePrelaunch();
  stopFichePoolPreview();
  ficheQuietStop();
  window.dispatchEvent(new CustomEvent('ls-tint-sync', { detail: { key: '' } }));
  if (ficheIO) ficheIO.disconnect();
  ficheIO = null;
}

function setupSticky() {
  const bar = detailEl.querySelector('#f-sticky');
  const actions = detailEl.querySelector('#f-actions');
  if (!bar || !actions || !('IntersectionObserver' in window)) return;
  ficheIO = new IntersectionObserver((entries) => {
    const en = entries[0] as IntersectionObserverEntry;
    const out = !en.isIntersecting && en.boundingClientRect.top < 0;
    bar.classList.toggle('is-on', out);
    bar.setAttribute('aria-hidden', String(!out));
    (bar.querySelector('button') as HTMLButtonElement).tabIndex = out ? 0 : -1;
  }, { threshold: 0 });
  ficheIO.observe(actions);
}

/** Cible de lecture de la fiche, comme pour le bouton « Lecture » : le film, ou l'épisode à suivre d'une série. */
function ficheRequest(m: M) {
  let season: number | null = null;
  let episode: number | null = null;
  if (m.type === 'tv') {
    const n = nextToWatch(m);
    season = n ? n.s : 1;
    episode = n ? n.e : 1;
  }
  return { type: m.type as 'movie' | 'tv', id: String(m.id), name: m.name, season, episode, key: m.key };
}

/** Prépare la lecture de la fiche ouverte (sources, choix, lien) si elle propose « Lecture ». */
function preparePlay(m: M) {
  armFichePrelaunch(() => (state.model === m && detailEl.querySelector('#f-actions > [data-play]') ? { ...ficheRequest(m), model: m } : null));
}

/** Enchaînement bande-annonce → lecture : seulement pour un titre jouable (ni à venir, ni au cinéma) qui a une bande-annonce. */
function trailerPlayFor(m: M, token: number) {
  if (!m.trailer || isUnreleased(m) || m.cinemaSince || !autoPlayOn() || !canPlayTitle(m.key, m.imdbId)) return null;
  return createTrailerPlay({
    request: ficheRequest(m),
    opener: detailEl.querySelector('[data-play]') || detailEl,
    alive: () => state.token === token && state.model === m,
  });
}

/** « Précédemment » (LAST-1724) : seulement pour une série entamée ; l'encart se charge à la demande. */
function fillPrev(m: M, token: number) {
  const n = nextToWatch(m);
  if (!n || !n.resume || userStore.isWatched(m.key, n.s, n.e) || !watchedBefore(m.key, n.s, n.e)) return;
  import('./previously').then((mod) => { if (token === state.token && state.model === m) mod.renderFichePrev(m, n); }).catch(() => undefined);
}

/** `target` ({ s, e }) : série ouverte sur la saison de cet épisode, épisode centré et mis en évidence. */
export async function showFiche(type: string, id: string | number, target: { s: number; e: number } | null = null) {
  const key = type + ':' + id;
  teardownFiche();
  state.kind = 'fiche';
  const token = state.token;
  state.ficheKey = key;
  state.ficheName = '';
  const it = state.byKey.get(key) || null;
  detailEl.innerHTML = ficheSkeleton(it); // eslint-disable-line laststream/no-html-sink -- gabarits de la fiche, textes passés par esc()
  document.title = (it ? it.name + ' · ' : '') + 'Laststream';
  const shell = detailEl.querySelector('.fiche');
  if (shell) (shell as HTMLElement).focus({ preventScroll: true });
  let m: M;
  try {
    [m] = await Promise.all([fetchFull(type, id, { server: true }), Promise.resolve(userStore.loadWatched && userStore.loadWatched(key)).catch(() => undefined)]);
    if (isKidProfile() && !kidAllows(m.certRaw, kidMaxAge() as number)) throw new Error(tr('profil enfant'));
  } catch (_) {
    if (token !== state.token) return;
    detailEl.innerHTML = ficheError(type, id); // eslint-disable-line laststream/no-html-sink -- gabarits de la fiche, textes passés par esc()
    const err = detailEl.querySelector('.fiche');
    if (err) (err as HTMLElement).focus({ preventScroll: true });
    return;
  }
  if (token !== state.token) return;
  state.ficheName = m.name;
  detailEl.innerHTML = ficheHTML(m); // eslint-disable-line laststream/no-html-sink -- gabarits de la fiche, textes passés par esc()
  document.title = tr('{name} · Laststream', { name: m.name });
  const h1 = detailEl.querySelector('#f-title');
  if (h1) (h1 as HTMLElement).focus({ preventScroll: true });
  state.model = m;
  hydrateDownloads(detailEl);
  observeTiles(detailEl);
  applyRestore();
  setupSticky();
  if (isTvLite()) startFichePoolPreview(m, trailerPlayFor(m, token));
  else heroVideoSetup(m, trailerPlayFor(m, token));
  window.dispatchEvent(new CustomEvent('ls-tint-sync', { detail: { key: m.key } }));
  if (m.cinemaSince) {
    void checkCinemaSources(m as Parameters<typeof checkCinemaSources>[0], detailEl, () => state.token === token && state.model === m)
      .then(() => { if (state.token === token) preparePlay(m); });
  }
  preparePlay(m);
  ficheQuietSetup(detailEl);
  fillRatings(m, token);
  fillProviders(m, token);
  refreshFicheEnds();
  if (m.collection) fillCollection(m, token);
  if (m.type === 'tv') {
    fillNext(m, token);
    fillPrev(m, token);
    const wanted = target && m.seasons.some((s) => s.season_number === target.s) ? target : null;
    const n = wanted ? { s: wanted.s } : inProgressRef(m.key) || nextToWatch(m);
    if (n) loadSeason(m, n.s as number, token, wanted ? wanted.e : undefined);
  }
}
