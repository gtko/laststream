/* Recherche en mode TV (<html data-device="tv">) : clavier à l'écran dans une colonne collée à gauche, résultats à droite,
 * comme sur les apps de TV. Avant : le champ du bureau, en haut à droite, ouvrait le clavier système de la TV par-dessus
 * toute la page, et la télécommande devait remonter tout en haut pour y revenir.
 * Maintenant : on tape lettre par lettre à la télécommande, les résultats se mettent à jour à droite (droite = résultats,
 * gauche = retour au clavier). Le champ reste en lecture seule ; « Dicter ou clavier de la TV » ouvre le clavier système
 * (micro de la télécommande sur Android TV et LG). Un vrai clavier tape aussi directement (essai sur ordinateur). */
import { t as tr } from '../i18n';

/** Micro (dictée). */
const MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
const KEYS = 'abcdefghijklmnopqrstuvwxyz1234567890';
/** Longueur maximale de la requête tapée à l'écran. */
export const TV_QUERY_MAX = 100;
/** Caractères acceptés au clavier physique sur la page (lettres, chiffres, espace, apostrophe, tiret). */
const TYPABLE = /^[\p{L}\p{N} '-]$/u;

export const isTvSearch = (): boolean => document.documentElement.dataset.device === 'tv';

/** Nouvelle requête après une touche du clavier à l'écran : lettre ou chiffre, `space`, `back`, `clear`. */
export function applyTvKey(value: string, key: string): string {
  if (key === 'back') return value.slice(0, -1);
  if (key === 'clear') return '';
  if (key === 'space') return value && !value.endsWith(' ') ? value + ' ' : value;
  return (value + key).slice(0, TV_QUERY_MAX);
}

/** Touche d'un vrai clavier à reprendre sur la page (hors champ), ou null. */
export function typedKey(e: KeyboardEvent): string | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === 'Backspace') return 'back';
  if (e.key === ' ') return 'space';
  return TYPABLE.test(e.key) ? e.key.toLowerCase() : null;
}

const key = (k: string, label: string, cls = '', aria = ''): string =>
  '<button type="button" class="tvs-key' + cls + '" data-tvs-key="' + k + '"' + (aria ? ' aria-label="' + aria + '"' : '') + '>' + label + '</button>';

/** Colonne de gauche : champ (lecture seule), grille de lettres et chiffres, Espace / Effacer, puis clavier de la TV. */
function tvKeyboardHTML(field: string): string {
  return '<aside class="tvs-kb" aria-label="' + tr('Clavier') + '">' + field +
    '<div class="tvs-keys" role="group" aria-label="' + tr('Lettres et chiffres') + '">' + Array.from(KEYS, (c) => key(c, c)).join('') +
    key('space', tr('Espace'), ' tvs-space') + key('back', '⌫', ' tvs-act', tr('Effacer la dernière lettre')) + key('clear', tr('Effacer'), ' tvs-clear tvs-act') + '</div>' +
    '<button type="button" class="tvs-voice" data-tvs-voice>' + MIC + '<span>' + tr('Dicter ou clavier de la TV') + '</span></button>' +
    '</aside>';
}

/** Attributs du champ en mode TV : lecture seule, hors du parcours de la télécommande (le clavier à l'écran tape dedans). */
export const tvInputAttrs = (tv: boolean): string => (tv ? ' readonly tabindex="-1" maxlength="' + TV_QUERY_MAX + '"' : '');

/** Corps de la page en mode TV : clavier à gauche, résultats à droite. */
export const tvSearchHTML = (field: string, body: string): string => '<div class="tvs">' + tvKeyboardHTML(field) + body + '</div>';

/** « Dicter ou clavier de la TV » : le champ redevient modifiable le temps de la saisie système. */
function openSystemKeyboard(inp: HTMLInputElement): void {
  inp.readOnly = false;
  inp.focus();
  inp.click();
  inp.addEventListener('blur', () => { inp.readOnly = true; }, { once: true });
}

/**
 * Branche le clavier à l'écran sur la page Recherche (`root` : conteneur de la page, `active` : page affichée).
 * Chaque touche est rejouée comme une frappe dans le champ (événement input) : même attente, même bouton d'effacement.
 */
export function wireTvSearch(root: HTMLElement | null, active: () => boolean): void {
  if (!root) return;
  const field = (): HTMLInputElement | null => root.querySelector<HTMLInputElement>('#search-input');
  const type = (k: string): void => {
    const inp = field();
    if (!inp) return;
    inp.value = applyTvKey(inp.value, k);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  };
  root.addEventListener('click', (e) => {
    const t = e.target;
    if (!(t instanceof Element) || !active()) return;
    const btn = t.closest<HTMLElement>('[data-tvs-key]');
    if (btn) { type(btn.dataset.tvsKey ?? ''); return; }
    const inp = field();
    if (t.closest('[data-tvs-voice]') && inp) openSystemKeyboard(inp);
  });
  // Hors du champ : un vrai clavier tape dans la recherche ; Retour arrière efface tant qu'il reste du texte (sinon : page précédente).
  root.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!active() || !isTvSearch() || !(t instanceof Element) || t.closest('input, textarea, select')) return;
    const k = typedKey(e);
    const inp = field();
    if (!k || !inp || (k === 'back' && !inp.value)) return;
    // Espace sur une touche à l'écran : c'est le clic de la touche, pas une frappe.
    if (k === 'space' && t.matches('button')) return;
    e.preventDefault();
    e.stopPropagation();
    type(k);
  });
}
