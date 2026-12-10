/* Port du prototype (voir tools/port-prototype.mjs). */
import { infiniteList } from './infinite';
import { followBtn } from './follows';
import { setupWhy } from './why';
import { isKidProfile } from '../data/auth';
import { kidGenreOk } from '../data/kid';
import { personWhy, tmdb } from '../data/lt';
import { register, toItem } from './catalog';
import { IMG } from './constants';
import { todayStr } from './dates';
import { detailEl } from './dom.js';
import { teardownFiche } from './fiche.js';
import { row, section, svcError, topBar } from './fragments';
import { applyRestore } from './router.js';
import { state } from './state.js';
import { observeTiles, tileCard } from './tiles';
import { esc, fmtDate, fmtNum } from './util';
import { t, tn } from '../i18n';
import type { Json } from '../data/lt';

/** Crédit d'une personnalité sur un titre (rôles, personnage, date, popularité, note). */
export interface PersonEntry {
  it: Json; kinds: Set<string>; jobs: Set<string>; char: string; episodes: number; self: boolean; date: string;
  pop: number; votes: number; rating: number; backdrop: string; noise: boolean; kidGenre: boolean;
}
/** Filmographie complète affichée : crédits, filtre et tri choisis. */
export interface PersonPage { entries: PersonEntry[]; filter: string; sort: string; limit: number }
const root = detailEl as HTMLElement;

const personCache = new Map<string, Promise<Json>>();
const NOISE_GENRES = [10767, 10763];
/** Votes minimum pour « Les mieux notés », taille minimale de cette rangée, et crédits sous lesquels on s'en tient aux rangées de base. */
const TOP_VOTES = 100;
const MIN_TOP_RATED = 4;
const MIN_FOR_EXTRA_ROWS = 8;
const isSelf = (c: string | undefined) => /\b(self|himself|herself|lui-même|elle-même|soi-même|archive|archives|footage|uncredited|non crédité)\b/i.test(c || '');
const DEPT_FR: Record<string, string[]> = {
  Acting: [t('Acteur'), t('Actrice')], Directing: [t('Réalisateur'), t('Réalisatrice')], Writing: [t('Scénariste'), t('Scénariste')], Production: [t('Producteur'), t('Productrice')],
  Sound: [t('Compositeur'), t('Compositrice')], Camera: [t('Chef opérateur'), t('Cheffe opératrice')], Editing: [t('Monteur'), t('Monteuse')], Creator: [t('Créateur'), t('Créatrice')],
};

function fetchPerson(id: string): Promise<Json> {
  if (!personCache.has(id)) {
    const p = (async () => {
      const raw = await tmdb('person/' + id, { append_to_response: 'combined_credits,images,external_ids,tagged_images' });
      if (!raw.biography) {
        try { raw.biography = (await tmdb('person/' + id, { language: 'en-US' })).biography || ''; } catch (_) { /* biographie absente */ }
      }
      return raw;
    })();
    p.catch(() => personCache.delete(id));
    personCache.set(id, p);
  }
  return personCache.get(id) as Promise<Json>;
}

function personEntries(raw: Json) {
  const cc = raw.combined_credits || {};
  const map = new Map<string, PersonEntry>();
  const get = (c: Json): PersonEntry | null => {
    if (!c.id || (c.media_type !== 'movie' && c.media_type !== 'tv')) return null;
    const it = register(toItem(c, c.media_type));
    let e = map.get(it.key);
    if (!e) {
      e = { it, kinds: new Set(), jobs: new Set(), char: '', episodes: 0, self: false, date: String(c.release_date || c.first_air_date || ''),
        pop: c.popularity || 0, votes: c.vote_count || 0, rating: c.vote_average || 0, backdrop: c.backdrop_path || '',
        noise: (c.genre_ids || []).some((g: number) => NOISE_GENRES.includes(g)), kidGenre: kidGenreOk(c.genre_ids) };
      map.set(it.key, e);
    }
    return e;
  };
  (cc.cast || []).forEach((c: Json) => {
    const e = get(c);
    if (!e) return;
    e.kinds.add('Acteur');
    if (!e.char && c.character) e.char = c.character;
    e.episodes = Math.max(e.episodes, c.episode_count || 0);
    if (isSelf(c.character)) e.self = true;
  });
  (cc.crew || []).forEach((c: Json) => {
    const e = get(c);
    if (!e) return;
    const j = c.job || '';
    if (j === 'Director') e.kinds.add('Réalisateur');
    else if (/^(Writer|Screenplay|Story|Creator|Novel|Characters|Teleplay)$/.test(j) || c.department === 'Writing') e.kinds.add('Scénario');
    else if (/Producer/.test(j) || c.department === 'Production') e.kinds.add('Production');
    else e.kinds.add('Équipe');
    if (j) e.jobs.add(j);
  });
  return Array.from(map.values());
}

