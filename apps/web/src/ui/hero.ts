/* Mise en avant de l'accueil : carrousel des tendances de la semaine (fondu enchaîné, pastilles numérotées, flèches, clavier). */
import { userStore } from '../data/userStore';
import { keepVisible, onHomeChange } from '../data/homeFilters';
import { playTitle } from './ctxmenu';
import { getRegion } from '../data/prefs';
import { detailOf, getDetail } from './catalog';
import { IMG, isTvLite, REDUCE } from './constants';
import { modal } from './dom';
import { heroEmpty, infoBtn, titleEl, trailerBtn } from './fragments';
import { ICON } from './icons';
import { cancelDwell, setupPreviews, stopPreview } from './preview';
import { metaHTML, ratingList, summaryChip } from './ratings';
import { summarize, tmdbVoteFallback } from '../data/ratingSummary';
import { vibe } from '../data/lt';
import { trailersAllowed } from '../player/playerState';
import { canPlayTitle } from '../mediaServers/owned';
import { state } from './state';
import { esc, fmtNum } from './util';
import { intentTimer } from './intent';
import { heroEveningHTML, heroSocialHTML } from './heroSocial';
import { t as tr } from '../i18n';
import type { Json } from '../data/lt';

/** Titre de la mise en avant (élément de catalogue). */
type HeroItem = Json;
/** État du carrousel. */
interface HeroState { el: HTMLElement | null; items: HeroItem[]; i: number; label: (it: HeroItem) => string; timer: ReturnType<typeof setTimeout> | null; hover: boolean; focus: boolean }

export const HERO_MS = 10000;
export const HERO_MAX = 8;

const playBtn = (it: HeroItem) => {
  const resume = userStore.continueWatching().find((p) => p.key === it.key);
  const code = resume && resume.type === 'tv' && resume.season != null ? ' S' + resume.season + ' · É' + resume.episode : '';
  return '<button type="button" class="btn btn-primary" data-heroplay="' + esc(it.key) + '">' + ICON.play + '<span>' + (resume ? tr('Reprendre') + code : tr('Lecture')) + '</span></button>';
};

/** Note TMDB de repli (en pourcentage) quand MDBList ne fournit pas la note : même règle que la fiche (20 votes au moins). */
const tmdbFallback = (it: { vote?: string | number; votes?: number }) => tmdbVoteFallback(it.vote, it.votes);

/** Bloc des notes d'une diapositive : puce du score tout de suite (place réservée), bloc détaillé une fois les notes MDBList reçues (rateNow). */
function heroRatesHTML(it: { vote?: string; votes?: number }, d: { ratings?: import('../data/ratingSummary').SourceRatings; votes?: number }) {
  const chip = summaryChip(d.ratings, tmdbFallback({ vote: it.vote, votes: d.votes ?? it.votes }));
  return '<div class="rates-hero" role="group" aria-label="' + tr('Notes') + '">' + (chip ? '<ul class="rates">' + chip + '</ul>' : '') + '</div>';
}

/** Contenu d'une diapositive : badge, titre ou logo, méta, notes, fournisseurs, synopsis, boutons. */
export function heroContentHTML(it: HeroItem, eyebrow?: string) {
  const d = detailOf(it);
  const overview = d.overview || it.overview || '';
  return '<span class="eyebrow">' + esc(eyebrow || tr('Tendance cette semaine')) + '</span>' +
    titleEl(it, d, 'hero-title') +
    '<ul class="meta">' + metaHTML(it, d) + '</ul>' +
    (d.note ? '<p class="hero-note">' + esc(d.note) + '</p>' : '') +
    heroRatesHTML(it, d) +
    (d.providers && d.providers.length
      ? '<div class="prov-mini" aria-label="' + tr('Disponible en streaming {where}', { where: getRegion().where }) + '">' + d.providers.map((l: { logo: string; name: string }) =>
        '<img src="' + esc(l.logo) + '" alt="' + esc(l.name) + '" title="' + esc(l.name) + '" width="32" height="32">').join('') + '</div>' : '') +
    '<p class="clamp-3 hero-desc">' + esc(overview) + '</p>' +
    heroSocialHTML(it) +
    // Rien pour le lire (aucune source, ou absent de mes serveurs) : la bande-annonce devient l'action principale.
    '<div class="hero-actions">' + (canPlayTitle(it.key)
      ? playBtn(it) + heroEveningHTML(it) + trailerBtn(it, d).replace('btn btn-primary', 'btn btn-ghost')
      : trailerBtn(it, d) + heroEveningHTML(it)) + infoBtn(it) + '</div>';
}

