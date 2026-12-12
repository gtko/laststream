/* Menu d'actions en sections (bureau et TV, 2026-12-12) : au lieu d'une liste à plat de 12 entrées,
 * l'action principale (Lecture / Reprendre) est mise en avant, puis les entrées sont rangées sous des titres courts
 * (Regarder, Mes listes, Avec d'autres, Mon avis) et un état déjà actif (dans ma liste, vu, suivi, noté) porte une coche. */
import { t as tr } from '../i18n';
import { esc } from './util';

/** Entrée du menu, telle que la donnent les fournisseurs (ui/ctxmenu.ts et ses extras). */
export interface SectionItem { id: string; label: string; hint?: string; icon?: string; on?: boolean }

type SectionId = 'watch' | 'lists' | 'together' | 'opinion' | 'more';

const SECTION_OF: Record<string, SectionId> = {
  play: 'watch', resume: 'watch', restart: 'watch', info: 'watch', trailer: 'watch', download: 'watch',
  sources: 'watch', watch: 'watch', reveal: 'watch', person: 'watch',
  later: 'lists', lib: 'lists', fav: 'lists', follow: 'lists', vfwatch: 'lists', seen: 'lists', upto: 'lists',
  share: 'together', party: 'together', copy: 'together',
  remove: 'lists', rate: 'opinion', hide: 'opinion',
};
const ORDER: SectionId[] = ['watch', 'lists', 'together', 'opinion', 'more'];
const TITLES: Record<SectionId, () => string> = {
  watch: () => tr('Regarder'),
  lists: () => tr('Mes listes'),
  together: () => tr('Avec d’autres'),
  opinion: () => tr('Mon avis'),
  more: () => tr('Plus'),
};
/** Action principale : en tête, en bouton plein. */
const PRIMARY = new Set(['play', 'resume']);
/** En dessous, une liste courte se lit d'un coup d'œil : pas de titres. */
const MIN_FOR_TITLES = 5;

/** « Ne plus jamais proposer » : le titre quitte l'accueil, le bandeau, les recommandations et « Ce soir ? » (la recherche le trouve encore). */
export function hideLabels(hidden: boolean): { label: string; hint: string } {
  return hidden
    ? { label: tr('Proposer à nouveau'), hint: tr('Revient sur l’accueil et dans les recommandations') }
    : { label: tr('Ne plus jamais proposer'), hint: tr('Disparaît de l’accueil, des recommandations et de « Ce soir ? »') };
}

export const sectionOf = (id: string): SectionId => SECTION_OF[id] || 'more';

/** Entrées rangées par section, dans l'ordre fixe des sections ; l'ordre des fournisseurs est gardé dans chacune. */
export function groupItems<T extends SectionItem>(items: T[]): { id: SectionId; items: T[] }[] {
  const rest = items.filter((it, i) => !(i === 0 && PRIMARY.has(it.id)));
  return ORDER.map((id) => ({ id, items: rest.filter((it) => sectionOf(it.id) === id) })).filter((s) => s.items.length);
}

function buttonHTML(it: SectionItem, cls = ''): string {
  const on = it.on === true;
  return '<button type="button" role="' + (it.on === undefined ? 'menuitem' : 'menuitemcheckbox') + '"' + (it.on === undefined ? '' : ' aria-checked="' + on + '"') +
    ' class="' + (cls + (on ? ' is-on' : '')).trim() + '" data-ctx="' + esc(it.id) + '">' + (it.icon || '') + '<span>' + esc(it.label) + (it.hint ? '<small class="ctx-sub">' + esc(it.hint) + '</small>' : '') + '</span></button>';
}

/** HTML des entrées du menu (libellés échappés, icônes fixes des fournisseurs). */
export function sectionsHTML(items: SectionItem[]): string {
  const first = items[0];
  const primary = first && PRIMARY.has(first.id) ? buttonHTML(first, 'ctx-primary') : '';
  const groups = groupItems(items);
  if (items.length < MIN_FOR_TITLES || groups.length < 2) {
    return primary + groups.map((g, i) => (i || primary ? '<div class="ctx-sep" role="separator"></div>' : '') + g.items.map((it) => buttonHTML(it)).join('')).join('');
  }
  return primary + '<div class="ctx-cols">' + groups.map((g) => {
    const title = esc(TITLES[g.id]());
    return '<div class="ctx-group" role="group" aria-label="' + title + '"><div class="ctx-sec" aria-hidden="true">' + title + '</div>' + g.items.map((it) => buttonHTML(it)).join('') + '</div>';
  }).join('') + '</div>';
}

/** Deux colonnes : en TV dès 3 sections (720p), ailleurs seulement si le menu dépasse la hauteur de l'écran. */
export function fitColumns(menu: HTMLElement, tv: boolean): void {
  const cols = menu.querySelector('.ctx-cols');
  if (!cols) return;
  if ((tv && cols.children.length >= 3) || menu.offsetHeight > window.innerHeight - 16) menu.classList.add('is-cols');
}

const DIRS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Flèches dans un menu en colonnes : l'entrée la plus proche dans la direction (rien plus loin : null, le menu reboucle). */
export function nearestInMenu(buttons: HTMLElement[], from: HTMLElement, key: string): HTMLElement | null {
  const d = DIRS[key];
  if (!d) return null;
  const a = from.getBoundingClientRect();
  const ax = a.left + a.width / 2;
  const ay = a.top + a.height / 2;
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const b of buttons) {
    if (b === from) continue;
    const r = b.getBoundingClientRect();
    const dx = r.left + r.width / 2 - ax;
    const dy = r.top + r.height / 2 - ay;
    const along = dx * d[0] + dy * d[1];
    if (along <= 1) continue;
    const score = along + 3 * Math.abs(d[0] ? dy : dx);
    if (score < bestScore) { bestScore = score; best = b; }
  }
  return best;
}
