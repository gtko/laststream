/* Fiche d'un titre d'addon (#/addon/<slug>/<type>/meta/<id>, ODY-252) : titre, fond, année, genres, synopsis, épisodes par saison
 * (séries) et lecture. Tout vient de l'addon, lu depuis l'appareil (`fetchAddonMeta`, `loadAddonSources`) : ni TMDB, ni IMDb, ni serveur,
 * donc jamais de message « Aucun identifiant IMDb ». Sans fiche complète (addon sans route `meta`, erreur), la page reprend l'aperçu gardé
 * par la rangée ou le catalogue, sans message d'erreur. L'adresse de l'addon, qui peut contenir un jeton, n'est jamais affichée ni journalisée. */
import { addonBaseOf, mappedIds, readAddonCatalogs } from '../data/addonCatalog';
import { isKidProfile } from '../data/auth';
import { addonTitleKey, isInAddonLibrary, toggleAddonLibrary } from '../data/addonUserStore';
import { numberedVideos } from '../player/addonRequest';
import { playBest, playSource } from '../player/sessionLoader';
import { fetchAddonMeta, loadAddonSources } from '../sources/addonSources';
import { openSourcePicker } from '../sources/picker';
import { addonPreviewKey, addonTypeLabel, previewOf } from './addonRows';
import { addonSlug } from './addonRoutes';
import { ficheHash } from './ficheRoute';
import { topBar } from './fragments.js';
import { ICON } from './icons';
import { esc } from './util';
import { t } from '../i18n';
import type { AddonMeta } from '../sources/addonSources';

type Model = ReturnType<typeof modelOf>;
type Video = Model['videos'][number];

/** Types de fiche à épisodes (la liste vient de l'addon). */
const SERIES = new Set(['series', 'anime', 'tv']);
const NO_SOURCE = t('Aucune source trouvée sur cet addon');

const notice = (msg: string, action = '') => '<div class="state" role="status"><p>' + esc(msg) + '</p>' + action + '</div>';
const SETTINGS = '<div class="f-actions"><a class="btn btn-ghost" href="#/settings" data-go>' + t('Ouvrir les réglages') + '</a></div>';
const HOME = '<div class="f-actions"><a class="btn btn-ghost" href="#/" data-go>' + t('Retour à l’accueil') + '</a></div>';

const yearOf = (v: unknown) => {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v : '';
  const m = /\d{4}/.exec(s);
  return m ? m[0] : '';
};
const runtimeText = (r: unknown) => (typeof r === 'number' ? t('{r} min', { r }) : typeof r === 'string' ? r.trim() : '');

/** Aperçu gardé par la rangée ou le catalogue (sessionStorage), nettoyé comme à l'écriture. Null si absent ou illisible. */
function readPreview(slug: string, type: string, id: string) {
  try {
    const raw = globalThis.sessionStorage?.getItem(addonPreviewKey(slug, type, id));
    const data = raw ? JSON.parse(raw) : null;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const preview = previewOf(data);
    return typeof preview.name === 'string' && preview.name ? preview : null;
  } catch {
    return null;
  }
}

/** Ce qu'affiche la page : l'aperçu, complété par la fiche de l'addon quand elle existe. Champs nettoyés. */
function modelOf(type: string, id: string, preview: Record<string, unknown> | null, meta: AddonMeta | null) {
  const base = { ...preview, ...(meta ? previewOf(meta) : {}) };
  return {
    type,
    id,
    name: typeof base.name === 'string' ? base.name : '',
    poster: (base.poster || '') as string,
    backdrop: (base.background || base.poster || '') as string,
    year: yearOf(base.releaseInfo) || yearOf(meta ? meta.year : undefined),
    runtime: base.runtime,
    genres: (Array.isArray(base.genres) ? base.genres : []) as string[],
    description: typeof base.description === 'string' ? base.description : '',
    videos: meta && Array.isArray(meta.videos) ? numberedVideos(meta.videos) : [],
    ids: meta ? mappedIds(meta) : {},
    loaded: !!meta, // fiche complète lue (et non le seul aperçu) : seul cas où « aucun épisode » est affirmé
  };
}

const libLabel = (on: boolean) => (on ? t('Dans ta bibliothèque (retirer)') : t('Ajouter à ma bibliothèque Laststream'));
const libTip = (on: boolean) => (on ? t('Dans ta bibliothèque') : t('Ajouter à ma bibliothèque Laststream'));
const libHTML = (on: boolean) =>
  '<button type="button" class="btn-round' + (on ? ' is-on' : '') + '" data-lib aria-pressed="' + on + '" data-tip="' + libTip(on) +
  '" aria-label="' + libLabel(on) + '">' + (on ? ICON.check : ICON.list) + '</button>';