const rankLabel = (it: HeroItem) => (it.heroRank ? tr('Tendance n°') + it.heroRank + (it.heroKind ? ' · ' + it.heroKind : ' ' + tr('cette semaine')) : tr('Tendance cette semaine'));

function slideHTML(it: HeroItem, eyebrow: string | undefined, current: boolean, first: boolean) {
  return '<div class="hero-slide' + (current ? ' is-current' : '') + '" data-slide-key="' + esc(it.key) + '"' + (current ? '' : ' inert') + '>' +
    '<div class="hero-bg" data-media="' + esc(it.key) + '">' +
    '<img src="' + esc(IMG('w1280', it.backdropPath)) + '" alt="" data-fb="' + esc(it.backdrop) + '"' + (first ? ' fetchpriority="high"' : ' loading="lazy"') + ' decoding="async"></div>' +
    '<div class="scrim" aria-hidden="true"></div>' +
    '<div class="hero-content">' + heroContentHTML(it, eyebrow) + '</div></div>';
}

/** Mise en avant d'un seul titre (profil enfant). */
export function heroA(it: HeroItem, eyebrow?: string) {
  if (!it) return heroEmpty();
  return '<section class="hero" aria-label="' + tr('À la une') + '">' + slideHTML(it, eyebrow, true, true) + '</section>';
}

/** Badge des diapositives : `eyebrow` fixe (profil enfant) ou rang dans les tendances. */
const labelOf = (eyebrow?: string) => (eyebrow ? () => eyebrow : rankLabel);

/** Carrousel des tendances (ou des titres choisis pour un enfant, badge `eyebrow`) ; un seul titre se comporte comme une mise en avant simple. */
export function heroCarousel(items: HeroItem[] | null | undefined, eyebrow?: string) {
  if (!items || !items.length) return heroEmpty();
  const label = labelOf(eyebrow);
  if (items.length === 1) return heroA(items[0], label(items[0]));
  const n = items.length;
  // Box Android TV : ne monte que 2 diapositives (courante + suivante) au lieu de 8 empilées, pour limiter la RAM image.
  const mounted = isTvLite() ? items.slice(0, 2) : items;
  return '<section class="hero hero-carousel" aria-roledescription="carrousel" aria-label="' + tr('À la une') + '" tabindex="0" data-hero>' +
    mounted.map((it, i: number) => slideHTML(it, label(it), i === 0, i === 0)).join('') +
    '<button type="button" class="hero-arrow prev" data-hero-step="-1" tabindex="-1" aria-label="' + tr('Titre précédent') + '">' + ICON.back + '</button>' +
    '<button type="button" class="hero-arrow next" data-hero-step="1" tabindex="-1" aria-label="' + tr('Titre suivant') + '">' + ICON.chev + '</button>' +
    '<div class="hero-dots" role="group" aria-label="' + tr('Choisir un titre') + '">' +
    items.map((it, i: number) => '<button type="button" class="hero-dot' + (i === 0 ? ' is-current' : '') + '" data-hero-go="' + i + '" aria-label="' + esc(tr('{name}, {v} sur {n}', { name: it.name, v: (i + 1), n })) + '"' + (i === 0 ? ' aria-current="true"' : '') + '>' + (i + 1) + '</button>').join('') +
    '</div></section>';
}

// ---------- Comportement ----------
const hero: HeroState = { el: null, items: [], i: 0, label: rankLabel, timer: null, hover: false, focus: false };

const slides = () => (hero.el ? Array.from(hero.el.querySelectorAll('.hero-slide')) : []);

/** Aperçu des vignettes ouvert (ui/tvPeek.ts) : il recouvre le bandeau, qui ne change pas de titre dessous. */
const peekOn = () => document.documentElement.classList.contains('tv-peek-on');

function paused() {
  return hero.hover || hero.focus || document.hidden || peekOn() || !!state.preview || !(modal as HTMLElement).hidden || state.inDetail || REDUCE || !trailersAllowed();
}

function schedule(ms?: number) {
  clearTimeout(hero.timer ?? undefined);
  hero.timer = null;
  if (!hero.el || REDUCE) return;
  hero.timer = setTimeout(tick, ms == null ? HERO_MS : ms);
}

function tick() {
  if (!hero.el || !hero.el.isConnected) return;
  if (paused()) { schedule(1000); return; } // la minuterie reprend dès que les conditions de pause disparaissent
  go(hero.i + 1, true);
}

