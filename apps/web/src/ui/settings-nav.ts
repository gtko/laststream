/* Comportements du menu des Réglages : clavier (↑/↓ avec boucle, Début/Fin, tabindex itinérant), sélecteur déroulant mobile.
 * Le HTML est dans settings-ui.js (navHTML) ; le défilement vers le panneau reste à la charge de l'appelant (onPick). */

import { t as tr } from '../i18n';
const ITEMS = '.set-nav-list [data-set-cat]';
const all = (root: ParentNode, sel: string) => Array.from(root.querySelectorAll<HTMLElement>(sel));

/** Met à jour l'état visuel et accessible du menu pour la catégorie active (liste, tabindex itinérant, sélecteur mobile). */
export function syncNav(el: HTMLElement | null, id: string) {
  const root = el as HTMLElement;
  const items = all(root, ITEMS);
  items.forEach((b) => {
    const on = b.dataset.setCat === id;
    b.setAttribute('aria-current', on ? 'true' : 'false');
    b.tabIndex = on ? 0 : -1;
    const nav = b.closest('.set-nav');
    if (on && nav && nav.scrollHeight > nav.clientHeight) nav.scrollTop = b.offsetTop - (nav.clientHeight - b.offsetHeight) / 2;
  });
  const opts = all(root, '[data-set-opt]');
  opts.forEach((o) => o.setAttribute('aria-selected', o.dataset.setOpt === id ? 'true' : 'false'));
  const i = items.findIndex((b) => b.dataset.setCat === id);
  const btn = root.querySelector('[data-set-sel]');
  if (!btn || i < 0) return;
  const label = btn.querySelector('[data-sel-name]');
  const ic = btn.querySelector('[data-sel-ic]');
  const pos = btn.querySelector('[data-sel-pos]');
  const src = items[i]!;
  if (label) label.textContent = src.querySelector('.set-nav-t')!.textContent;
  if (ic) ic.innerHTML = src.querySelector('svg')!.outerHTML; // eslint-disable-line laststream/no-html-sink -- icône SVG du menu
  if (pos) pos.textContent = (i + 1) + ' ' + tr('sur {length}', { length: items.length });
}

function closeSel(root: HTMLElement, refocus: boolean) {
  const btn = root.querySelector<HTMLElement>('[data-set-sel]');
  const list = root.querySelector<HTMLElement>('.set-sel-l');
  if (!btn || !list || list.hidden) return;
  list.hidden = true;
  btn.setAttribute('aria-expanded', 'false');
  if (refocus) btn.focus();
}

function openSel(root: HTMLElement) {
  const btn = root.querySelector<HTMLElement>('[data-set-sel]');
  const list = root.querySelector<HTMLElement>('.set-sel-l');
  if (!btn || !list) return;
  list.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  const cur = list.querySelector<HTMLElement>('[aria-selected="true"]') || list.querySelector<HTMLElement>('[data-set-opt]');
  if (cur) cur.focus();
}

/** Déplace le focus dans une liste de boutons : ↑/↓ avec boucle, Début, Fin. Renvoie true si la touche est traitée. */
function moveFocus(list: HTMLElement[], key: string) {
  const i = list.indexOf(document.activeElement as HTMLElement);
  let n: number;
  if (key === 'ArrowDown') n = (i + 1) % list.length;
  else if (key === 'ArrowUp') n = (i <= 0 ? list.length : i) - 1;
  else if (key === 'Home') n = 0;
  else if (key === 'End') n = list.length - 1;
  else return false;
  list[n]!.focus();
  return true;
}

/**
 * Branche le clavier et le sélecteur mobile sur `root` (conteneur de la page). Délégué : survit aux rendus.
 * `onPick(id)` : active la catégorie et amène son panneau en haut.
 */
export function bindSettingsNav(el: HTMLElement | null, onPick: (id: string) => void) {
  const root = el as HTMLElement;
  root.addEventListener('keydown', (e: KeyboardEvent) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const item = t.closest(ITEMS);
    if (item) {
      const items = all(root, ITEMS);
      if (!moveFocus(items, e.key)) return;
      e.preventDefault();
      e.stopPropagation(); // sinon la navigation spatiale générale (data-nav) reprend la main
      items.forEach((b) => { b.tabIndex = b === document.activeElement ? 0 : -1; });
      return;
    }
    const opt = t.closest('[data-set-opt]');
    if (opt) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSel(root, true); return; }
      if (e.key === 'Tab') { closeSel(root, false); return; }
      if (moveFocus(all(root, '[data-set-opt]'), e.key)) { e.preventDefault(); e.stopPropagation(); }
      return;
    }
    if (t.closest('[data-set-sel]') && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      e.stopPropagation();
      openSel(root);
    }
  });
  root.addEventListener('focusout', (e: FocusEvent) => {
    const sel = e.target instanceof Element ? e.target.closest('.set-sel') : null;
    // relatedTarget nul (Safari, Firefox macOS : un clic ne donne pas le focus au bouton) : ne rien fermer, le clic extérieur est géré plus bas.
    if (!sel || !(e.relatedTarget instanceof Node)) return;
    if (!sel.contains(e.relatedTarget)) closeSel(root, false);
  });
  root.addEventListener('click', (e: MouseEvent) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const sel = t.closest('[data-set-sel]');
    if (sel) {
      if (sel.getAttribute('aria-expanded') === 'true') closeSel(root, false); else openSel(root);
      return;
    }
    const opt = t.closest<HTMLElement>('[data-set-opt]');
    if (opt) { closeSel(root, true); onPick(opt.dataset.setOpt as string); return; }
    if (!t.closest('.set-sel')) closeSel(root, false);
  });
}
