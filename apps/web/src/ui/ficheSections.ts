/* Port du prototype (voir tools/port-prototype.mjs). */
import { seasonEpisodes } from './seasons';
import { countdownText, isPlaceholderTitle, isSoonPlayable, playableBadge, soonBell, soonInnerHTML } from './soon';
import { userStore } from '../data/userStore';
import { refreshWatchedUI } from './watched';
import { api, tmdb, vibe } from '../data/lt';
import { ratingsOf, register, seedRatings, toItem } from './catalog';
import { episodeImage, focusEpisode, hasResume, inProgressRef, scrollToCard } from './epFocus';
import { detailEl } from './dom';
import { markNext, nextToWatch } from './fiche';
import { ratingRows } from './ratings';
import { summarize, tmdbVoteFallback as voteFallback } from '../data/ratingSummary';
import { ICON } from './icons';
import { setFicheSeason } from './ficheEnds';
import { airedSeasonTargets, episodeDownloadHTML, hydrateDownloads, setSeasonDownload } from './downloadBtn';
import { episodeParts, partLabel } from '../data/episodeParts';
import './epStill';
import { state } from './state';
import { pendingSources, preloadSources } from '../sources/load';
import { dubName, wantedDubLang } from './vfWatch';
import type { DubMark } from '../data/dubAvail';
import { observeTiles, posterCard } from './tiles';
import { progressResume, resumePillHTML } from './resume';
import { esc, fmtDate, fmtMin, fmtNum } from './util';
import { fillerKinds, playableSoon } from '../player/episodes';
import { getHideSpoilers, getVideoLang } from '../data/prefs';
import { t } from '../i18n';
import type { Json } from '../data/lt';

/** Modèle de fiche (FicheModel, ou objet partiel dans les tests). */
type Fiche = Json;
export type SeasonEp = { episode_number: number; name?: string; air_date?: string; runtime?: number; still_path?: string; overview?: string };
/** Conteneur de la fiche, toujours présent dans index.html. */
const root = detailEl as HTMLElement;

// ---------- Fiche : sections chargées après coup ----------
/**
 * Note TMDB du catalogue (sur 100) en repli, seulement si assez de personnes ont voté (règle commune à toute l'app).
 */
export const tmdbVoteFallback = (m: Fiche) => voteFallback(m.vote, m.votes);

export async function fillRatings(m: Fiche, token: number) {
  const slot = root.querySelector<HTMLElement>('#f-rates');
  if (!slot) return;
  // Même cache que le bandeau d'accueil, la carte survolée et l'aperçu TV : la note affichée est partout la même.
  const server = m.serverMeta && m.serverMeta.ratings;
  if (server && server.ratings) seedRatings(m.key, server.ratings, m.serverMeta!.ratingsDueAt);
  const r: Fiche = await ratingsOf({ key: m.key, type: m.type, id: m.id }, m.imdbId || undefined).catch(() => ({}));
  if (token !== state.token) return;
  const fallback = tmdbVoteFallback(m);
  const summary = summarize(r, fallback);
  if (!summary) { slot.hidden = true; return; }
  fillNotes(r, fallback);
  // Haut de la fiche : anneau du score et avis en 3 mots (module chargé à la demande, hors du démarrage) ; le détail par site est en bas.
  const alive = () => token === state.token;
  const mod = await import('./ficheScore').catch(() => null);
  if (!mod) { slot.hidden = true; return; }
  if (alive()) mod.renderScore(slot, { m, summary, score: fmtNum(summary.score, 1), detail: '', alive, vibe, esc });
}

/** Bloc « Notes » de la description détaillée (section Infos) : une ligne par site, avec son nom complet. */
function fillNotes(r: Fiche, fallback: number) {
  const box = root.querySelector<HTMLElement>('#f-notes');
  const list = box && box.querySelector('dl');
  const rows = ratingRows(r, fallback);
  if (!box || !list || !rows.length) return;
  // eslint-disable-next-line laststream/no-html-sink -- libellés passés par esc(), valeurs numériques et icônes fixes de ratingRows
  list.innerHTML = rows.map(([label, value]) => '<div><dt>' + esc(label) + '</dt><dd>' + value + '</dd></div>').join('');
  box.hidden = false;
}