/** Précharge le fond (et le logo, s'il est connu) de la diapositive suivante. */
function preloadNext() {
  const next = hero.items[(hero.i + 1) % hero.items.length];
  if (!next) return;
  [IMG('w1280', next.backdropPath), detailOf(next).logo].filter(Boolean).forEach((src) => { const im = new Image(); im.src = src; });
  getDetail(next);
}

// Notes MDBList : seulement après un survol stable de la mise en avant (500 ms), jamais à l'affichage (le quota est partagé).
const ratings = intentTimer();
/** Mise en avant simple (profil enfant) : son titre, et l'élément qui la contient pour suivre le survol. */
let single: HeroItem | null = null;
let root: Element | null = null;

/** Titre dont les notes sont demandées : la diapositive affichée, ou la mise en avant simple. */
const shownItem = () => (hero.el ? hero.items[hero.i] : single);

/** Bloc des notes de la diapositive de `it` encore affichée, ou null. */
const heroSlot = (it: { key: string }) => {
  const slide = Array.from(document.querySelectorAll<HTMLElement>('#app .hero-slide')).find((s) => s.dataset.slideKey === it.key);
  return (slide && slide.querySelector('.rates-hero')) || null;
};

/**
 * Notes MDBList de la diapositive affichée : la puce du premier affichage laisse place au même bloc que la fiche
 * (anneau du score, appréciation, avis en 3 mots, nombre de notes, « Détail »), module chargé à la demande.
 */
function rateNow(it: HeroItem) {
  if (!it) return;
  getDetail(it, { ratings: true }).then(async (d: Json) => {
    const slot = heroSlot(it);
    if (!d || !slot) return;
    const fallback = tmdbFallback(d);
    const summary = summarize(d.ratings, fallback);
    if (!summary) { slot.innerHTML = ''; return; }
    const mod = await import('./ficheScore').catch(() => null);
    const now = heroSlot(it);
    if (!mod || !now || now.querySelector('.score-sum')) return;
    const alive = () => heroSlot(it) === now;
    mod.renderScore(now, { m: it, summary, score: fmtNum(summary.score, 1), detail: ratingList(d.ratings, fallback), alive, vibe, esc });
  });
}

function armRatings() {
  ratings.arm(() => rateNow(shownItem()));
}

/** Détail TMDB du titre affiché (logo, synopsis, bande-annonce) : immédiat, sans MDBList. */
function loadDetail(it: HeroItem) {
  if (it) getDetail(it).catch(() => null);
}

/** Mise en avant simple (profil enfant) : détail TMDB tout de suite, notes MDBList au survol seulement. */
export function prepareSingle(it: HeroItem) {
  single = it || null;
  root = single ? document.querySelector('#app .hero') : null;
  loadDetail(single);
}

