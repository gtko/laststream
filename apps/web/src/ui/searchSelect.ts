/* Liste déroulante avec recherche (pays et langue des chaînes TV) : un bouton comme un <select>, qui ouvre une fenêtre
 * avec un champ de recherche (sans accents) et la liste filtrée. La valeur vit dans un champ caché `name`, qui émet
 * `change` (bulle) au choix : les formulaires existants le lisent comme un <select>. Bouton fermé : navigation à la
 * télécommande inchangée (data-nav) ; ouvert : flèches, Début/Fin, Entrée, Échap. Événements délégués une seule fois. */
import { esc } from './util';
import { t as tr } from '../i18n';
import '../styles/search-select.css';

export type SsOption = { id: string; label: string; count?: number };
type Root = HTMLElement;

const CHEV = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 6l4.5 4.5L12.5 6"/></svg>';
const CHECK = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8"/></svg>';

/** Texte comparable : minuscules, sans accents ni ponctuation superflue. */
export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Options qui contiennent chaque mot tapé (libellé ou code) ; celles qui commencent par la recherche d'abord. */
export function filterOptions(list: SsOption[], query: string): SsOption[] {
  const q = fold(query);
  if (!q) return list;
  const words = q.split(/\s+/);
  const hits = list.filter((o) => { const h = fold(o.label + ' ' + o.id); return words.every((w) => h.includes(w)); });
  const starts = (o: SsOption) => (fold(o.label).startsWith(q) || fold(o.id) === q ? 0 : 1);
  return hits.map((o, i) => ({ o, i })).sort((a, b) => starts(a.o) - starts(b.o) || a.i - b.i).map((x) => x.o);
}

const optText = (o: SsOption) => o.label + (o.count ? ' (' + o.count + ')' : '');

/** État par racine : options, ouverture, filtre et option active. */
type SsState = { options: SsOption[]; allLabel: string; open: boolean; shown: SsOption[]; active: number };
const states = new WeakMap<Root, SsState>();

/**
 * Champ complet. `name` : nom du champ caché, `label` : libellé visible, `options` sans l'entrée « tous » (`allLabel`,
 * valeur vide), `value` : valeur actuelle, `same` : comparaison des valeurs (insensible à la casse par défaut).
 */
export function searchSelectHTML(...[name, label, options, value, allLabel, same]: [
  name: string, label: string, options: SsOption[], value: string, allLabel: string, same?: (a: string, b: string) => boolean,
]) {
  const eq = same || ((a: string, b: string) => a.toLowerCase() === b.toLowerCase());
  const cur = options.find((o) => eq(o.id, value || ''));
  const id = 'sel-' + name;
  const data = esc(JSON.stringify({ options, allLabel }));
  return '<div class="tv-field sel" data-sel="' + data + '"><span class="sel-label" id="' + id + '-l">' + esc(label) + '</span>' +
    '<input type="hidden" name="' + esc(name) + '" value="' + esc(cur ? cur.id : '') + '" data-sel-value>' +
    '<button type="button" class="sel-trig" data-sel-trig aria-haspopup="listbox" aria-expanded="false" aria-labelledby="' + id + '-l ' + id + '-v">' +
    '<span class="sel-val" id="' + id + '-v">' + esc(cur ? optText(cur) : allLabel) + '</span>' + CHEV + '</button>' +
    '<div class="sel-pop" data-sel-pop hidden><input class="sel-q" type="search" data-sel-q role="combobox" aria-expanded="true" aria-controls="' + id + '-lb" aria-autocomplete="list" ' +
    'aria-label="' + esc(tr('Rechercher')) + ' : ' + esc(label) + '" placeholder="' + esc(tr('Rechercher')) + '…" autocomplete="off" spellcheck="false">' +
    '<ul class="sel-list" id="' + id + '-lb" role="listbox" aria-labelledby="' + id + '-l"></ul><p class="sel-empty" role="status" hidden></p></div></div>';
}

function st(root: Root): SsState {
  let s = states.get(root);
  if (!s) {
    let raw: { options?: SsOption[]; allLabel?: string } = {};
    try { raw = JSON.parse(root.dataset.sel || '{}'); } catch (_) { raw = {}; }
    s = { options: raw.options || [], allLabel: raw.allLabel || '', open: false, shown: [], active: 0 };
    states.set(root, s);
  }
  return s;
}

const el = <T extends HTMLElement = HTMLElement>(root: Root, sel: string) => root.querySelector(sel) as T;

function paintList(root: Root) {
  const s = st(root);
  const q = el<HTMLInputElement>(root, '[data-sel-q]').value;
  const all: SsOption = { id: '', label: s.allLabel };
  s.shown = q.trim() ? filterOptions(s.options, q) : [all].concat(s.options);
  if (s.active >= s.shown.length) s.active = 0;
  const cur = el<HTMLInputElement>(root, '[data-sel-value]').value;
  const lb = el(root, '.sel-list');
  lb.innerHTML = s.shown.map((o, i) => { // eslint-disable-line laststream/no-html-sink -- textes échappés par esc()
    const sel = o.id.toLowerCase() === cur.toLowerCase();
    return '<li class="sel-opt' + (sel ? ' is-cur' : '') + '" id="' + lb.id + '-o' + i + '" role="option" aria-selected="' + sel + '" data-sel-opt="' + i + '">' +
      '<span class="sel-check" aria-hidden="true">' + (sel ? CHECK : '') + '</span><span class="sel-name">' + esc(o.label) + '</span>' +
      (o.count ? '<span class="sel-count">' + o.count + '</span>' : '') + '</li>';
  }).join('');
  const empty = el(root, '.sel-empty');
  empty.hidden = s.shown.length > 0;
  empty.textContent = empty.hidden ? '' : tr('Aucun résultat pour « {q} »', { q: q.trim() });
  setActive(root, s.active, true);
}