export async function fillCollection(m: Fiche, token: number) {
  const slot = root.querySelector('#f-coll');
  if (!slot || !m.collection) return;
  const drop = () => {
    const p = root.querySelector('#f-p-coll');
    if (p) p.remove();
  };
  try {
    const c = await tmdb('collection/' + m.collection.id);
    if (token !== state.token) return;
    const parts = (c.parts || []).filter((p: Json) => p.poster_path && ((p.release_date || '9999') <= new Date().toISOString().slice(0, 10) || String(p.id) === String(m.id)))
      .sort((a: Json, b: Json) => String(a.release_date || '9999').localeCompare(String(b.release_date || '9999')))
      .map((p: Json) => register(toItem(p, 'movie')));
    if (parts.length < 2) { drop(); return; }
    slot.innerHTML = parts.map((it: Json) => posterCard(it, { current: it.key === m.key })).join(''); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
    observeTiles(slot);
    const h = root.querySelector('#f-p-coll-h');
    if (h && c.name) h.textContent = c.name;
  } catch (_) {
    if (token === state.token) drop();
  }
}

export async function fillNext(m: Fiche, token: number) {
  const slot = root.querySelector('#f-next');
  if (!slot) return;
  let date = m.next ? m.next.airDate : '';
  if (m.tvdbId && !m.canon) { // la numérotation canonique donne déjà le prochain épisode
    try {
      const tv = (m.serverMeta && m.serverMeta.tvdb) || await api('tvdb/series/' + m.tvdbId);
      if (tv && tv.nextAired) date = tv.nextAired;
    } catch (_) { /* repli sur TMDB */ }
  }
  if (token !== state.token || !date) return;
  const today = new Date().toISOString().slice(0, 10);
  if (date < today) return;
  const label = m.next ? m.next.code + (m.next.name ? ' « ' + m.next.name + ' »' : '') : '';
  // Diffusion dans les 14 prochains jours : la ligne lance la recherche de sources de cet épisode.
  const nums = m.next && m.next.airDate === date ? m.next : null;
  if (nums && nums.season != null && isSoonPlayable(date)) {
    slot.innerHTML = t('Prochain épisode :') + ' <button type="button" class="link-btn" data-play data-play-key="' + esc(m.key) + '" data-name="' + esc(m.name || '') + // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
      '" data-play-season="' + esc(nums.season) + '" data-play-episode="' + esc(nums.episode) + '" data-air="' + esc(date) + '">' +
      (label ? '<strong>' + esc(label) + '</strong> · ' : '') + esc(playableBadge(date)) + '</button>';
    return;
  }
  slot.innerHTML = t('Prochain épisode : {v}le {date}', { v: (label ? '<strong>' + esc(label) + '</strong> ' : ''), date: esc(fmtDate(date)) }); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
}

/**
 * Préchargement (ODY-260) : à l'ouverture d'une saison qui contient l'épisode à regarder, s'il est diffusé, ses sources sont cherchées
 * en arrière-plan (feuille « Télécharger », lecture). Un seul à la fois, ignoré si déjà en cache ou en cours (`preloadSources`).
 */
export function preloadNextEpisode(m: Fiche, n: number, eps: SeasonEp[], today: string) {
  const next = nextToWatch(m);
  if (!next || next.s !== n) return;
  if (userStore.isWatched(m.key, n, next.e)) return; // déjà vu : rien à précharger
  const ep = eps.find((e) => e.episode_number === next.e);
  if (!ep || (ep.air_date && ep.air_date > today)) return;
  preloadSources({ type: 'tv', id: String(m.id), name: m.name || '', season: n, episode: next.e, key: 'tv:' + m.id });
}

// Épisodes filler et récap d'un anime (lastAddon, d'après MyAnimeList) : une requête par série, rejouée après un échec.
const fillersBySeries = new Map<string | number, Promise<Map<string, string>>>();
function seriesFillers(id: string | number) {
  let p = fillersBySeries.get(id);
  if (!p) {
    // api() lève tout de suite sans lastAddon configuré : passé par une promesse, l'échec reste silencieux.
    p = Promise.resolve().then(() => api('series/' + id + '/fillers', { language: getVideoLang().tag }))
      .then(fillerKinds, () => { fillersBySeries.delete(id); return new Map(); });
    fillersBySeries.set(id, p);
  }
  return p;
}

