/* Recherche en mode TV (<html data-device="tv">), et même mise en page au bureau (sideLayout) : clavier à l'écran dans une colonne collée à gauche, résultats à droite,
 * comme sur les apps de TV. Avant : le champ du bureau, en haut à droite, ouvrait le clavier système de la TV par-dessus
 * toute la page, et la télécommande devait remonter tout en haut pour y revenir.
 * Maintenant : on tape lettre par lettre à la télécommande, les résultats se mettent à jour à droite (droite = résultats,
 * gauche = retour au clavier). Le champ reste en lecture seule ; « Dicter ou clavier de la TV » ouvre le clavier système
 * (micro de la télécommande sur Android TV et LG), « Taper sur mon téléphone » le QR code du clavier du téléphone. Un vrai
 * clavier tape aussi directement (essai sur ordinateur). */
import { t as tr } from '../i18n';

/** Micro (dictée). */
const MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
/** Téléphone (clavier du téléphone par QR code). */
const PHONE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M10 18h4"/></svg>';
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

/** Emplacement des suggestions, rempli par paintSuggest. */
const SUGG = '<div class="tvs-sugg" id="srch-sugg" role="group" aria-label="' + tr('Suggestions') + '" hidden></div>';

const key = (k: string, label: string, cls = '', aria = ''): string =>
  '<button type="button" class="tvs-key' + cls + '" data-tvs-key="' + k + '"' + (aria ? ' aria-label="' + aria + '"' : '') + '>' + label + '</button>';

/**
 * Colonne de gauche : champ (lecture seule), « Taper sur mon téléphone » (panneau QR, tvInputPanel.ts), grille de lettres
 * et chiffres, Espace / Effacer, puis clavier de la TV. data-tv-input-scope : un téléphone déjà connecté écrit dans le champ
 * dès que la télécommande est dans la colonne (tvInput.ts), comme sur tout autre champ en mode TV.
 */
function tvKeyboardHTML(field: string): string {
  return '<aside class="tvs-kb" aria-label="' + tr('Clavier') + '" data-tv-input-scope>' + field +
    '<button type="button" class="tvs-voice tvs-phone" data-tvs-phone>' + PHONE + '<span>' + tr('Taper sur mon téléphone') + '</span></button>' + SUGG +
    '<div class="tvs-keys" role="group" aria-label="' + tr('Lettres et chiffres') + '">' + Array.from(KEYS, (c) => key(c, c)).join('') +
    key('space', tr('Espace'), ' tvs-space') + key('back', '⌫', ' tvs-act', tr('Effacer la dernière lettre')) + key('clear', tr('Effacer'), ' tvs-clear tvs-act') + '</div>' +
    '<button type="button" class="tvs-voice" data-tvs-voice>' + MIC + '<span>' + tr('Dicter ou clavier de la TV') + '</span></button>' +
    '</aside>';
}

/** Attributs du champ en mode TV : lecture seule, hors du parcours de la télécommande (le clavier à l'écran tape dedans). */
export const tvInputAttrs = (tv: boolean): string => (tv ? ' readonly tabindex="-1" data-tv-input-target maxlength="' + TV_QUERY_MAX + '"' : '');

/** Largeur à partir de laquelle l'ordinateur prend la même mise en page que la TV (en dessous : champ dans la barre du haut). */
const DESK_SIDE_MIN = '(min-width: 900px)';

/**
 * Mise en page en deux colonnes, la même en TV et sur ordinateur (règle de gregoire : les refontes TV valent aussi au bureau,
 * seule l'interaction change) : `tv` (clavier à l'écran), `desk` (champ et recherches récentes, à la souris et au clavier),
 * null sur mobile et tablette étroite.
 */
export function sideLayout(): 'tv' | 'desk' | null {
  if (isTvSearch()) return 'tv';
  try { return matchMedia(DESK_SIDE_MIN).matches ? 'desk' : null; } catch (_) { return null; }
}

/** Corps de la page : colonne de gauche (clavier en TV, recherches récentes au bureau), résultats à droite. */
export const tvSearchHTML = (field: string, body: string, tv = true): string => '<div class="tvs">' +
  (tv ? tvKeyboardHTML(field) : '<aside class="tvs-kb tvs-desk" aria-label="' + tr('Recherche') + '">' + field + SUGG +
    '<p class="tvs-hint">' + tr('Un titre, une personnalité, une réplique, ou le film décrit avec tes mots.') + '</p><div id="srch-side-recent"></div></aside>') + body + '</div>';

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
    const phone = t.closest<HTMLElement>('[data-tvs-phone]');
    if (phone && inp) void import('./tvInput').then((m) => m.openPhonePanel(inp, phone), () => {});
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

// ---------- Suggestions (façon Netflix / Prime) : entre le champ et le clavier, ou sous le champ au bureau ----------

/** Nombre de suggestions affichées. */
const SUGGEST_MAX = 5;
const fold = (v: string): string => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/**
 * Suggestions tirées des résultats déjà chargés (titres, personnalités), sans requête de plus : d'abord ce qui commence par
 * la saisie, puis ce dont un mot commence par elle ; sans doublon ni la saisie elle-même.
 */
function suggestionsFor(q: string, items: Array<{ name?: string; title?: string }>): string[] {
  const needle = fold(q);
  if (needle.length < 2) return [];
  const seen = new Set<string>([needle]);
  const scored: Array<{ v: string; rank: number }> = [];
  for (const it of items) {
    const v = String(it.name ?? it.title ?? '').trim();
    const f = fold(v);
    if (!v || seen.has(f)) continue;
    const rank = f.startsWith(needle) ? 0 : f.split(/[\s\-:'’.,]+/).some((w) => w.startsWith(needle)) ? 1 : -1;
    if (rank < 0) continue;
    seen.add(f);
    scored.push({ v, rank });
  }
  return scored.sort((a, b) => a.rank - b.rank).slice(0, SUGGEST_MAX).map((x) => x.v);
}

/**
 * Affiche les suggestions dans la colonne de gauche (rien hors de la mise en page en deux colonnes). Un clic relance la
 * recherche comme une recherche récente (data-recent). Si la télécommande était sur une suggestion, elle reste dans la liste.
 */
export function paintSuggest(root: ParentNode | null, q: string, items: Array<{ name?: string; title?: string }>): void {
  const slot = root?.querySelector<HTMLElement>('#srch-sugg');
  if (!slot) return;
  const had = slot.contains(document.activeElement);
  const list = suggestionsFor(q, items);
  slot.hidden = !list.length;
  slot.replaceChildren(...list.map((v) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tvs-sug';
    b.dataset.recent = v;
    b.textContent = v;
    return b;
  }));
  if (had) (slot.querySelector<HTMLElement>('.tvs-sug') ?? root?.querySelector<HTMLElement>('[data-tvs-key]'))?.focus();
}
