/* Notes de 0,5 à 5 étoiles : sur la fiche (après visionnage), invite « Tu as aimé ? », menu contextuel, bibliothèque. */
import { recoSignal } from '../data/recoApi';
import { userStore } from '../data/userStore';
import { detailEl, toast } from './dom.js';
import { registerCtxItems, state } from './state.js';
import { esc, fmtNum } from './util';
import { t as tr } from '../i18n';

const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/></svg>';

/** Étoiles cliquables par demi-étoile. `value` : note actuelle (ou null). */
function starsHTML(value: number | null, key: string): string {
  let out = '<span class="stars" role="radiogroup" aria-label="' + tr('Ta note') + '" data-stars="' + esc(key) + '">';
  for (let i = 1; i <= 5; i++) {
    const v = value ?? 0;
    const fill = v >= i ? 'full' : v >= i - 0.5 ? 'half' : '';
    out += '<span class="star' + (fill ? ' is-' + fill : '') + '"><span class="star-bg">' + STAR + '</span><span class="star-fg">' + STAR + '</span>' +
      '<button type="button" class="half l" role="radio" aria-checked="' + (value === i - 0.5) + '" data-rate="' + (i - 0.5) + '" data-rkey="' + esc(key) + '" aria-label="' + (i - 0.5) + ' ' + tr('étoiles') + '"></button>' +
      '<button type="button" class="half r" role="radio" aria-checked="' + (value === i) + '" data-rate="' + i + '" data-rkey="' + esc(key) + '" aria-label="' + tr('{i} étoile', { i }) + (i > 1 ? 's' : '') + '"></button></span>';
  }
  return out + '</span>';
}

export const starsText = (v: number): string => '★'.repeat(Math.floor(v)) + (v % 1 ? '½' : '');

/** Note possible une fois le titre vu, ou entamé à 50 % au moins. */
function canRate(key: string): boolean {
  const [type] = key.split(':');
  if (type === 'movie' ? userStore.isWatched(key) : userStore.watchedEpisodes(key).length > 0) return true;
  const entry = userStore.continueWatching().find((p) => p.key === key) || userStore.getProgress(key);
  return !!entry && entry.duration > 0 && entry.position / entry.duration >= 0.5;
}

function metaOf(key: string) {
  const [type, id] = key.split(':');
  const m = state.model && state.model.key === key ? state.model : null;
  const it = state.byKey.get(key);
  return { type: type as 'movie' | 'tv', id: Number(id), title: m ? m.name : it ? it.name : '', year: m ? m.year : it ? it.year : '' };
}

/** Enregistre (ou retire, si on reclique la même note) ; affichage immédiat, retour arrière si refus. */
async function rate(key: string, value: number) {
  const cur = userStore.getRating(key);
  const next = cur === value ? null : value;
  const pending = userStore.setRating(metaOf(key), next);
  const verdict = next === null ? null : next >= 3.5 ? 'like' : next <= 2 ? 'dislike' : null;
  if (verdict) recoSignal(verdict, key, { value: next as number });
  refreshRatingUI();
  toast(next === null ? tr('Note retirée') : tr('Note enregistrée : {next}', { next: starsText(next as number) }));
  const ok = await pending;
  if (!ok) {
    refreshRatingUI();
    toast(tr('Enregistrement impossible : note annulée'));
  }
  return ok;
}

/** Zone de note de la fiche. */
/** « Ta note » et sa valeur à gauche, les étoiles à droite, sur une ligne (LAST-500). Avant visionnage : étoiles éteintes, non cliquables. */
export function ficheRateHTML(m: { key: string }): string {
  const v = userStore.getRating(m.key);
  const can = canRate(m.key);
  return '<span class="f-rate-l"><span class="f-rate-label">' + tr('Ta note') + '</span><span class="f-rate-value">' +
    (can ? (v ? fmtNum(v, 1) + ' / 5' : tr('Pas encore noté')) : tr('Après visionnage')) + '</span></span>' +
    (can ? starsHTML(v, m.key)
      : '<span class="stars is-locked" role="img" aria-label="' + tr('Note possible une fois le titre vu, ou à moitié') + '">' +
        ('<span class="star"><span class="star-bg">' + STAR + '</span></span>').repeat(5) + '</span>');
}

