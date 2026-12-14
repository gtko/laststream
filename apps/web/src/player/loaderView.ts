/*
 * Écran de chargement du lecteur (« Pendant que ça charge ») : à gauche de quoi lire (logo, épisode, Précédemment / résumé, casting),
 * en bas à droite l'état en une barre de 4 segments (sources → choix → lien → première image) et les boutons. Sans rien à lire,
 * le tout reste centré. Rendu seul : ui.ts lui délègue, la session fournit les données (loaderExtra, loadContext.ts).
 */
// Styles du chargeur : chargés avec le lecteur, hors du démarrage (budget). Toutes leurs règles sont sous .lp.
import '../styles/player-loading.css';
import { escapeHtml as esc } from '../data/format';
import { t as tr } from '../i18n';
import type { LoadContext } from './loadContext';
import type { LoadingExtra } from './uiTypes';

const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>';

/** Gabarit du chargeur, inséré par le squelette du lecteur (ui.ts). */
export function loaderHTML(): string {
  return '<div class="lp-loading" role="status"><div class="lp-load-bg"></div>' +
    '<div class="lp-load-info"><div class="lp-load-logo"></div><p class="lp-load-ep"></p>' +
      '<div class="lp-load-ctx" hidden><p class="lp-load-k"></p><p class="lp-load-txt"></p></div>' +
      '<div class="lp-load-cast" hidden><p class="lp-load-k">' + tr('Avec') + '</p><ul class="lp-load-people"></ul></div></div>' +
    '<div class="lp-load-in">' +
      '<div class="lp-lring" aria-hidden="true"><svg viewBox="0 0 64 64"><circle class="lp-lring-bg" cx="32" cy="32" r="28"/><circle class="lp-lring-fg" cx="32" cy="32" r="28" stroke-dasharray="175.9" stroke-dashoffset="132"/></svg></div>' +
      '<div class="lp-load-head"><p class="lp-load-msg"></p><p class="lp-load-src"></p></div><ol class="lp-steps"></ol>' +
      '<button type="button" class="btn btn-primary lp-self" data-act="choose-myself" hidden>' + tr('Choisir moi-même') + '</button>' +
      '<button type="button" class="btn btn-ghost lp-cancel" data-act="close">' + tr('Annuler') + '</button></div></div>';
}

const pick = <T extends HTMLElement = HTMLElement>(el: HTMLElement, s: string): T => el.querySelector(s) as T;

/** Remplit le chargeur (titre, message, étapes…). `extra` : { logo, backdrop, episode, source, steps, step, cancel, slow }. */
export function renderLoading(el: HTMLElement, title: string | null | undefined, msg: string | null | undefined, extra?: LoadingExtra): void {
  const e = (extra || {}) as Required<LoadingExtra>;
  // Le titre en texte est déjà dans la barre haute : le chargeur n'affiche que le logo, s'il y en a un.
  pick(el, '.lp-load-logo').innerHTML = e.logo ? '<img src="' + esc(e.logo) + '" alt="' + esc(title || '') + '">' : ''; // eslint-disable-line laststream/no-html-sink -- adresse et titre échappés par esc()
  pick(el, '.lp-load-ep').textContent = e.episode || '';
  pick(el, '.lp-load-msg').textContent = msg || '';
  pick(el, '.lp-load-src').textContent = e.source || '';
  pick(el, '.lp-load-bg').style.backgroundImage = e.backdrop ? 'url("' + e.backdrop + '")' : '';
  const steps = e.steps || [];
  const list = pick(el, '.lp-steps');
  list.style.setProperty('--n', String(Math.max(1, steps.length)));
  list.innerHTML = steps.map((s, i) => '<li class="' + (i < e.step ? 'is-done' : i === e.step ? 'is-active' : '') + '">' + (i < e.step ? CHECK : '<i></i>') + '<span>' + esc(s) + '</span></li>').join(''); // eslint-disable-line laststream/no-html-sink -- étapes échappées par esc()
  el.classList.toggle('is-det', steps.length > 0);
  pick(el, '.lp-lring-fg').style.strokeDashoffset = String(steps.length ? 175.9 * (1 - (e.step + 0.6) / steps.length) : 132);
  pick(el, '.lp-cancel').hidden = !e.cancel;
  pick(el, '.lp-self').hidden = !e.slow;
}

/** Bloc à lire (Précédemment, résumé, casting) ; null le retire et le chargeur reprend sa forme centrée. */
export function renderLoadContext(el: HTMLElement, ctx: LoadContext | null): void {
  const box = pick(el, '.lp-load-ctx');
  const cast = pick(el, '.lp-load-cast');
  box.hidden = !ctx || !ctx.text;
  cast.hidden = !ctx || !ctx.people.length;
  el.classList.toggle('has-ctx', !!ctx);
  if (!ctx) return;
  pick(box, '.lp-load-k').textContent = ctx.label;
  pick(box, '.lp-load-txt').textContent = ctx.text;
  pick(cast, '.lp-load-people').innerHTML = ctx.people.map((p) => '<li><img src="' + esc(p.img) + '" alt="" loading="lazy"><span class="lp-load-pn">' + esc(p.name) + '</span>' + (p.role ? '<span class="lp-load-pr">' + esc(p.role) + '</span>' : '') + '</li>').join(''); // eslint-disable-line laststream/no-html-sink -- noms et adresses échappés par esc()
}