/** Pastille « Filler » / « Récap » dans la ligne de détails des épisodes de la saison affichée (comme le panneau du lecteur). */
function markFillers(list: Element, n: number, kinds: Map<string, string>) {
  for (const [key, kind] of kinds) {
    if (!key.startsWith(n + ':')) continue;
    const li = list.querySelector('.ep[data-ep="' + key + '"]');
    const meta = li && li.querySelector('.ep-meta');
    if (!meta || meta.querySelector('.ep-filler')) continue;
    const badge = document.createElement('span');
    badge.className = 'ep-filler';
    badge.textContent = kind === 'recap' ? t('Récap') : t('Filler');
    meta.prepend(badge, meta.textContent ? ' · ' : '');
    const play = li.querySelector('[data-play]');
    if (play) play.setAttribute('aria-label', play.getAttribute('aria-label') + ', ' + (kind === 'recap' ? t('récap') : t('épisode filler')));
  }
}

/** Petit label (« VF », « EN »…) sur les épisodes disponibles dans la langue audio principale du profil ; rien sur les autres. */
function markDubs(list: Element, n: number, marks: Map<number, DubMark>, lang: string) {
  for (const [e, mark] of marks) {
    const meta = list.querySelector('.ep[data-ep="' + n + ':' + e + '"] .ep-meta');
    if (!meta) continue;
    let badge = meta.querySelector<HTMLElement>('.ep-dub');
    if (!mark.dubbed) { badge?.remove(); continue; }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'ep-dub';
      meta.append(' ', badge);
    }
    badge.textContent = lang === 'fr' ? dubName(lang) : lang.toUpperCase();
    badge.title = mark.sure ? t('Vérifié dans tes sources') : t('Déduit des épisodes voisins');
  }
}

/** Doublage des épisodes diffusés de la saison (data/dubAvail.ts : très peu de recherches), sauf série déjà dans cette langue. */
function fillDubs(m: Fiche, n: number, eps: SeasonEp[], token: number) {
  const list = root.querySelector<HTMLElement>('#f-eplist');
  const today = new Date().toISOString().slice(0, 10);
  const lang = wantedDubLang();
  if (!list || !lang || n < 1 || m.origLangCode === lang) return;
  const aired = eps.filter((e) => e.air_date && e.air_date <= today).map((e) => ({ episode: e.episode_number, airDate: e.air_date }));
  if (!aired.length) return;
  const first = list.firstElementChild;
  const alive = () => token === state.token && first !== null && first.parentElement === list;
  const next = nextToWatch(m);
  const ready = next && next.s === n ? pendingSources({ type: 'tv', id: String(m.id), season: n, episode: next.e }) : null;
  void import('../data/dubAvail').then((d) => d.seasonDubs({ id: String(m.id), season: n, lang, eps: aired, alive, ready, onMarks: (marks) => markDubs(list, n, marks, lang) })).catch(() => undefined);
}

// ---------- Épisodes « Bientôt » en TV ----------
const isTv = (): boolean => document.documentElement.dataset.device === 'tv';
/* En TV, la carte entière est l'arrêt de la télécommande (la cloche, petite et posée dans un coin, cassait le parcours de
 * la rangée) : OK sur la carte suit / ne suit plus la série ; la cloche reste affichée comme étiquette « Suivi ». */
function soonCardFollow(e: Event): void {
  const card = e.target instanceof Element && isTv() ? e.target.closest('.ep.is-soon > .ep-main') : null;
  const bell = card && card.parentElement?.querySelector<HTMLElement>('.soon-bell');
  if (!bell || e.target !== card) return;
  e.preventDefault();
  bell.click();
}
root.addEventListener('click', soonCardFollow);
root.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.repeat) soonCardFollow(e); });

// ---------- Zéro spoiler (LAST-1735) ----------
/** Épisodes révélés pendant la session (clé titre:saison:épisode) : restent visibles au changement de saison. */
const revealed = new Set<string>();
const ovHTML = (ov: string | undefined, sp: boolean) => (ov ? '<span class="ep-ov"' + (sp ? ' aria-hidden="true"' : '') + '>' + esc(ov) + '</span>' : '');
const revealBtn = (sk: string, code: string) => '<button type="button" class="ep-reveal" data-reveal="' + esc(sk) + '" aria-label="' + esc(t('Révéler le résumé de {code}', { code })) + '">' + t('Révéler') + '</button>';

