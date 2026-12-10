/* Page « Carte du goût » (#/gout, LAST-1695) : genres aimés du profil actif, genres évités, et genres voisins à explorer
 * pour sortir de sa bulle, avec une rangée de titres bien notés du genre choisi. Module chargé à la demande.
 * Calcul local (data/taste.ts) : notes, titres vus et « Ma liste » ; genres TMDB de chaque titre gardés 30 jours.
 * Profil enfant : page absente (le routeur refuse la route). */
import '../styles/taste.css';
import { isKidProfile } from '../data/auth';
import { tmdb, type Json } from '../data/lt';
import { computeTaste, genreOf, ratingWeight } from '../data/taste';
import { userStore } from '../data/userStore';
import { register, toItem } from './catalog';
import { detailEl } from './dom.js';
import { teardownFiche } from './fiche.js';
import { topBar } from './fragments.js';
import { state } from './state.js';
import { observeTiles, posterCard } from './tiles';
import { esc } from './util';
import { t } from '../i18n';
import type { TasteMap } from '../data/taste';

/** Genres TMDB gardés par titre (clé `type:id`), avec la date de lecture. */
type CachedGenres = Record<string, { at: number; g: number[] }>;
/** Titre qui dit quelque chose du goût, avec son poids. */
interface TasteTitle { key: string; type: string; id: number; weight: number }
/** Position en % du carré de la carte. */
type Pos = { x: number; y: number };
type Tile = Parameters<typeof posterCard>[0];
const root = detailEl as HTMLElement;

const CACHE_KEY = 'laststream.taste.genres';
const CACHE_TTL = 30 * 24 * 3600e3;
/** Titres dont on lit les genres (les plus marquants d'abord), et appels TMDB simultanés. */
const MAX_TITLES = 80;
const CONCURRENCY = 6;

let runId = 0;
/** Genre choisi pour la rangée « À explorer ». */
let picked = '';
let lastMap: TasteMap | null = null;

const storage = () => {
  try { return globalThis.localStorage; } catch { return undefined; }
};

function readCache(): CachedGenres {
  try {
    const raw = storage()?.getItem(CACHE_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === 'object' ? obj : {};
  } catch { return {}; }
}

function writeCache(cache: CachedGenres) {
  try { storage()?.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { /* stockage plein : relu au prochain passage */ }
}

/** Titres qui disent quelque chose du goût, avec leur poids : notes, titres vus (les plus récents), « Ma liste ». */
function collectTitles() {
  const byKey = new Map<string, TasteTitle>();
  const add = (type: string, id: unknown, weight: number) => {
    if ((type !== 'movie' && type !== 'tv') || !Number.isFinite(Number(id))) return;
    const key = type + ':' + id;
    const cur = byKey.get(key);
    if (cur) cur.weight += weight;
    else byKey.set(key, { key, type, id: Number(id), weight });
  };
  userStore.getRatings().forEach((r) => add(r.type, r.id, ratingWeight(r.rating)));
  userStore.watchedTitles().filter((w) => w.watched > 0).sort((a, b) => b.lastWatchedAt - a.lastWatchedAt).slice(0, 60)
    .forEach((w) => add(w.type, w.id, 1));
  userStore.getLibrary().forEach((e) => add(e.type, e.id, 0.5));
  return [...byKey.values()].sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)).slice(0, MAX_TITLES);
}

/** Genres TMDB des titres absents du cache (au plus CONCURRENCY appels à la fois). Un échec laisse le titre de côté. */
async function fetchGenres(missing: TasteTitle[], cache: CachedGenres) {
  let next = 0;
  const worker = async () => {
    while (next < missing.length) {
      const it = missing[next++] as TasteTitle;
      try {
        const raw = await tmdb(it.type + '/' + it.id);
        cache[it.key] = { at: Date.now(), g: (raw.genres || []).map((g: { id: number }) => g.id).filter((n: number) => Number.isInteger(n)) };
      } catch { /* titre ignoré cette fois */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, missing.length) }, worker));
}

/** Ouvre la carte du goût du profil actif. */
export function showTaste() {
  if (isKidProfile()) return undefined;
  teardownFiche();
  state.kind = 'taste';
  picked = '';
  lastMap = null;
  document.title = t('Carte du goût · Laststream');
  const who = userStore.currentProfile().name || '';
  // eslint-disable-next-line laststream/no-html-sink -- nom du profil passé par esc(), le reste est littéral
  root.innerHTML = topBar(false) +
    '<article class="svc-page taste-page" aria-labelledby="taste-title">' +
    '<header class="taste-head"><p class="svc-eyebrow">' + esc(who ? t('Profil · {who}', { who }) : t('Profil')) + '</p>' +
    '<h1 class="taste-title" id="taste-title" tabindex="-1">' + t('Ta carte du goût') + '</h1>' +
    '<p class="taste-intro">' + t('Les genres que tu aimes, ceux que tu évites, et les genres voisins à essayer pour sortir de ta bulle. Calculée à partir de tes notes, de ce que tu as vu et de « Ma liste ».') + '</p></header>' +
    '<div class="taste-body" id="taste-body" aria-live="polite"><p class="row-msg">' + t('Calcul de ta carte…') + '</p></div></article>';
  root.querySelector<HTMLElement>('#taste-title')?.focus({ preventScroll: true });
  return refresh();
}