const epRowsHTML = (m: Model, season: number, canStream: boolean) => m.videos.filter((v) => v.season === season).map((v) =>
  '<li class="ep"><div class="ep-main"><span class="ep-title">' + esc(v.title || t('Épisode {episode}', { episode: v.episode })) + '</span>' +
  '<span class="ep-meta">' + t('Saison {season} · épisode {episode}', { season: v.season, episode: v.episode }) + '</span></div>' +
  (canStream ? '<button type="button" class="btn btn-ghost btn-sm" data-ep="' + v.season + ':' + v.episode + '">' + t('Lire') + '</button>' : '') +
  '</li>').join('');

function episodesHTML(m: Model, canStream: boolean) {
  if (!SERIES.has(m.type)) return '';
  // Série sans épisode numéroté, fiche lue : un mot discret, sans liste vide.
  if (!m.videos.length) return m.loaded ? '<div class="f-panels"><p class="f-next">' + t('Aucun épisode disponible sur cet addon') + '</p></div>' : '';
  const seasons = [...new Set(m.videos.map((v) => v.season))];
  const options = seasons.map((s) => '<option value="' + s + '">' + t('Saison {s}', { s }) + '</option>').join('');
  return '<div class="f-panels"><section class="f-sec" id="f-p-eps" aria-labelledby="f-p-eps-h"><h2 class="f-sec-title" id="f-p-eps-h">' + t('Épisodes') + '</h2>' +
    '<div class="f-eps-head"><label class="dc-field" for="af-season"><span>' + t('Saison') + '</span><select id="af-season">' + options + '</select></label></div>' +
    '<ol class="eps" id="af-eplist" data-nav>' + epRowsHTML(m, seasons[0] as number, canStream) + '</ol></section></div>';
}

/** Page complète : fond, titre, méta, synopsis, actions, épisodes. `libOn` : titre déjà dans la bibliothèque d'addons. */
function pageHTML(m: Model, sourceName: string, canStream: boolean, libOn: boolean) {
  const metaItems = [addonTypeLabel(m.type), m.year, runtimeText(m.runtime), m.genres.slice(0, 3).join(' · ')]
    .filter(Boolean).map((x) => '<li>' + esc(x) + '</li>').join('');
  const isSeries = SERIES.has(m.type);
  const actions = [];
  if (!isSeries && canStream) {
    actions.push('<button type="button" class="btn btn-primary btn-pill" data-play>' + ICON.play + '<span class="f-play-label">' + t('Lecture') + '</span></button>');
    actions.push('<button type="button" class="btn btn-ghost" data-sources>' + t('Sources') + '</button>');
  }
  actions.push(libHTML(libOn));
  if (m.ids.tmdb) {
    actions.push('<a class="btn btn-ghost" href="' + esc(ficheHash(m.type === 'movie' ? 'movie' : 'tv', m.ids.tmdb)) + '" data-go>' + t('Voir la fiche complète') + '</a>');
  }
  return topBar(false) +
    '<article class="fiche af-fiche" aria-labelledby="f-title" tabindex="-1">' +
    '<div class="f-bg' + (m.backdrop ? '' : ' no-img') + '">' + (m.backdrop ? '<img src="' + esc(m.backdrop) + '" alt="" decoding="async">' : '') + '</div>' +
    '<div class="f-scrim" aria-hidden="true"></div>' +
    '<section class="f-first" aria-label="' + t('Présentation') + '"><div class="f-info">' +
    '<p class="f-release"><span>' + t('Addon') + '</span> ' + esc(sourceName) + '</p>' +
    '<h1 class="f-title" id="f-title" tabindex="-1"><span class="title-text">' + esc(m.name) + '</span></h1>' +
    '<ul class="meta f-meta">' + metaItems + '</ul>' +
    '<div class="f-syn"><p class="f-ov">' + esc(m.description || t('Pas de synopsis disponible.')) + '</p></div>' +
    '<div class="f-actions" data-nav>' + actions.join('') + '</div>' +
    '<p class="f-next" id="af-msg" role="status"></p>' +
    '</div></section>' +
    episodesHTML(m, canStream) +
    '</article>';
}

/**
 * Affiche la fiche `{ addonKey, type, id }` dans `root`. Renvoie `{ destroy }` : à appeler en quittant la page (les réponses en
 * retard ne réécrivent plus la page). `addonKey` absent du registre : message « plus activé ».
 */