const ageOf = (b: string, d: string | undefined) => {
  const s = new Date(b + 'T00:00:00');
  const e = d ? new Date(d + 'T00:00:00') : new Date();
  let a = e.getFullYear() - s.getFullYear();
  const m = e.getMonth() - s.getMonth();
  if (m < 0 || (m === 0 && e.getDate() < s.getDate())) a--;
  return a;
};

function personRoles(raw: Json, entries: PersonEntry[]) {
  const g = raw.gender === 1 ? 1 : 0;
  const out: string[] = [];
  const add = (x: string | undefined) => { if (x && !out.includes(x)) out.push(x); };
  add((DEPT_FR[raw.known_for_department] || [raw.known_for_department || '', ''])[g]);
  const has = (k: string, n: number) => entries.filter((e) => e.kinds.has(k)).length >= n;
  if (has('Réalisateur', 1)) add(g ? 'Réalisatrice' : 'Réalisateur');
  if (has('Scénario', 2)) add('Scénariste');
  if (has('Production', 2)) add(g ? 'Productrice' : 'Producteur');
  return out.filter(Boolean).join(' · ');
}

const byDateDesc = (a: PersonEntry, b: PersonEntry) => String(b.date || '9999').localeCompare(String(a.date || '9999'));

function ppRow(id: string, title: string, list: PersonEntry[], optsFn: (e: PersonEntry) => Json) {
  if (!list.length) return '';
  return section(id, title, list, (l: PersonEntry[]) => row(l.map((e) => tileCard(e.it, optsFn ? optsFn(e) : {})).join('')));
}

