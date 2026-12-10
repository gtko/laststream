/* Le duel (LAST-1693) : deux titres côte à côte, on choisit ; le gagnant reste et affronte un challenger proche de ce qui
 * a plu. 5 tours, puis le titre retenu et trois autres « dans la même veine ». Pile : la sélection (humeur, durée) ou les
 * titres gardés pendant un swipe. Télécommande : ◀ ▶ pour aller d'une carte à l'autre, OK pour choisir. */
import { buildDeck, chooseDuel, duelResult, startDuel } from '../data/pick';
import { GENRE_FR, IMG } from './constants.js';
import { detailEl } from './dom.js';
import { ficheHash } from './ficheRoute';
import { topBar } from './fragments.js';
import { filters } from './pickSel';
import { esc } from './util';
import { t } from '../i18n';
import type { DuelState, PickFilters, PickTitle } from '../data/pick';

type Duel = { s: DuelState; result: ReturnType<typeof duelResult> | null; fromKept: boolean; busy?: boolean };
type Side = 'left' | 'right';
const root = detailEl as HTMLElement;
const genreName = (g: number) => (GENRE_FR as Record<number, string>)[g];

const ROUNDS = 5;
const OUT_MS = 220;

/** Titres gardés pendant un swipe : prochaine pile du duel (une seule fois). */
let nextPool: PickTitle[] | null = null;
/** Duel en cours ou terminé : gardé au retour d'une fiche. */
let duel: Duel | null = null;
let live = 0;

export const setDuelPool = (list: PickTitle[]) => { nextPool = list; duel = null; };
export const resetDuel = () => { duel = null; nextPool = null; };

export function teardownDuel() { live++; }

export async function showDuel() {
  const my = ++live;
  if (!duel || (nextPool && nextPool.length >= 2)) {
    const fromKept = nextPool && nextPool.length >= 2 ? nextPool : null;
    nextPool = null;
    if (!fromKept) {
      // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
      root.innerHTML = topBar(false) + '<article class="pk-duel-page is-loading" aria-busy="true"><p class="pk-wait" role="status">' + t('On prépare le duel…') + '</p></article>';
    }
    let pool: PickTitle[] | null = fromKept;
    if (!pool) {
      try { pool = await buildDeck(filters() as PickFilters, 30); } catch (_) { pool = null; }
      if (my !== live) return;
    }
    const s = pool ? startDuel(pool, ROUNDS) : null;
    if (!s) {
      // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
      root.innerHTML = topBar(false) + '<article class="pk-duel-page"><div class="state" role="alert"><p>' + t('Pas assez de titres pour un duel avec cette sélection.') + '</p>' +
        '<div class="f-actions"><a href="#/choisir" data-go class="btn btn-primary">' + t('Changer de sélection') + '</a></div></div></article>';
      return;
    }
    duel = { s, result: null, fromKept: !!fromKept };
  }
  paint();
}

function sideHTML(it: PickTitle, side: Side) {
  const genres = it.genreIds.map(genreName).filter(Boolean).slice(0, 2);
  return '<button type="button" class="pk-duel-card" data-pk-side="' + side + '" aria-label="' + esc(t('Choisir {title}', { title: it.name })) + '">' +
    '<span class="pk-duel-img">' + (it.posterPath ? '<img src="' + esc(IMG('w500', it.posterPath)) + '" alt="" decoding="async">' : '') + '</span>' +
    '<span class="pk-duel-t">' + esc(it.name) + '</span><span class="pk-duel-m">' + esc([it.year, ...genres].filter(Boolean).join(' · ')) + '</span></button>';
}