export function showAddonFiche(root: HTMLElement, { addonKey, type, id }: { addonKey?: string; type: string; id: string }) {
  const entry = addonKey ? readAddonCatalogs()[addonKey] : undefined;
  let alive = true;
  const done = { destroy() { alive = false; } };

  if (isKidProfile()) {
    root.innerHTML = topBar(false) + '<article class="svc-page" tabindex="-1">' + notice(t('Cette fiche n’est pas disponible sur ce profil.')) + '</article>'; // eslint-disable-line laststream/no-html-sink -- gabarits fixes, textes de l'addon échappés par esc
    return done;
  }
  if (!entry) {
    root.innerHTML = topBar(false) + '<article class="svc-page" tabindex="-1">' + notice(t('Ce catalogue n’est plus activé.'), SETTINGS) + '</article>'; // eslint-disable-line laststream/no-html-sink -- gabarits fixes, textes de l'addon échappés par esc
    return done;
  }

  const canStream = entry.resources?.stream !== false;
  const libKey = addonTitleKey(type, id);
  const preview = readPreview(addonSlug(addonKey as string), type, id);
  let painted = false;

  /** Demande de lecture d'un titre d'addon (forme attendue par la session) : `video` pour un épisode, sinon le film. */
  const requestOf = (m: Model, video: Video | null) => ({
    type: (video || SERIES.has(m.type) ? 'tv' : 'movie') as 'tv' | 'movie',
    id: String(id),
    name: m.name,
    key: libKey,
    season: video ? video.season : null,
    episode: video ? video.episode : null,
    ...(video ? { streamId: video.id } : {}),
    addon: { key: addonKey, base: addonBaseOf(entry.manifestUrl), type, id, title: m.name, videos: m.videos },
  });

  const setMsg = (text: string) => {
    const el = root.querySelector('#af-msg');
    if (el) el.textContent = text;
  };

  const sourcesOf = async (m: Model, btn: HTMLButtonElement) => {
    btn.disabled = true;
    setMsg(t('Recherche des sources…'));
    const views = await loadAddonSources(entry, type, id).catch(() => []);
    if (!alive) return;
    btn.disabled = false;
    if (!views.length) {
      setMsg(NO_SOURCE);
      return;
    }
    setMsg('');
    const request = requestOf(m, null);
    // Sélecteur avec les sources déjà chargées : il ne cherche rien de plus (pas de voie TMDB / IMDb).
    openSourcePicker(request, btn, { views, onPick: (view) => { void Promise.resolve(playSource(request, views, view, btn)).catch(() => undefined); } });
  };

  const toggleLib = (m: Model, btn: HTMLElement) => {
    const on = toggleAddonLibrary({ key: libKey, addonKey: addonKey as string, type, id, title: m.name, poster: m.poster || undefined, year: m.year || undefined });
    btn.setAttribute('aria-pressed', String(on));
    btn.classList.toggle('is-on', on);
    btn.setAttribute('data-tip', libTip(on));
    btn.setAttribute('aria-label', libLabel(on));
    btn.innerHTML = on ? ICON.check : ICON.list; // eslint-disable-line laststream/no-html-sink -- gabarits fixes, textes de l'addon échappés par esc
  };

  const paint = (m: Model) => {
    root.innerHTML = pageHTML(m, entry.name, canStream, isInAddonLibrary(libKey)); // eslint-disable-line laststream/no-html-sink -- gabarits fixes, textes de l'addon échappés par esc
    document.title = t('{name} · Laststream', { name: m.name });
    const article = root.querySelector('.af-fiche');
    if (article) {
      article.addEventListener('click', (e) => {
        const btn = e.target instanceof Element ? e.target.closest('button') : null;
        if (!btn) return;
        if (btn.hasAttribute('data-play')) void Promise.resolve(playBest(requestOf(m, null), btn)).catch(() => undefined);
        else if (btn.hasAttribute('data-sources')) sourcesOf(m, btn);
        else if (btn.hasAttribute('data-lib')) toggleLib(m, btn);
        else if (btn.dataset.ep) {
          const [s, ep] = btn.dataset.ep.split(':').map(Number) as [number, number];
          const video = m.videos.find((v) => v.season === s && v.episode === ep);
          if (video) void Promise.resolve(playBest(requestOf(m, video), btn)).catch(() => undefined);
        }
      });
    }
    const season = root.querySelector<HTMLSelectElement>('#af-season');
    if (season) {
      season.addEventListener('change', () => {
        const list = root.querySelector('#af-eplist');
        if (list) list.innerHTML = epRowsHTML(m, Number(season.value), canStream); // eslint-disable-line laststream/no-html-sink -- gabarits fixes, textes de l'addon échappés par esc
      });
    }
    const h1 = root.querySelector<HTMLElement>('#f-title');
    if (h1 && !painted) h1.focus({ preventScroll: true });
    painted = true;
  };

  const model = modelOf(type, id, preview, null);
  if (model.name) paint(model);
  else root.innerHTML = topBar(false) + '<article class="svc-page" tabindex="-1" aria-busy="true">' + notice(t('Chargement de la fiche…')) + '</article>'; // eslint-disable-line laststream/no-html-sink -- gabarits fixes, textes de l'addon échappés par esc

  fetchAddonMeta(entry, type, id).catch(() => ({} as { meta?: AddonMeta })).then((res) => {
    if (!alive) return;
    if (!res.meta) {
      // Pas de fiche complète : l'aperçu (déjà affiché) suffit, sans message ; sans aperçu, la fiche ne peut pas s'afficher.
      if (!model.name) root.innerHTML = topBar(false) + '<article class="svc-page" tabindex="-1">' + notice(t('Cette fiche n’a pas pu être chargée.'), HOME) + '</article>'; // eslint-disable-line laststream/no-html-sink -- gabarits fixes, textes de l'addon échappés par esc
      return;
    }
    paint(modelOf(type, id, preview, res.meta));
  });

  return done;
}