async function refresh() {
  const mine = ++runId;
  const titles = collectTitles();
  const cache = readCache();
  const now = Date.now();
  const missing = titles.filter((it) => !(cache[it.key] && now - (cache[it.key] as CachedGenres[string]).at < CACHE_TTL));
  if (missing.length) {
    await fetchGenres(missing, cache);
    if (mine !== runId) return;
    writeCache(cache);
  }
  const signals = titles.filter((it) => cache[it.key]).map((it) => ({ genres: (cache[it.key] as CachedGenres[string]).g, weight: it.weight }));
  lastMap = computeTaste(signals);
  if (!picked) picked = (lastMap.nearby[0] || lastMap.liked[0] || { key: '' }).key || '';
  paint();
}

function paint() {
  const body = root.querySelector<HTMLElement>('#taste-body');
  if (!body || state.kind !== 'taste' || !lastMap) return;
  const map = lastMap;
  if (!map.liked.length) {
    body.innerHTML = '<div class="taste-empty"><p class="taste-empty-t">' + t('Pas encore assez d’indices') + '</p>' +
      '<p>' + t('Note quelques films ou séries, ou marque-les comme vus : ta carte du goût se dessinera ici.') + '</p>' +
      '<a class="btn btn-ghost" href="#/" data-go>' + t('Retour à l’accueil') + '</a></div>';
    return;
  }
  // eslint-disable-next-line laststream/no-html-sink -- libellés de genres fixes et nombres, passés par esc() dans mapHTML et sideHTML
  body.innerHTML = '<div class="taste-layout">' + mapHTML(map) + sideHTML(map) + '</div>' +
    '<section class="row-section taste-explore" id="taste-explore" aria-labelledby="taste-explore-h"></section>';
  void renderExplore();
}

/** Position (en % du carré) d'un point à l'angle `a` (radians, 0 = en haut) et au rayon `r` (% de la demi-largeur). */
const at = (a: number, r: number): Pos => ({ x: 50 + Math.sin(a) * r, y: 50 - Math.cos(a) * r });
const pct = (n: number) => n.toFixed(2) + '%';

function mapHTML(map: TasteMap) {
  const n = map.liked.length;
  const angleOf = new Map<string, number>();
  const lines: string[] = [];
  const nodes: string[] = [];
  map.liked.forEach((e, i) => {
    const a = (i / n) * Math.PI * 2;
    angleOf.set(e.key, a);
    const p = at(a, 27);
    const size = 15 + Math.round(Math.sqrt(e.share) * 22); // 15 à ~37 % de la largeur
    lines.push('<line x1="50" y1="50" x2="' + p.x.toFixed(2) + '" y2="' + p.y.toFixed(2) + '" class="tl-like" style="stroke-width:' + (0.3 + e.share * 2.2).toFixed(2) + '"/>');
    nodes.push(bubble(e.key, e.label, p, size, 'is-liked', t('{genre}, {share} % de ton goût', { genre: e.label, share: Math.round(e.share * 100) }), Math.round(e.share * 100) + ' %'));
  });
  const used = new Map<string, number>();
  map.nearby.forEach((nb) => {
    const k = used.get(nb.from) || 0;
    used.set(nb.from, k + 1);
    const a = (angleOf.get(nb.from) || 0) + (k % 2 ? -1 : 1) * (0.32 + Math.floor(k / 2) * 0.3) * (n > 1 ? 1 : 2);
    const p = at(a, 43);
    const from = at(angleOf.get(nb.from) || 0, 27);
    lines.push('<line x1="' + from.x.toFixed(2) + '" y1="' + from.y.toFixed(2) + '" x2="' + p.x.toFixed(2) + '" y2="' + p.y.toFixed(2) + '" class="tl-near"/>');
    const fromLabel = genreOf(nb.from)?.label || nb.from;
    nodes.push(bubble(nb.key, nb.label, p, 15, 'is-near', t('{genre}, à explorer : voisin de {from}', { genre: nb.label, from: fromLabel }), t('à explorer')));
  });
  return '<div class="taste-map" role="group" aria-label="' + t('Carte du goût') + '">' +
    '<svg class="taste-lines" viewBox="0 0 100 100" aria-hidden="true" preserveAspectRatio="none">' + lines.join('') + '</svg>' +
    '<span class="taste-me" aria-hidden="true">' + esc(t('Toi')) + '</span>' + nodes.join('') + '</div>';
}

function bubble(...[key, label, p, size, cls, aria, sub]: [key: string, label: string, p: Pos, size: number, cls: string, aria: string, sub: string]) {
  return '<button type="button" class="taste-node ' + cls + (key === picked ? ' is-picked' : '') + '" data-taste="' + esc(key) + '" aria-pressed="' + String(key === picked) + '"' +
    ' aria-label="' + esc(aria) + '" style="left:' + pct(p.x) + ';top:' + pct(p.y) + ';width:' + size + '%">' +
    '<span class="tn-label">' + esc(label) + '</span><span class="tn-sub" aria-hidden="true">' + esc(sub) + '</span></button>';
}

