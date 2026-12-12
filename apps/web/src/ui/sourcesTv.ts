/* Réglages > Sources à la télécommande. Une ligne de source = un seul arrêt : les petites commandes « souris » (poignée,
 * roue, « … », interrupteur) sont sautées en TV (REMOTE_SKIP), l'interrupteur et la pastille restent visibles comme état.
 * OK sur la ligne ouvre ses actions, à côté d'elle (Activer, Déplacer, Configurer, Modifier, Retirer…) ; chaque action
 * rejoue le bouton d'origine de la ligne (une seule logique avec la souris). « Déplacer » prend la ligne : ▲ ▼ la font
 * monter ou descendre, OK ou Retour la posent (comme « Personnaliser l'accueil »). Sur ordinateur, rien ne change. */
import { t as tr } from '../i18n';
import { pushLayer } from './backStack';
import { tvFrame } from './ctxTv';
import { detailEl as detailNode } from './dom';
import { esc } from './util';

const detailEl = detailNode as HTMLElement;
const isTv = (): boolean => document.documentElement.dataset.device === 'tv';
/** Retour au clavier (Échap, Retour arrière, touche Retour des télécommandes qui l'envoient comme une touche). */
const isBack = (e: KeyboardEvent): boolean => e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack' || e.key === 'BrowserBack';
/** Ferme une couche ouverte ici : par l'historique si elle y est (le retour du système la fermerait de même). */
const back = (release: (() => void) | null, close: () => void): void => { if (release) history.back(); else close(); };

/** Attributs de la tête d'une ligne en TV (vide ailleurs) : un seul arrêt, nommé avec son état. */
export function rowAttrs(name: string, on: boolean): string {
  if (!isTv()) return '';
  const label = name + ', ' + (on ? tr('activée') : tr('désactivée'));
  return ' tabindex="0" role="button" data-src-row aria-haspopup="menu" aria-label="' + esc(label) + '"';
}

/** Entrées du menu « … » d'origine reprises ailleurs (Monter / Descendre : « Déplacer » ; état : en tête). */
const SKIPPED = '[data-src-up], [data-src-down], [data-src-copy], [data-src-toggle]';

export interface RowAction { id: string; label: string; run: () => void }

const keyOf = (card: HTMLElement): string => card.dataset.srckey ?? '';
const cardByKey = (key: string): HTMLElement | null => detailEl.querySelector<HTMLElement>('.src-card[data-srckey="' + CSS.escape(key) + '"]');
const rowOf = (key: string): HTMLElement | null => cardByKey(key)?.querySelector<HTMLElement>('[data-src-row]') ?? null;

/** Actions d'une ligne, dans l'ordre du menu. Exportée pour les tests. */
export function rowActions(card: HTMLElement): RowAction[] {
  const out: RowAction[] = [];
  const sw = card.querySelector<HTMLElement>('.set-switch[role="switch"]');
  if (sw) {
    const on = sw.getAttribute('aria-checked') === 'true';
    out.push({ id: 'toggle', label: on ? tr('Désactiver') : tr('Activer'), run: () => sw.click() });
  }
  if (detailEl.querySelectorAll('#set-sources .src-card').length > 1) out.push({ id: 'move', label: tr('Déplacer'), run: () => grab(keyOf(card)) });
  const items = Array.from(card.querySelectorAll<HTMLButtonElement>('.ep-menu [role="menuitem"]')).filter((b) => !b.matches(SKIPPED) && !b.disabled);
  const cfg = items.find((b) => b.matches('[data-src-open-config]'));
  if (cfg) out.splice(sw ? 1 : 0, 0, { id: 'config', label: tr('Configurer'), run: () => cfg.click() });
  items.forEach((b, i) => {
    if (b !== cfg) out.push({ id: 'item' + i, label: (b.textContent ?? '').trim(), run: () => b.click() });
  });
  return out;
}

// ---------- Menu des actions ----------
/** Place gardée en bas de l'écran pour la légende des touches. */
const LEGEND_ROOM = 72;

/**
 * Sous la ligne, calé sur son bord droit (là où sont l'interrupteur et la pastille) ; au-dessus s'il n'y a pas la place.
 * Exportée pour les tests.
 */
export function placeUnder(m: HTMLElement, r: DOMRect): void {
  const w = m.offsetWidth;
  const h = m.offsetHeight;
  const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
  let top = r.bottom + 8;
  if (top + h > window.innerHeight - LEGEND_ROOM) top = r.top - h - 8;
  m.style.left = left + 'px';
  m.style.top = Math.max(8, top) + 'px';
}

let menu: HTMLElement | null = null;
let release: (() => void) | null = null;

export function closeRowMenu(focusKey?: string): void {
  if (!menu) return;
  menu.remove();
  menu = null;
  release?.();
  release = null;
  if (focusKey) rowOf(focusKey)?.focus({ preventScroll: true });
}