function ppLinks(x: Json) {
  const out: string[] = [];
  if (x.imdb_id) out.push('<a class="pp-link" href="https://www.imdb.com/name/' + esc(x.imdb_id) + '" target="_blank" rel="noopener noreferrer" aria-label="' + t('IMDb (nouvel onglet)') + '"><span class="rb rb-imdb" aria-hidden="true">IMDb</span></a>');
  if (x.instagram_id) out.push('<a class="pp-link" href="https://www.instagram.com/' + esc(x.instagram_id) + '" target="_blank" rel="noopener noreferrer" aria-label="' + t('Instagram (nouvel onglet)') + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r="1" fill="currentColor"/></svg></a>');
  if (x.twitter_id) out.push('<a class="pp-link" href="https://x.com/' + esc(x.twitter_id) + '" target="_blank" rel="noopener noreferrer" aria-label="' + t('X (nouvel onglet)') + '"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.8 3h3l-6.6 7.6L22 21h-6.1l-4.8-6.3L5.6 21h-3l7-8.1L2 3h6.2l4.3 5.7zm-1.1 16.2h1.7L7.4 4.7H5.6z"/></svg></a>');
  return out.join('');
}

function filmoRows(pp: PersonPage) {
  let l = pp.entries.slice();
  const f = pp.filter;
  if (f === 'movie' || f === 'tv') l = l.filter((e) => e.it.type === f);
  else if (f !== 'all') l = l.filter((e) => e.kinds.has(f));
  const s = pp.sort;
  if (s === 'pop') l.sort((a, b) => b.pop - a.pop);
  else if (s === 'rating') l.sort((a, b) => (b.votes >= 10 ? b.rating : 0) - (a.votes >= 10 ? a.rating : 0));
  else l.sort(byDateDesc);
  return l;
}

export function renderFilmography() {
  const box = root.querySelector<HTMLElement>('#pp-list');
  const pp = state.pp;
  if (!box || !pp) return;
  const l = filmoRows(pp);
  const row = (e: PersonEntry) => {
      const role = e.kinds.has('Acteur') && e.char ? e.char : Array.from(e.jobs).slice(0, 2).join(', ') || Array.from(e.kinds).join(', ');
      return '<li><button type="button" class="pp-li" data-open="' + esc(e.it.key) + '" aria-label="' + esc(e.it.name + (e.it.year ? ', ' + e.it.year : '') + (role ? ', ' + role : '')) + '">' +
        '<span class="pp-y">' + esc(e.date ? e.date.slice(0, 4) : '—') + '</span>' +
        '<span class="pp-th">' + (e.it.poster ? '<img src="' + esc(e.it.poster) + '" alt="" loading="lazy" decoding="async">' : '') + '</span>' +
        '<span class="pp-t"><strong>' + esc(e.it.name) + '</strong><em>' + esc(e.it.type === 'tv' ? t('Série') : t('Film')) + '</em></span>' +
        '<span class="pp-r">' + esc(role) + '</span>' +
        '<span class="pp-n">' + (e.rating > 0 ? '★ ' + esc(fmtNum(e.rating, 1)) : '') + '</span></button></li>';
  };
  box.innerHTML = '';
  root.querySelectorAll<HTMLElement>('[data-ppf]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ppf === pp.filter)));
  root.querySelectorAll<HTMLElement>('[data-pps]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pps === pp.sort)));
  if (!l.length) { box.innerHTML = '<li class="row-msg">' + t('Aucun crédit dans ce filtre.') + '</li>'; return; }
  const PAGE = 80;
  infiniteList({
    host: box,
    skeleton: '<li class="sk sk-line" aria-hidden="true"></li>',
    skeletons: 3,
    load: async (page) => ({ html: l.slice((page - 1) * PAGE, page * PAGE).map(row).join(''), done: page * PAGE >= l.length }),
  });
}

export async function showPerson(id: string) {
  teardownFiche();
  const token = state.token;
  state.kind = 'person';
  document.title = t('Personnalité · Laststream');
  root.innerHTML = topBar(false) + '<article class="svc-page is-loading" aria-busy="true" tabindex="-1"><header class="svc-head"><span class="sk sk-title"></span></header></article>'; // eslint-disable-line laststream/no-html-sink -- données TMDB passées par esc(), textes fixes
  let raw: Json;
  try { raw = await fetchPerson(id); } catch (_) {
    if (token === state.token) root.innerHTML = svcError(t('Cette fiche personne n’a pas pu être chargée.')); // eslint-disable-line laststream/no-html-sink -- données TMDB passées par esc(), textes fixes
    return;
  }
  if (token !== state.token) return;
  // Profil enfant : seulement les titres aux genres jeunesse (la classification est vérifiée tuile par tuile).
  const entries = personEntries(raw).filter((e) => !isKidProfile() || e.kidGenre);
  const today = todayStr();
  const real = entries.filter((e) => !e.noise && !e.self && e.date && e.date <= today); // seuls les titres déjà sortis
  const known = real.slice().sort((a, b) => b.votes - a.votes).slice(0, 20);
  // Rangées façon catalogue : populaires, plus récents (sorties à venir comprises), films, séries, mieux notés.
  const byPop = (a: PersonEntry, b: PersonEntry) => b.pop - a.pop;
  const popular = real.slice().sort(byPop).slice(0, 20);
  const recent = entries.filter((e) => !e.noise && !e.self && e.date).sort(byDateDesc).slice(0, 20);
  const films = real.filter((e) => e.kinds.has('Acteur') && e.it.type === 'movie').sort(byPop);
  const series = real.filter((e) => e.kinds.has('Acteur') && e.it.type === 'tv').sort(byPop);
  const topRated = real.filter((e) => e.votes >= TOP_VOTES).sort((a, b) => b.rating - a.rating).slice(0, 20);
  // Peu de crédits : ces rangées répéteraient les mêmes affiches.
  const manyCredits = real.length >= MIN_FOR_EXTRA_ROWS;
  const crewRow = (k: string) => real.filter((e) => e.kinds.has(k)).sort(byDateDesc).slice(0, 20);
  const backdropC = entries.filter((e) => e.backdrop).sort((a, b) => b.pop - a.pop)[0];
  const years = real.map((e) => Number((e.date || '').slice(0, 4))).filter((y) => y > (raw.birthday ? Number(raw.birthday.slice(0, 4)) : 1880) && y <= Number(today.slice(0, 4)));
  const rated = known.filter((e) => e.rating > 0);
  const avg = rated.length ? rated.reduce((s, e) => s + e.rating, 0) / rated.length : 0;
  const nFilms = real.filter((e) => e.it.type === 'movie').length;
  const nSeries = real.filter((e) => e.it.type === 'tv').length;
  const roles = personRoles(raw, entries);
  const ext = raw.external_ids || {};
  const photos = ((raw.images && raw.images.profiles) || []).slice(0, 20);
  const bio = (raw.biography || '').trim();
  let life = '';
  if (raw.birthday) {
    const a = ageOf(raw.birthday, raw.deathday);
    life = raw.deathday
      ? t('Né le {birthday} · mort le {deathday} ({a} ans)', { birthday: fmtDate(raw.birthday), deathday: fmtDate(raw.deathday), a })
      : t('Né{v} le {birthday} ({a} ans)', { v: (raw.gender === 1 ? 'e' : ''), birthday: fmtDate(raw.birthday), a });
  }
  state.pp = { entries, filter: 'all', sort: 'recent', limit: 80 };
  const chips: Array<[string, string]> = [['all', t('Tout')], ['movie', t('Films')], ['tv', t('Séries')]];
  ([[t('Acteur'), t('Acteur')], [t('Réalisateur'), t('Réalisateur')], [t('Scénario'), t('Scénario')], [t('Production'), t('Production')]] as Array<[string, string]>).forEach(([k, l]) => {
    if (entries.some((e) => e.kinds.has(k))) chips.push([k, l]);
  });
  const stat = (v: string, l: string) => '<li><strong>' + esc(v) + '</strong><span>' + esc(l) + '</span></li>';
  const stats = [stat(String(nFilms), nFilms > 1 ? 'films' : 'film'), stat(String(nSeries), nSeries > 1 ? t('séries') : t('série'))];
  if (years.length) stats.push(stat(Math.min.apply(null, years) + ' – ' + Math.max.apply(null, years), t('années d’activité')));
  if (avg) stats.push(stat('★ ' + fmtNum(avg, 1), t('note moyenne des plus connus')));
  const bgSrc = backdropC ? IMG('w1280', backdropC.backdrop) : '';

  root.innerHTML = topBar(false) + // eslint-disable-line laststream/no-html-sink -- données TMDB passées par esc(), textes fixes
    '<article class="pp-page" aria-labelledby="pp-title"><header class="pp-head">' +
    '<div class="pp-bg' + (bgSrc ? '' : ' no-img') + '" aria-hidden="true">' + (bgSrc ? '<img src="' + esc(bgSrc) + '" alt="" decoding="async">' : '') + '</div><div class="pp-scrim" aria-hidden="true"></div>' +
    '<div class="pp-inner"><div class="pp-portrait' + (raw.profile_path ? '' : ' no-img') + '">' + (raw.profile_path ? '<img src="' + esc(IMG('w342', raw.profile_path)) + '" alt="' + esc(raw.name) + '">' : '<span aria-hidden="true">' + esc((raw.name || '?').slice(0, 1)) + '</span>') + '</div>' +
    '<div class="pp-info"><h1 class="pp-name" id="pp-title" tabindex="-1">' + esc(raw.name) + '</h1>' +
    (roles ? '<p class="pp-roles">' + esc(roles) + '</p>' : '') +
    (life ? '<p class="pp-life">' + esc(life) + (raw.place_of_birth ? ' · ' + esc(raw.place_of_birth) : '') + '</p>' : raw.place_of_birth ? '<p class="pp-life">' + esc(raw.place_of_birth) + '</p>' : '') +
    '<div class="pp-follow" data-nav>' + followBtn('person:' + raw.id, 'btn btn-ghost', ' data-fname="' + esc(raw.name) + '" data-fphoto="' + esc(raw.profile_path || '') + '"') + '</div>' +
    (ppLinks(ext) ? '<div class="pp-links" data-nav>' + ppLinks(ext) + '</div>' : '') +
    (bio ? '<div class="pp-bio-wrap"><p class="pp-bio' + (bio.length > 380 ? ' is-clamped' : '') + '" id="pp-bio">' + esc(bio) + '</p>' +
      (bio.length > 380 ? '<button type="button" class="link-btn" data-bio aria-expanded="false" aria-controls="pp-bio">' + t('Lire la suite') + '</button>' : '') + '</div>' : '') +
    '<div class="f-why glass pp-why" id="pp-why" hidden><p class="f-why-head">' + t('En deux mots') + ' <span class="ia-tag">IA</span></p><p class="f-why-text" id="pp-why-text"></p></div>' +
    '</div></div></header>' +
    '<ul class="pp-stats" aria-label="' + t('Statistiques') + '">' + stats.join('') + '</ul>' +
    '<div class="pp-rows">' +
    ppRow('pp-known', t('Les plus populaires'), popular, () => ({})) +
    (manyCredits ? ppRow('pp-recent', t('Les plus récents'), recent, (e) => ({ soon: e.date > today, caption: String(e.it.year || '') })) : '') +
    ppRow('pp-films', t('Films'), films, (e) => ({ soon: e.date > today, caption: e.char || String(e.it.year || '') })) +
    ppRow('pp-series', t('Séries'), series, (e) => ({ soon: e.date > today, caption: [e.char, e.episodes ? tn(e.episodes, '{n} épisode', '{n} épisodes') : ''].filter(Boolean).join(' · ') })) +
    (manyCredits && topRated.length >= MIN_TOP_RATED ? ppRow('pp-top', t('Les mieux notés'), topRated, (e) => ({ caption: '★ ' + fmtNum(e.rating, 1) })) : '') +
    ppRow('pp-dir', t('Réalisation'), crewRow(t('Réalisateur')), (e) => ({ soon: e.date > today, caption: String(e.it.year || '') })) +
    ppRow('pp-wri', t('Scénario'), crewRow(t('Scénario')), (e) => ({ soon: e.date > today, caption: Array.from(e.jobs).slice(0, 2).join(', ') })) +
    ppRow('pp-prod', t('Production'), crewRow(t('Production')), (e) => ({ soon: e.date > today, caption: Array.from(e.jobs).slice(0, 2).join(', ') })) +
    (photos.length ? '<section class="row-section" id="pp-photos" aria-labelledby="h-pp-photos"><h2 class="row-title" id="h-pp-photos">' + t('Photos') + '</h2><div class="row f-posters" data-nav>' +
      photos.map((ph: Json, i: number) => '<button type="button" class="pp-photo" data-photo="' + esc(ph.file_path) + '" aria-label="' + t('Agrandir la photo {v} de {name}', { v: (i + 1), name: esc(raw.name) }) + '"><img src="' + esc(IMG('w342', ph.file_path)) + '" alt="" loading="lazy" decoding="async"></button>').join('') + '</div></section>' : '') +
    '</div>' +
    '<section class="pp-film" id="pp-film" aria-labelledby="h-pp-film"><h2 class="row-title" id="h-pp-film">' + t('Filmographie complète') + '</h2>' +
    '<div class="pp-controls"><div class="pills" data-nav role="group" aria-label="' + t('Filtrer') + '">' + chips.map(([k, l]) => '<button type="button" class="pill" data-ppf="' + esc(k) + '" aria-pressed="' + (k === 'all') + '">' + esc(l) + '</button>').join('') + '</div>' +
    '<div class="pills" data-nav role="group" aria-label="' + t('Trier') + '"><button type="button" class="pill" data-pps="recent" aria-pressed="true">' + t('Récent') + '</button><button type="button" class="pill" data-pps="pop" aria-pressed="false">' + t('Populaire') + '</button><button type="button" class="pill" data-pps="rating" aria-pressed="false">' + t('Note') + '</button></div></div>' +
    '<ul class="pp-list" id="pp-list" data-nav></ul></section></article>';
  document.title = t('{name} · Laststream', { name: raw.name });
  const h1 = root.querySelector<HTMLElement>('#pp-title');
  if (h1) h1.focus({ preventScroll: true });
  renderFilmography();
  observeTiles(root);
  applyRestore();
  // « En deux mots » (IA) : masqué en cas d'erreur
  if (known.length) {
    personWhy(raw.id).then((j) => {
      if (token !== state.token || !j.text) return;
      (root.querySelector('#pp-why-text') as HTMLElement).textContent = j.text;
      (root.querySelector('#pp-why') as HTMLElement).hidden = false;
      setupWhy(root.querySelector<HTMLElement>('#pp-why'));
    }).catch(() => { /* carte masquée */ });
  }
}