function sideHTML(map: TasteMap) {
  const list = <T>(items: T[], fmt: (x: T) => string) => '<ul class="taste-list">' + items.map(fmt).join('') + '</ul>';
  const liked = list(map.liked, (e) => '<li><span class="tl-bar" style="--w:' + Math.round(e.share * 100) + '%"></span><span class="tl-name">' + esc(e.label) + '</span><span class="tl-v">' + Math.round(e.share * 100) + ' %</span></li>');
  const near = map.nearby.length
    ? list(map.nearby, (nb) => '<li><button type="button" class="link-btn" data-taste="' + esc(nb.key) + '">' + esc(nb.label) + '</button><span class="tl-from">' + esc(t('voisin de {from}', { from: genreOf(nb.from)?.label || nb.from })) + '</span></li>')
    : '<p class="taste-note">' + t('Tu explores déjà tous les genres voisins.') + '</p>';
  const avoided = map.avoided.length
    ? '<h2>' + t('Tu évites plutôt') + '</h2><p class="taste-note">' + esc(map.avoided.map((e) => e.label).join(', ')) + '</p>' : '';
  return '<div class="taste-side"><h2>' + t('Tes genres') + '</h2>' + liked +
    '<h2>' + t('Pour sortir de ta bulle') + '</h2>' + near + avoided +
    '<p class="taste-foot">' + esc(t('D’après {n} titres notés, vus ou dans ta liste.', { n: map.titles })) + '</p></div>';
}

/** Titres déjà connus du profil (notés, vus, en liste) : jamais proposés dans « À explorer ». */
function knownKeys() {
  const out = new Set<string>();
  userStore.getRatings().forEach((r) => out.add(r.type + ':' + r.id));
  userStore.getLibrary().forEach((e) => out.add(e.type + ':' + e.id));
  userStore.watchedTitles().forEach((w) => out.add(w.key));
  return out;
}

/** Rangée de titres bien notés du genre choisi (films, puis séries quand TMDB a ce genre), à la demande. */
async function renderExplore() {
  const box = root.querySelector<HTMLElement>('#taste-explore');
  const g = genreOf(picked);
  if (!box || !g) return;
  const mine = runId;
  const near = lastMap && lastMap.nearby.find((nb) => nb.key === g.key);
  const why = near ? t('Voisin de {from}, que tu aimes', { from: genreOf(near.from)?.label || near.from }) : t('Un de tes genres préférés');
  // eslint-disable-next-line laststream/no-html-sink -- libellés de genres passés par esc()
  box.innerHTML = '<h2 class="row-title" id="taste-explore-h">' + esc(t('À explorer : {genre}', { genre: g.label })) + '</h2>' +
    '<p class="taste-note">' + esc(why) + '</p><div class="row"><span class="sk sk-card"></span><span class="sk sk-card"></span><span class="sk sk-card"></span></div>';
  const ask = (type: string, id: number | null): Promise<Tile[]> => (id === null ? Promise.resolve([]) : tmdb('discover/' + type, {
    with_genres: String(id), sort_by: 'vote_average.desc', 'vote_count.gte': type === 'tv' ? '300' : '800',
  }).then((j) => (j.results || []).filter((r: Json) => r.poster_path).map((r: Json) => register(toItem(r, type)))).catch(() => []));
  const [movies, shows] = await Promise.all([ask('movie', g.movie), ask('tv', g.tv)]);
  if (mine !== runId || picked !== g.key || state.kind !== 'taste') return;
  const known = knownKeys();
  const items: Tile[] = [];
  for (let i = 0; i < Math.max(movies.length, shows.length) && items.length < 20; i++) {
    [movies[i], shows[i]].forEach((it) => { if (it && !known.has(it.key) && items.length < 20) items.push(it); });
  }
  const list = box.querySelector<HTMLElement>('.row');
  if (!list) return;
  if (!items.length) { list.outerHTML = '<p class="row-msg">' + t('Aucun titre à proposer pour ce genre pour le moment.') + '</p>'; return; }
  // eslint-disable-next-line laststream/no-html-sink -- posterCard échappe les données TMDB
  list.innerHTML = items.map((it) => posterCard(it, { why })).join('');
  observeTiles(list);
}

root.addEventListener('click', (e) => {
  const b = e.target instanceof Element && e.target.closest<HTMLElement>('[data-taste]');
  if (!b || state.kind !== 'taste') return;
  e.preventDefault();
  picked = b.dataset.taste as string;
  root.querySelectorAll<HTMLElement>('.taste-node').forEach((n) => {
    const on = n.dataset.taste === picked;
    n.classList.toggle('is-picked', on);
    n.setAttribute('aria-pressed', String(on));
  });
  void renderExplore();
  root.querySelector('#taste-explore')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});