/** Nom lu de la ligne remis à jour d'après son interrupteur (activer / désactiver ne redessine que l'intérieur). */
function relabel(own: HTMLElement | null, card: HTMLElement | null): void {
  const sw = card?.querySelector('.set-switch[role="switch"]');
  const name = own?.getAttribute('aria-label')?.replace(/, [^,]*$/, '');
  if (own && sw && name) own.setAttribute('aria-label', name + ', ' + (sw.getAttribute('aria-checked') === 'true' ? tr('activée') : tr('désactivée')));
}

/** Après une action : le focus revient sur la ligne (redessinée), sauf si l'action l'a posé dans un champ (« Modifier »). */
function settle(key: string): void {
  setTimeout(() => {
    const a = document.activeElement;
    if (a instanceof HTMLElement && detailEl.contains(a) && a.matches('input, textarea, select')) return;
    const card = cardByKey(key);
    const confirm = card?.querySelector<HTMLElement>('.ms-confirm button');
    if (confirm) { confirm.focus(); return; }
    const own = rowOf(key);
    relabel(own, card);
    const row = own ?? detailEl.querySelector<HTMLElement>('#set-sources [data-src-row]') ?? detailEl.querySelector<HTMLElement>('[data-set-test="sources"]');
    row?.focus({ preventScroll: true });
  }, 0);
}

export function openRowMenu(row: HTMLElement): void {
  const card = row.closest<HTMLElement>('.src-card');
  if (!card) return;
  closeRowMenu();
  const key = keyOf(card);
  const actions = rowActions(card);
  const m = document.createElement('div');
  m.className = 'ctxmenu glass src-tvmenu';
  m.setAttribute('role', 'menu');
  for (const a of actions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.dataset.srcAct = a.id;
    const span = document.createElement('span');
    span.textContent = a.label;
    b.append(span);
    m.append(b);
  }
  const name = card.querySelector('.src-name')?.textContent?.trim() || card.querySelector<HTMLInputElement>('.ms-name')?.value || '';
  tvFrame(m, name);
  document.body.append(m);
  menu = m;
  release = pushLayer(() => { release = null; closeRowMenu(key); });
  placeUnder(m, row.getBoundingClientRect());
  const buttons = Array.from(m.querySelectorAll<HTMLButtonElement>('button'));
  m.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-src-act]') : null;
    const act = b && actions.find((x) => x.id === b.dataset.srcAct);
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    // Le focus passe d'abord sur la ligne : la télécommande ne le perd jamais quand le menu disparaît.
    closeRowMenu(key);
    act.run();
    if (act.id !== 'move') settle(key);
  });
  m.addEventListener('keydown', (e) => {
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') buttons[(i + 1) % buttons.length]?.focus();
    else if (e.key === 'ArrowUp') buttons[(i - 1 + buttons.length) % buttons.length]?.focus();
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { /* menu en une colonne : rien à côté */ }
    else if (isBack(e)) back(release, () => closeRowMenu(key));
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  buttons[0]?.focus();
}

// ---------- Déplacer ----------
let grabbed: string | null = null;
let dropRelease: (() => void) | null = null;

function paintGrab(): void {
  detailEl.querySelectorAll('#set-sources .src-card').forEach((c) => {
    const on = (c as HTMLElement).dataset.srckey === grabbed;
    c.classList.toggle('is-grabbed', on);
    c.querySelector('[data-src-row]')?.setAttribute('aria-pressed', String(on));
  });
}

export function grab(key: string): void {
  grabbed = key;
  paintGrab();
  dropRelease = pushLayer(() => { dropRelease = null; drop(); });
  rowOf(key)?.focus({ preventScroll: true });
}

export function drop(): void {
  const key = grabbed;
  grabbed = null;
  dropRelease?.();
  dropRelease = null;
  paintGrab();
  if (key) rowOf(key)?.focus({ preventScroll: true });
}

export const grabbedKey = (): string | null => grabbed;

/** Ligne prise : ▲ ▼ la déplacent (boutons Monter / Descendre d'origine), la liste est redessinée puis reprise. */
function step(key: string, up: boolean): void {
  const btn = cardByKey(key)?.querySelector<HTMLButtonElement>(up ? '[data-src-up]' : '[data-src-down]');
  btn?.click();
  paintGrab();
  rowOf(key)?.focus({ preventScroll: false });
}

function onKey(e: KeyboardEvent): void {
  if (!isTv()) return;
  const row = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-src-row]') : null;
  if (!row) return;
  const key = keyOf(row.closest<HTMLElement>('.src-card') as HTMLElement);
  if (grabbed && grabbed === key) {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') step(key, e.key === 'ArrowUp');
    else if (e.key === 'Enter' || isBack(e)) back(dropRelease, drop);
    else if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  if (e.key !== 'Enter' || e.repeat) return;
  e.preventDefault();
  e.stopPropagation();
  openRowMenu(row);
}

detailEl.addEventListener('keydown', onKey, true);
detailEl.addEventListener('click', (e) => {
  if (!isTv() || !(e.target instanceof Element)) return;
  const row = e.target.closest<HTMLElement>('[data-src-row]');
  if (!row || e.target.closest('button, input, a')) return;
  e.preventDefault();
  openRowMenu(row);
});
/* Retour vers une autre page : rien ne doit rester ouvert. */
window.addEventListener('hashchange', () => { closeRowMenu(); grabbed = null; });