/** Monte la diapositive d'un titre dans le carrousel fenêtré (box Android TV : 2 diapositives au plus). */
function ensureSlideMounted(it: HeroItem, current: boolean): HTMLElement | null {
  if (!hero.el) return null;
  const existing = hero.el.querySelector<HTMLElement>('.hero-slide[data-slide-key="' + it.key.replace(/"/g, '\\"') + '"]');
  if (existing) return existing;
  const tmp = document.createElement('div');
  tmp.innerHTML = slideHTML(it, hero.label(it), current, false); // eslint-disable-line laststream/no-html-sink -- slideHTML échappé par esc()
  const node = tmp.firstElementChild as HTMLElement | null;
  const anchor = hero.el.querySelector('.hero-arrow, .hero-dots');
  if (node) hero.el.insertBefore(node, anchor);
  return node;
}

/** Ne garde en DOM que la diapositive courante et la suivante (box Android TV). */
function syncWindowedSlides(next: number) {
  if (!hero.el || !isTvLite()) return;
  const curItem = hero.items[next];
  const afterItem = hero.items[(next + 1) % hero.items.length];
  if (curItem) ensureSlideMounted(curItem, true);
  if (afterItem && afterItem !== curItem) ensureSlideMounted(afterItem, false);
  const keep = new Set([curItem?.key, afterItem?.key].filter(Boolean));
  slides().forEach((s) => {
    const key = (s as HTMLElement).dataset.slideKey;
    if (!keep.has(key)) s.remove();
  });
}

export function go(index: number, auto?: boolean | 'force') {
  const n = hero.items.length;
  if (!hero.el || n < 2) return;
  const next = ((index % n) + n) % n;
  if (next === hero.i && auto !== 'force') { schedule(); return; }
  stopPreview();
  cancelDwell();
  hero.i = next;
  syncWindowedSlides(next);
  const nextKey = hero.items[next]?.key;
  slides().forEach((s) => {
    const isCur = (s as HTMLElement).dataset.slideKey === nextKey;
    s.classList.toggle('is-current', isCur);
    if (isCur) s.removeAttribute('inert'); else s.setAttribute('inert', '');
  });
  hero.el.querySelectorAll('.hero-dot').forEach((d, k: number) => {
    d.classList.toggle('is-current', k === next);
    if (k === next) d.setAttribute('aria-current', 'true'); else d.removeAttribute('aria-current');
  });
  window.dispatchEvent(new CustomEvent('ls-tint-sync', { detail: { key: nextKey || '' } }));
  setupPreviews(); // la bande-annonce après inactivité concerne la diapositive courante
  preloadNext();
  loadDetail(hero.items[next]);
  ratings.cancel(); // notes de la diapositive précédente : inutiles désormais
  if (hero.hover) armRatings();
  schedule();
}

/** Les détails (logo, notes, bande-annonce) arrivent après le premier rendu : on met la diapositive à jour. */
/** Retire une diapositive (titre pas encore sorti dans la région). */
function dropSlide(key: string) {
  const el = hero.el as HTMLElement;
  const i = hero.items.findIndex((x) => x.key === key);
  if (i < 0 || hero.items.length < 2) return;
  const wasCurrent = i === hero.i;
  hero.items.splice(i, 1);
  el.querySelector('.hero-slide[data-slide-key="' + key.replace(/"/g, '\\"') + '"]')?.remove();
  el.querySelectorAll('.hero-dot')[i]?.remove();
  el.querySelectorAll<HTMLElement>('.hero-dot').forEach((dot, k) => { dot.textContent = String(k + 1); dot.dataset.heroGo = String(k); });
  if (hero.i > i || hero.i >= hero.items.length) hero.i = Math.max(0, hero.i - 1);
  if (wasCurrent) go(hero.i, 'force');
  else syncWindowedSlides(hero.i);
}

export function refreshSlide(key: string) {
  const s = hero.el && hero.el.querySelector('.hero-slide[data-slide-key="' + key.replace(/"/g, '\\"') + '"]');
  const it = hero.items.find((x) => x.key === key);
  if (!s || !it) return;
  if (detailOf(it).released === false) { dropSlide(key); return; }
  const content = s.querySelector('.hero-content') as HTMLElement;
  // Bouton choisi à la télécommande : il garde le focus (même rang) après le nouveau rendu.
  const focusAt = Array.from(content.querySelectorAll('button, a[href]')).indexOf(document.activeElement as Element);
  content.innerHTML = heroContentHTML(it, hero.label(it)); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc()
  if (focusAt >= 0) (content.querySelectorAll<HTMLElement>('button, a[href]')[focusAt] ?? content.querySelector<HTMLElement>('button'))?.focus();
}

/** Le lecteur plein écran se ferme : la minuterie du carrousel reprend. */
export function resumeHero() {
  if (hero.el) schedule();
}

export function stopHero() {
  clearTimeout(hero.timer ?? undefined);
  hero.timer = null;
  hero.el = null;
  hero.hover = false; // un rendu neuf sous le pointeur : la prochaine entrée doit relancer le compte à rebours
  ratings.cancel();
  single = null;
  root = null;
}

/** À appeler après chaque rendu de l'accueil (même `eyebrow` que heroCarousel). */
export function initHero(items: HeroItem[], eyebrow?: string) {
  stopHero();
  const el = document.querySelector<HTMLElement>('#app [data-hero]');
  if (!el) { prepareSingle(items && items[0]); return; } // titre unique : mise en avant simple, sans carrousel
  Object.assign(hero, { el, items, i: 0, label: labelOf(eyebrow), hover: false, focus: false });
  root = el;
  items.slice(0, 2).forEach((it: HeroItem) => { if (detailOf(it).released === false) dropSlide(it.key); });
  items.slice(2).forEach((it: HeroItem) => getDetail(it).then((d: Json) => { if (d) refreshSlide(it.key); }));
  preloadNext();
  loadDetail(hero.items[hero.i]);
  window.dispatchEvent(new CustomEvent('ls-tint-sync', { detail: { key: hero.items[hero.i]?.key || '' } }));
  schedule();
}

export const currentHeroItem = () => hero.items[hero.i] || null;

/** Retire de la mise en avant les titres devenus vus, masqués ou aux genres bannis (sans rechargement). */
export function dropHiddenSlides() {
  if (!hero.el) return;
  const visible = new Set(keepVisible(hero.items).map((x: HeroItem) => x.key));
  hero.items.filter((x) => !visible.has(x.key)).forEach((x) => dropSlide(x.key));
}
onHomeChange(dropHiddenSlides);

document.addEventListener('pointerover', (e) => {
  if (e.pointerType !== 'mouse') return;
  const inside = !!root && root.isConnected && e.target instanceof Element && root.contains(e.target);
  if (inside && !hero.hover) armRatings(); // entrée dans la mise en avant : les notes attendent 500 ms de survol stable
  if (!inside) ratings.cancel();
  hero.hover = inside;
});
document.addEventListener('mouseleave', () => { hero.hover = false; ratings.cancel(); });
document.addEventListener('focusin', (e) => { hero.focus = !!(hero.el && e.target instanceof Element && hero.el.contains(e.target)); });
document.addEventListener('focusout', (e) => {
  if (hero.el && !(e.relatedTarget instanceof Element && hero.el.contains(e.relatedTarget))) hero.focus = false;
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && hero.el) schedule(1000); });

document.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  const play0 = t && t.closest<HTMLElement>('[data-heroplay]');
  if (play0 && !(hero.el && hero.el.contains(t))) { e.preventDefault(); e.stopPropagation(); playTitle(play0.dataset.heroplay, play0, false); return; }
  if (!t || !hero.el || !hero.el.contains(t)) return;
  const play = t.closest<HTMLElement>('[data-heroplay]');
  if (play) { e.preventDefault(); e.stopPropagation(); playTitle(play.dataset.heroplay, play, false); return; }
  const step = t.closest<HTMLElement>('[data-hero-step]');
  if (step) { e.preventDefault(); e.stopPropagation(); go(hero.i + Number(step.dataset.heroStep), true); return; }
  const dot = t.closest<HTMLElement>('[data-hero-go]');
  if (dot) { e.preventDefault(); e.stopPropagation(); go(Number(dot.dataset.heroGo), true); }
}, true);

/**
 * Télécommande (mode TV) sur un bouton du bandeau : gauche / droite vont d'abord au bouton voisin (Lecture → Plus d'infos) ;
 * au bord droit, titre suivant, le focus restant sur le bouton de même rang ; au bord gauche, la touche va à la navigation
 * de la page, qui ouvre le menu (rail TV). Vrai si la touche est laissée à la navigation de la page.
 */
function tvHeroKey(t: Element, step: number): boolean {
  const btns = (s: Element | undefined) => (s ? Array.from(s.querySelectorAll<HTMLElement>('.hero-actions :is(button, a[href]):not([disabled])')) : []);
  const cur = btns(t.closest('.hero-slide') ?? undefined);
  const i = cur.indexOf(t as HTMLElement);
  if (i < 0) return false;
  if (cur[i + step] || step < 0) return true;
  go(hero.i + step, true);
  // Les boutons de la diapositive qui arrive ne deviennent focusables qu'une fois visibles (fondu) : quelques essais.
  const want = (tries: number) => {
    const next = btns(hero.el?.querySelector('.hero-slide.is-current') ?? undefined);
    const el = next[Math.min(i, next.length - 1)];
    el?.focus();
    if (el && document.activeElement !== el && tries > 0) requestAnimationFrame(() => want(tries - 1));
  };
  want(40);
  return false;
}

document.addEventListener('keydown', (e) => {
  if (!hero.el || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
  const t = e.target;
  if (!(t instanceof Element) || !hero.el.contains(t) || t.closest('input, textarea, select')) return;
  const step = e.key === 'ArrowRight' ? 1 : -1;
  if (t !== hero.el && document.documentElement.dataset.device === 'tv') {
    if (tvHeroKey(t, step)) return;
    e.preventDefault();
    return;
  }
  e.preventDefault();
  go(hero.i + step, true);
});

// Fin de la bande-annonce de la diapositive affichée (preview.js) : titre suivant, avec ou sans le son.
document.addEventListener('trailerend', (e) => {
  if (hero.el && e.target instanceof Element && hero.el.contains(e.target)) go(hero.i + 1, true);
});

// Balayage tactile.
let touchX: number | null = null;
document.addEventListener('touchstart', (e) => {
  touchX = hero.el && e.target instanceof Element && hero.el.contains(e.target) ? e.touches[0]!.clientX : null;
}, { passive: true });
document.addEventListener('touchend', (e) => {
  if (touchX == null || !hero.el) return;
  const dx = e.changedTouches[0]!.clientX - touchX;
  touchX = null;
  if (Math.abs(dx) > 50) go(hero.i + (dx < 0 ? 1 : -1), true);
}, { passive: true });