function paint() {
  if (!duel) return;
  if (duel.result) { paintResult(); return; }
  const s = duel.s;
  const dots = Array.from({ length: s.rounds }, (_, i) => '<span class="pk-dot' + (i < s.round - 1 ? ' is-done' : i === s.round - 1 ? ' is-cur' : '') + '"></span>').join('');
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
  root.innerHTML = topBar(false) +
    '<article class="pk-duel-page" aria-labelledby="pk-duel-title"><header class="pk-sw-head"><div>' +
    '<h1 class="pk-sw-title" id="pk-duel-title" tabindex="-1">' + t('Le duel') + '</h1>' +
    '<p class="pk-sw-sub">' + esc(t('Tour {n} sur {total}', { n: s.round, total: s.rounds })) + '</p></div>' +
    '<div class="pk-dots" aria-hidden="true">' + dots + '</div></header>' +
    '<p class="pk-q">' + (s.round === 1 ? t('Lequel te tente le plus ce soir ?') : t('Et maintenant ?')) + '</p>' +
    '<div class="pk-duel" data-nav>' + sideHTML(s.left, 'left') + '<span class="pk-vs" aria-hidden="true">VS</span>' + sideHTML(s.right, 'right') + '</div>' +
    '<p class="pk-keys" aria-hidden="true">' + t('◀ ▶ pour hésiter, OK pour choisir') + '</p></article>';
  const first = root.querySelector<HTMLElement>('[data-pk-side="left"]');
  if (first) first.focus({ preventScroll: true });
}

function paintResult() {
  const { winner, also, genres } = duel!.result!;
  const why = genres.map(genreName).filter(Boolean);
  const bg = IMG('w1280', winner.backdropPath) || IMG('w780', winner.posterPath);
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
  root.innerHTML = topBar(false) +
    '<article class="pk-duel-page pk-result" aria-labelledby="pk-res-title">' +
    '<div class="pk-res-hero">' + (bg ? '<img src="' + esc(bg) + '" alt="">' : '') + '<div class="pk-res-in">' +
    '<p class="svc-eyebrow">' + t('Ton choix ce soir') + '</p><h1 class="pk-res-t" id="pk-res-title" tabindex="-1">' + esc(winner.name) + '</h1>' +
    (why.length ? '<p class="pk-res-why">' + esc(t('Ce qui a guidé ton choix : {genres}', { genres: why.join(', ') })) + '</p>' : '') +
    '<div class="f-actions" data-nav><a href="' + ficheHash(winner.type, winner.id) + '" data-go class="btn btn-primary">' + t('Ouvrir la fiche') + '</a>' +
    '<button type="button" class="btn btn-ghost" data-pk-replay>' + t('Rejouer') + '</button>' +
    '<a href="#/choisir" data-go class="btn btn-ghost">' + t('Changer de sélection') + '</a></div></div></div>' +
    (also.length ? '<section class="pk-sec"><h2 class="pk-h">' + t('Dans la même veine') + '</h2><div class="pk-minis" data-nav>' +
      also.map((x) => '<a href="' + ficheHash(x.type, x.id) + '" data-go class="pk-mini">' + (x.posterPath ? '<img src="' + esc(IMG('w185', x.posterPath)) + '" alt="" loading="lazy">' : '') +
        '<span>' + esc(x.name) + '</span></a>').join('') + '</div></section>' : '') + '</article>';
  const a = root.querySelector<HTMLElement>('.pk-result .btn-primary');
  if (a) a.focus({ preventScroll: true });
}

function choose(side: Side) {
  if (!duel || duel.result || duel.busy) return;
  duel.busy = true;
  const card = root.querySelector('[data-pk-side="' + side + '"]');
  const other = root.querySelector('[data-pk-side="' + (side === 'left' ? 'right' : 'left') + '"]');
  if (card) card.classList.add('is-win');
  if (other) other.classList.add('is-lose');
  const my = live;
  setTimeout(() => {
    if (my !== live || !duel) return;
    duel.busy = false;
    const next = chooseDuel(duel.s, side);
    if (next) duel.s = next;
    else duel.result = duelResult(duel.s, side);
    paint();
  }, OUT_MS);
}

root.addEventListener('click', (e) => {
  if (!duel || !(e.target instanceof Element) || !e.target.closest('.pk-duel-page')) return;
  const side = e.target.closest<HTMLElement>('[data-pk-side]');
  if (side) { e.preventDefault(); choose(side.dataset.pkSide as Side); return; }
  if (e.target.closest('[data-pk-replay]')) {
    e.preventDefault();
    const pool = duel.s.pool;
    duel = null;
    if (pool.length >= 2) nextPool = pool.slice().sort(() => Math.random() - 0.5);
    void showDuel();
  }
});