// « Révéler », ou appui sur le résumé flouté (sans lancer la lecture) : avant le gestionnaire global (document).
root.addEventListener('click', (e) => {
  const el = e.target instanceof Element ? e.target.closest('[data-reveal], .ep.is-spoil .ep-ov') : null;
  const li = el && el.closest('.ep');
  const btn = li && li.querySelector<HTMLElement>('[data-reveal]');
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  revealed.add(btn.dataset.reveal || '');
  li.classList.remove('is-spoil');
  const ov = li.querySelector('.ep-ov');
  if (ov) ov.removeAttribute('aria-hidden');
  const back = btn === document.activeElement && li.querySelector<HTMLElement>('button.ep-main, .soon-bell');
  btn.remove();
  if (back) back.focus({ preventScroll: true });
});

export async function loadSeason(m: Fiche, n: number, token: number, wantEp?: number | null) {
  const list = root.querySelector<HTMLElement>('#f-eplist');
  if (!list) return;
  const fillers = seriesFillers(m.id);
  root.querySelectorAll<HTMLElement>('[data-season]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.season) === n)));
  list.setAttribute('aria-busy', 'true');
  setSeasonDownload([]);
  list.innerHTML = '<li class="sk sk-ep"></li><li class="sk sk-ep"></li><li class="sk sk-ep"></li>';
  let data;
  try {
    data = await seasonEpisodes(m.id, n);
  } catch (_) {
    if (token !== state.token) return;
    list.innerHTML = '<li class="row-msg">' + t('Les épisodes n’ont pas pu être chargés.') + ' <button type="button" class="link-btn" data-season-retry="' + n + '">' + t('Réessayer') + '</button></li>'; // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
    list.removeAttribute('aria-busy');
    return;
  }
  if (token !== state.token) return;
  const today = new Date().toISOString().slice(0, 10);
  const eps = data.episodes || [];
  list.removeAttribute('aria-busy');
  if (!eps.length) {
    list.innerHTML = '<li class="row-msg">' + t('Aucun épisode renseigné pour cette saison.') + '</li>';
    return;
  }
  // Émission en plusieurs parties : « Partie 1/2 » dans la ligne de détails de chaque carte.
  const parts = episodeParts(eps.map((e) => ({ episode: e.episode_number, name: e.name || '' })));
  const hide = getHideSpoilers();
  list.innerHTML = eps.map((e, idx) => { // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
    const code = 'É' + e.episode_number;
    const part = parts[idx];
    const sk = m.key + ':' + n + ':' + e.episode_number;
    const done = userStore.isWatched(m.key, n, e.episode_number);
    const future = e.air_date && e.air_date > today;
    // Diffusion dans les 14 prochains jours : « peut-être déjà en ligne », lisible ; au-delà, carte « Bientôt ».
    const soonPlayable = future && playableSoon(e.air_date as string, today);
    const poster = data.poster_path || m.posterPath;
    const img = episodeImage(e.still_path, m.backdropPath, 'w500', poster);
    // Vignette qui ne charge pas : repli sur le fond de la série (jamais d’image cassée, voir epStill.js).
    const bgFb = img.fallback ? '' : episodeImage('', m.backdropPath, 'w500', poster).src;
    const meta = [part ? partLabel(part) : '', e.runtime ? fmtMin(e.runtime) : '', e.air_date ? fmtDate(e.air_date) : ''].filter(Boolean).join(' · ');
    if (future && !soonPlayable) {
      const real = !isPlaceholderTitle(e.name);
      const sp = hide && !revealed.has(sk);
      return '<li class="ep is-soon' + (sp ? ' is-spoil' : '') + '" data-ep="' + n + ':' + e.episode_number + '">' +
        '<div class="ep-main" role="group"' + (isTv() ? ' tabindex="0"' : '') + ' aria-label="' + esc(t('{name}, saison {n}, épisode {episode_number}, {air_date}', { name: m.name, n, episode_number: e.episode_number, air_date: countdownText(e.air_date) })) + '">' +
        soonInnerHTML({ airDate: e.air_date, season: n, episode: e.episode_number, epTitle: e.name, still: e.still_path, backdrop: m.backdropPath, poster: data.poster_path || m.posterPath, logo: m.logo, name: m.name }) +
        '<span class="ep-title">' + esc(code + (real ? ' · ' + e.name : '')) + '</span>' +
        '<span class="ep-meta">' + esc(t('Le {air_date} · Bientôt', { air_date: fmtDate(e.air_date) }) + (e.runtime ? ' · ' + fmtMin(e.runtime) : '')) + '</span>' +
        ovHTML(e.overview, sp) + '</div>' + (sp ? revealBtn(sk, code) : '') + soonBell(m.key) + '</li>';
    }
    // Reprise : pastille et barre d’après la progression ; un épisode vu garde son état « vu » (pastille masquée en CSS).
    const rs = progressResume(userStore.getProgress(m.key, n, e.episode_number));
    const resumeAria = rs && !done ? t(', reprise à {label}', { label: rs.label }) : '';
    // Zéro spoiler (LAST-1735) : épisode ni vu ni entamé, résumé et vignette floutés jusqu'à « Révéler ».
    const sp = hide && !done && !rs && !revealed.has(sk);
    return '<li class="ep' + (done ? ' is-seen' : '') + (sp ? ' is-spoil' : '') + '" data-ep="' + n + ':' + e.episode_number + '"' + (soonPlayable ? ' data-air="' + esc(e.air_date) + '"' : '') + '>' +
      '<button type="button" class="ep-main" data-play aria-label="' + esc(t('Lire {code} :', { code }) + ' ' + (e.name || t('Épisode {episode_number}', { episode_number: e.episode_number })) + resumeAria) + '">' +
      '<span class="ep-still' + (img.fallback ? ' is-fb' : '') + '">' + (img.src ? '<img src="' + esc(img.src) + '" alt="" loading="lazy" decoding="async" data-still' + (bgFb ? ' data-fb="' + esc(bgFb) + '"' : '') + '>' : '') +
      '<span class="ep-num" aria-hidden="true">' + esc(code) + '</span>' +
      (rs ? resumePillHTML(rs.label) : '') +
      '<span class="ep-bar" aria-hidden="true"><span style="width:' + (done ? 100 : rs ? Math.round(rs.ratio * 100) : 0) + '%"></span></span></span>' +
      '<span class="ep-title">' + esc(code + (isPlaceholderTitle(e.name) ? '' : ' · ' + e.name)) + '</span>' +
      '<span class="ep-meta">' + esc(meta) + (soonPlayable ? ' ' + t('· déjà en ligne ?') : '') + '</span>' +
      ovHTML(e.overview, sp) + '</button>' + (sp ? revealBtn(sk, code) : '') +
      (future ? ''
        : '<button type="button" class="ep-upto" data-upto="' + n + ':' + e.episode_number + '" aria-label="' + esc(t('Marquer comme vu jusqu’à {code}', { code })) + '">' + t('Vu jusqu’ici') + '</button>' +
          '<button type="button" class="ep-seen" data-seen="' + esc(sk) + '" aria-pressed="' + done + '" aria-label="' + esc((done ? t('Marquer comme non vu :') + ' ' : t('Marquer comme vu :') + ' ') + code) + '">' + ICON.check + '</button>' +
          episodeDownloadHTML(m, n, e.episode_number, isPlaceholderTitle(e.name) ? '' : e.name)) +
      '</li>';
  }).join('');
  state.seasonEps = { n, eps };
  setFicheSeason(m, n, eps);
  fillers.then((kinds) => { if (token === state.token) markFillers(list, n, kinds); });
  hydrateDownloads(list);
  setSeasonDownload(airedSeasonTargets(m, n, eps, today));
  refreshWatchedUI();
  markNext(m);
  preloadNextEpisode(m, n, eps, today);
  fillDubs(m, n, eps, token);
  // Saison de l’épisode à regarder : la carte (en cours, sinon prochain non vu, sinon dernier diffusé) est centrée, sans animation.
  const at = inProgressRef(m.key) || nextToWatch(m);
  const target = at && at.s === n ? focusEpisode(eps, { today, isSeen: (ep) => userStore.isWatched(m.key, n, ep), inProgress: (ep) => hasResume(m.key, n, ep) }) : null;
  // Épisode visé par l'adresse (carte des suivis, lien) : prioritaire, mis en évidence et amené à l'écran.
  const wanted = wantEp != null ? list.querySelector('.ep[data-ep="' + n + ':' + wantEp + '"]') : null;
  const card = wanted || (target != null ? list.querySelector('.ep[data-ep="' + n + ':' + target + '"]') : null);
  if (card) scrollToCard(list, card); else list.scrollLeft = 0;
  if (wanted) {
    wanted.classList.add('is-target');
    list.scrollIntoView({ block: 'center' });
    // Épisode lisible : son bouton ; carte « Bientôt » (sans bouton) : la cloche, seul élément focalisable.
    const btn = wanted.querySelector<HTMLElement>(isTv() ? '.ep-main' : 'button.ep-main') || wanted.querySelector<HTMLElement>('.soon-bell');
    if (btn) btn.focus({ preventScroll: true });
  }
}
