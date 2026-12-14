/* Salon d'attente : sélecteur de titre de l'hôte pour lancer un vote (2 à VOTE_MAX_OPTIONS titres cherchés sur TMDB).
 * Fenêtre posée dans le salon ; Annuler, Échap (géré par le salon) ou le vote lancé la ferment et rendent le focus à « Changer de titre ». */
import { tmdb, type Json } from '../data/lt';
import { VOTE_MAX_OPTIONS } from '../party/protocol';
import { esc } from './util';
import { t as tr } from '../i18n';

export interface VoteOption { type: string; tmdbId: number; title: string }

let picker: Json = null;

export const pickerOpen = (): boolean => picker !== null;

/** Ouvre le sélecteur dans `host` avec `first` (le titre du salon) déjà choisi ; `start` lance le vote, vrai s'il est parti. */
export function openVotePicker(host: HTMLElement, first: VoteOption[], start: (options: VoteOption[]) => boolean) {
  if (picker) return;
  picker = { options: first, results: [], query: '', busy: false, seq: 0, start, host };
  const el = document.createElement('div');
  el.className = 'pl-pick';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-labelledby', 'pl-pick-t');
  el.innerHTML = '<div class="pl-pick-box"><h2 id="pl-pick-t">' + tr('Changer de titre') + '</h2>' + // eslint-disable-line laststream/no-html-sink -- gabarit échappé par esc()
    '<p class="pl-note">' + tr('Choisis 2 à {VOTE_MAX_OPTIONS} titres : le salon vote, le plus voté est lu.', { VOTE_MAX_OPTIONS }) + '</p>' +
    '<form data-pl-pick-form role="search"><label for="pl-pick-q" class="sr-only">' + tr('Chercher un film ou une série') + '</label>' +
    '<input id="pl-pick-q" type="search" placeholder="' + tr('Chercher un film ou une série…') + '" autocomplete="off"><button type="submit" class="pl-btn is-sec">' + tr('Chercher') + '</button></form>' +
    '<ul class="pl-pick-res" data-pl-pick-res aria-label="' + tr('Résultats') + '"></ul>' +
    '<div class="pl-lb">' + tr('Options du vote') + '</div><ul class="pl-pick-sel" data-pl-pick-sel></ul>' +
    '<div class="pl-pick-act"><button type="button" class="pl-btn is-sec" data-pl-pick-cancel>' + tr('Annuler') + '</button>' +
    '<button type="button" class="pl-btn is-pri" data-pl-pick-go>' + tr('Lancer le vote') + '</button></div></div>';
  el.addEventListener('click', onPickClick);
  el.addEventListener('submit', (e) => {
    e.preventDefault();
    void pickerSearch(el.querySelector('input')!.value);
  });
  host.appendChild(el);
  picker.el = el;
  paintPicker();
  el.querySelector<HTMLElement>('#pl-pick-q')!.focus();
}

/** Ferme le sélecteur ; `refocus` : le focus revient sur « Changer de titre ». */
export function closePicker(refocus = true) {
  if (!picker) return;
  const host = picker.host as HTMLElement;
  picker.el.remove();
  picker = null;
  const b = refocus ? host.querySelector<HTMLElement>('[data-pl-change]') : null;
  if (b) b.focus({ preventScroll: true });
}

function onPickClick(e: MouseEvent) {
  const t = e.target instanceof Element ? e.target : null;
  if (!t || !picker) return;
  if (t.closest('[data-pl-pick-cancel]')) { closePicker(); return; }
  const add = t.closest<HTMLElement>('[data-pl-pick-add]');
  if (add) {
    const r = picker.results[Number(add.dataset.plPickAdd)];
    if (r && picker.options.length < VOTE_MAX_OPTIONS && !picker.options.some((o: Json) => o.tmdbId === r.tmdbId && o.type === r.type)) picker.options.push({ type: r.type, tmdbId: r.tmdbId, title: r.title });
    paintPicker();
    return;
  }
  const del = t.closest<HTMLElement>('[data-pl-pick-del]');
  if (del) { picker.options.splice(Number(del.dataset.plPickDel), 1); paintPicker(); return; }
  if (t.closest('[data-pl-pick-go]')) {
    const options = picker.options.map((o: Json) => ({ type: o.type, tmdbId: o.tmdbId, title: o.title }));
    // Vote parti : la discussion s'ouvre pour le suivre, le sélecteur se ferme sans reprendre le focus.
    if (options.length >= 2 && picker.start(options)) closePicker(false);
  }
}

function paintPicker() {
  if (!picker) return;
  const res = picker.el.querySelector('[data-pl-pick-res]');
  res.innerHTML = picker.results.length // eslint-disable-line laststream/no-html-sink -- gabarit échappé par esc()
    ? picker.results.map((r: Json, i: number) => '<li><button type="button" class="pl-pick-r" data-pl-pick-add="' + i + '"' + (picker.options.length >= VOTE_MAX_OPTIONS ? ' disabled' : '') + '>' +
      '<span>' + esc(r.title) + '</span><span class="pl-tag">' + (r.type === 'series' ? tr('Série') : tr('Film')) + (r.year ? ' · ' + esc(r.year) : '') + '</span></button></li>').join('')
    : '<li class="pl-empty">' + (picker.busy ? tr('Recherche…') : picker.query ? tr('Aucun résultat.') : '') + '</li>';
  picker.el.querySelector('[data-pl-pick-sel]').innerHTML = picker.options.map((o: Json, i: number) => // eslint-disable-line laststream/no-html-sink -- gabarit échappé par esc()
    '<li><span>' + esc(o.title) + '</span><button type="button" class="pl-mini" data-pl-pick-del="' + i + '" aria-label="' + tr('Retirer {title}', { title: esc(o.title) }) + '">' + tr('Retirer') + '</button></li>').join('');
  picker.el.querySelector('[data-pl-pick-go]').disabled = picker.options.length < 2;
}

async function pickerSearch(query: string) {
  if (!picker) return;
  const q = query.trim();
  picker.query = q;
  const seq = ++picker.seq;
  if (!q) { picker.results = []; paintPicker(); return; }
  picker.busy = true;
  paintPicker();
  let rows = [];
  try {
    const out = await tmdb('search/multi', { query: q, page: 1 });
    rows = Array.isArray(out && out.results) ? out.results : [];
  } catch { rows = []; }
  if (!picker || seq !== picker.seq) return;
  picker.busy = false;
  picker.results = rows.filter((r: Json) => (r.media_type === 'movie' || r.media_type === 'tv') && Number.isInteger(r.id) && (r.title || r.name)).slice(0, 8).map((r: Json) => ({
    type: r.media_type === 'tv' ? 'series' : 'movie', tmdbId: r.id, title: String(r.title || r.name), year: String(r.release_date || r.first_air_date || '').slice(0, 4),
  }));
  paintPicker();
}
