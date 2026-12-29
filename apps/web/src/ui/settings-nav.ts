/* Comportements du menu des Réglages : état actif, clavier (↑/↓ avec boucle, Début/Fin, tabindex itinérant) et passage
 * du menu au panneau à la télécommande (→ entre dans le panneau, ← ou Retour revient au menu).
 * Le HTML est dans settings-ui.ts (navHTML) ; l'affichage du panneau reste à la charge de l'appelant. */
import '../styles/settings-nav.css';

const ITEMS = '.set-nav-list [data-set-cat]';
/** Cibles atteignables dans un panneau, dans l'ordre du document (mêmes règles que la navigation spatiale, plus les champs). */
const PANEL_TARGETS = 'button:not([disabled]):not([tabindex="-1"]), a[href], select:not([disabled]), input:not([disabled]):not([type="hidden"]), [tabindex="0"]';
const all = (root: ParentNode, sel: string) => Array.from(root.querySelectorAll<HTMLElement>(sel));
/** Affiché : ni sous [hidden], ni masqué par la feuille de style (liste remplacée par un bouton ◀ valeur ▶ sur TV). */
const shown = (el: HTMLElement) => !el.closest('[hidden]') && getComputedStyle(el).display !== 'none';

/** Met à jour l'état visuel et accessible du menu pour la catégorie active (tabindex itinérant). */
export function syncNav(el: HTMLElement | null, id: string) {
  all(el as HTMLElement, ITEMS).forEach((b) => {
    const on = b.dataset.setCat === id;
    b.setAttribute('aria-current', on ? 'true' : 'false');
    b.tabIndex = on ? 0 : -1;
  });
}

/** Déplace le focus dans une liste de boutons : ↑/↓ avec boucle, Début, Fin. Renvoie true si la touche est traitée. */
function moveFocus(list: HTMLElement[], key: string) {
  const i = list.indexOf(document.activeElement as HTMLElement);
  let n: number;
  // Télécommande : pas de boucle (en bas du menu, bas ne remonte pas tout en haut ; la touche est quand même prise).
  const tv = document.documentElement.dataset.device === 'tv';
  if (tv && ((key === 'ArrowDown' && i === list.length - 1) || (key === 'ArrowUp' && i === 0))) return true;
  if (key === 'ArrowDown') n = (i + 1) % list.length;
  else if (key === 'ArrowUp') n = (i <= 0 ? list.length : i) - 1;
  else if (key === 'Home') n = 0;
  else if (key === 'End') n = list.length - 1;
  else return false;
  list[n]!.focus();
  return true;
}

/** Première cible du panneau affiché (→ depuis le menu). */
export function firstPanelTarget(root: HTMLElement): HTMLElement | null {
  const panel = root.querySelector<HTMLElement>('.set-panel:not([hidden])');
  return panel ? all(panel, PANEL_TARGETS).find((el) => shown(el) && !el.matches('.set-back')) ?? null : null;
}

/** Vrai si ← doit rendre le focus au menu : la cible est la première de sa ligne et ne se règle pas elle-même avec ← →. */
function leavesPanel(t: Element): boolean {
  if (t.closest('input, textarea, select, [data-set-step]')) return false;
  const group = t.closest('[data-nav]');
  if (!group) return true;
  return all(group, PANEL_TARGETS).filter(shown)[0] === t;
}

const isBack = (e: KeyboardEvent) => e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack';

/**
 * Branche le clavier sur `root` (conteneur de la page). Délégué : survit aux rendus.
 * `backToMenu()` dit si Retour doit ramener le focus au menu plutôt que quitter la page (télécommande).
 */
export function bindSettingsNav(el: HTMLElement | null, backToMenu: () => boolean) {
  const root = el as HTMLElement;
  const current = () => root.querySelector<HTMLElement>(ITEMS + '[aria-current="true"]') ?? root.querySelector<HTMLElement>(ITEMS);
  root.addEventListener('keydown', (e: KeyboardEvent) => {
    const t = e.target;
    if (!(t instanceof Element) || !t.closest('.set-page')) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); }; // sinon la navigation spatiale générale (data-nav) reprend la main
    if (t.closest(ITEMS)) {
      if (e.key === 'ArrowRight') {
        const first = firstPanelTarget(root);
        if (first) { stop(); first.focus(); }
        return;
      }
      const items = all(root, ITEMS);
      if (!moveFocus(items, e.key)) return;
      stop();
      items.forEach((b) => { b.tabIndex = b === document.activeElement ? 0 : -1; });
      return;
    }
    if (!t.closest('.set-main')) return;
    if ((e.key === 'ArrowLeft' && leavesPanel(t)) || (isBack(e) && backToMenu())) {
      const item = current();
      if (item) { stop(); item.focus(); }
    }
  });
}