function setActive(root: Root, i: number, scroll: boolean) {
  const s = st(root);
  s.active = i;
  root.querySelectorAll('.sel-opt.is-act').forEach((o) => o.classList.remove('is-act'));
  const lb = el(root, '.sel-list');
  const opt = lb.querySelector<HTMLElement>('#' + lb.id + '-o' + i);
  const q = el(root, '[data-sel-q]');
  if (!opt) { q.removeAttribute('aria-activedescendant'); return; }
  opt.classList.add('is-act');
  q.setAttribute('aria-activedescendant', opt.id);
  if (!scroll) return;
  const top = opt.offsetTop;
  if (top < lb.scrollTop) lb.scrollTop = top;
  else if (top + opt.offsetHeight > lb.scrollTop + lb.clientHeight) lb.scrollTop = top + opt.offsetHeight - lb.clientHeight;
}

export function openSelect(root: Root) {
  const s = st(root);
  if (s.open) return;
  document.querySelectorAll<Root>('[data-sel].is-open').forEach((r) => { if (r !== root) closeSelect(r, false); });
  s.open = true;
  root.classList.add('is-open');
  el(root, '[data-sel-trig]').setAttribute('aria-expanded', 'true');
  el(root, '[data-sel-pop]').hidden = false;
  const q = el<HTMLInputElement>(root, '[data-sel-q]');
  q.value = '';
  const cur = el<HTMLInputElement>(root, '[data-sel-value]').value.toLowerCase();
  s.active = Math.max(0, [{ id: '' } as SsOption].concat(s.options).findIndex((o) => o.id.toLowerCase() === cur));
  paintList(root);
  q.focus({ preventScroll: true });
}

export function closeSelect(root: Root, refocus: boolean) {
  const s = st(root);
  if (!s.open) return;
  s.open = false;
  root.classList.remove('is-open');
  el(root, '[data-sel-trig]').setAttribute('aria-expanded', 'false');
  el(root, '[data-sel-pop]').hidden = true;
  if (refocus) el(root, '[data-sel-trig]').focus({ preventScroll: true });
}

function choose(root: Root, o: SsOption | undefined) {
  if (!o) return;
  const hidden = el<HTMLInputElement>(root, '[data-sel-value]');
  const changed = hidden.value !== o.id;
  hidden.value = o.id;
  el(root, '.sel-val').textContent = o.id ? optText(o) : st(root).allLabel;
  closeSelect(root, true);
  if (changed) hidden.dispatchEvent(new Event('change', { bubbles: true }));
}

const rootOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<Root>('[data-sel]') : null);

document.addEventListener('click', (e) => {
  const root = rootOf(e.target);
  if (!root || !(e.target instanceof Element)) return;
  const opt = e.target.closest<HTMLElement>('[data-sel-opt]');
  if (opt) { choose(root, st(root).shown[Number(opt.dataset.selOpt)]); return; }
  if (e.target.closest('[data-sel-trig]')) { if (st(root).open) closeSelect(root, true); else openSelect(root); }
});

document.addEventListener('input', (e) => {
  const root = rootOf(e.target);
  if (!root || !(e.target instanceof HTMLInputElement) || e.target.dataset.selQ === undefined) return;
  // La recherche ne doit pas déclencher le filtre « Recherche » du formulaire parent.
  e.stopPropagation();
  st(root).active = 0;
  paintList(root);
}, true);

/** Touches avec la liste ouverte : flèches, Début/Fin (recherche vide), Entrée, Échap et Tab. */
function openKey(root: Root, e: KeyboardEvent) {
  const s = st(root);
  const n = s.shown.length;
  const k = e.key;
  if (k === 'Escape' || k === 'Tab') {
    if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); }
    closeSelect(root, k === 'Escape');
    return;
  }
  const step = k === 'ArrowDown' ? 1 : k === 'ArrowUp' ? -1 : 0;
  if (step) {
    e.preventDefault(); e.stopPropagation();
    if (n) setActive(root, (s.active + step + n) % n, true);
    return;
  }
  const edge = (k === 'Home' || k === 'End') && n > 0 && !(e.target as HTMLInputElement).value;
  if (edge) { e.preventDefault(); setActive(root, k === 'Home' ? 0 : n - 1, true); return; }
  if (k === 'Enter') { e.preventDefault(); e.stopPropagation(); choose(root, s.shown[s.active]); }
}

document.addEventListener('keydown', (e) => {
  const root = rootOf(e.target);
  if (!root) return;
  if (st(root).open) { openKey(root, e); return; }
  // Bouton fermé : Entrée/Espace font le clic (natif) ; Alt+Bas ouvre aussi la liste, comme un <select>.
  if (e.key === 'ArrowDown' && e.altKey) { e.preventDefault(); openSelect(root); }
}, true);

document.addEventListener('pointerdown', (e) => {
  document.querySelectorAll<Root>('[data-sel].is-open').forEach((root) => {
    if (!(e.target instanceof Node) || !root.contains(e.target)) closeSelect(root, false);
  });
}, true);

// Garde le focus dans la recherche pendant un clic dans la liste.
document.addEventListener('mousedown', (e) => {
  if (e.target instanceof Element && e.target.closest('.sel-list')) e.preventDefault();
});

document.addEventListener('focusout', (e) => {
  const root = rootOf(e.target);
  if (!root || !st(root).open) return;
  setTimeout(() => {
    const a = document.activeElement;
    if (a && a !== document.body && !root.contains(a)) closeSelect(root, false);
  }, 0);
});