export function refreshRatingUI(): void {
  const m = state.model;
  const box = (detailEl as HTMLElement).querySelector('#f-rate');
  if (m && box) box.innerHTML = ficheRateHTML(m); // eslint-disable-line laststream/no-html-sink -- gabarit des étoiles, clé échappée
  document.querySelectorAll<HTMLElement>('.rate-pop [data-stars]').forEach((s) => {
    const key = s.dataset.stars as string;
    s.outerHTML = starsHTML(userStore.getRating(key), key); // eslint-disable-line laststream/no-html-sink -- gabarit des étoiles, clé échappée
  });
  document.querySelectorAll('[data-tile] .t-rating').forEach((n) => n.remove());
  paintTileRatings(document);
}

/** Petite étoile « ★ 4,5 » sur les tuiles notées de la bibliothèque. */
export function paintTileRatings(root: ParentNode): void {
  if (state.kind !== 'library') return;
  root.querySelectorAll<HTMLElement>('#lib-grid [data-tile]').forEach((el) => {
    const v = userStore.getRating(el.dataset.tile as string);
    const media = el.querySelector('.card-media');
    if (v && media && !media.querySelector('.t-rating')) media.insertAdjacentHTML('beforeend', '<span class="t-rating" aria-hidden="true">★ ' + fmtNum(v, 1) + '</span>'); // eslint-disable-line laststream/no-html-sink -- note numérique formatée
  });
}

// ---------- Invite « Tu as aimé ? » ----------
let popTimer: ReturnType<typeof setTimeout> | undefined;

function closeRatePrompt() {
  clearTimeout(popTimer);
  document.querySelectorAll('.rate-pop').forEach((n) => n.remove());
}

/** Invite de notation (fin de lecture, titre marqué comme vu, menu « Noter… »). */
export function showRatePrompt(key: string, opts?: { force?: boolean; question?: string }): void {
  const o = opts || {};
  if (!o.force && userStore.getRating(key) != null) return;
  closeRatePrompt();
  const meta = metaOf(key);
  const pop = document.createElement('div');
  pop.className = 'rate-pop glass';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', tr('Noter {title}', { title: meta.title }));
  pop.innerHTML = '<p class="rate-q">' + esc(o.question || tr('Tu as aimé ?')) + (meta.title ? ' <strong>' + esc(meta.title) + '</strong>' : '') + '</p>' + // eslint-disable-line laststream/no-html-sink -- question et titre échappés par esc
    starsHTML(userStore.getRating(key), key) + '<button type="button" class="link-btn" data-rate-close>' + tr('Plus tard') + '</button>';
  document.body.appendChild(pop);
  popTimer = setTimeout(closeRatePrompt, 14000);
}

document.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return;
  if (t.closest('[data-rate-close]')) { e.preventDefault(); closeRatePrompt(); return; }
  const b = t.closest<HTMLElement>('[data-rate][data-rkey]'); // les pastilles de vitesse du lecteur portent aussi data-rate
  if (b) {
    e.preventDefault();
    e.stopPropagation();
    rate(b.dataset.rkey as string, Number(b.dataset.rate)).then(() => { if (b.closest('.rate-pop')) setTimeout(closeRatePrompt, 900); });
  }
}, true);

// Menu contextuel : « Noter… » sur les titres.
registerCtxItems((t: { kind: string; key: string }) => {
  if (t.kind !== 'title' && t.kind !== 'show') return [];
  const v = userStore.getRating(t.key);
  return [{
    id: 'rate', label: v ? tr('Modifier ma note ({v} ★)', { v: fmtNum(v, 1) }) : tr('Noter…'), icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/></svg>',
    run: () => { if (canRate(t.key)) showRatePrompt(t.key, { force: true, question: tr('Ta note') }); else toast(tr('Regarde au moins la moitié pour pouvoir noter')); },
  }];
});
