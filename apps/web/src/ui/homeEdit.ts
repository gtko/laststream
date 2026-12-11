/* Page « Personnaliser l'accueil » (#/accueil/modifier) : les rangées en cartes compactes avec un aperçu de leurs
 * affiches, à glisser (souris, appui long au doigt), à monter ou descendre (boutons, OK puis flèches à la télécommande),
 * à masquer d'un clic sur l'œil ; points de départ tout faits ; panneau « Ajouter une rangée » (ui/homeAdd.ts).
 * Chaque changement est enregistré tout de suite (data/homeLayout.ts) ; l'accueil se redessine au retour. */
import '../styles/homeEdit.css';
import {
  BLOCKS, PRESETS, applyPreset, fullOrder, getLayout, moveBlock, presetOf, removeRow, reorderVisible, saveLayout, setHidden,
  type HomeLayout, type PresetId,
} from '../data/homeLayout';
import { channelsOn } from '../data/flags';
import { isKidProfile } from '../data/auth';
import { availableBlocks } from './homeBlocks';
import { mountAddPanel } from './homeAdd';
import { detailEl as detailNode, toast } from './dom.js';
import { teardownFiche } from './fiche.js';
import { topBar } from './fragments';
import { socialAvailable } from './socialButton';
import { state } from './state.js';
import { esc } from './util';
import { t as tr } from '../i18n';

/** Délai de l'appui long au doigt avant de soulever une carte. */
export const HOLD_TOUCH_MS = 350;
const THUMBS = 8;

const ICONS = {
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  grip: '<circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/>',
};
const icon = (name: keyof typeof ICONS, fill = false): string =>
  '<svg viewBox="0 0 24 24" width="18" height="18" ' + (fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"') + ' aria-hidden="true">' + ICONS[name] + '</svg>';

/** Conteneur des pages (toujours présent dans l'application). */
const detailEl = detailNode as HTMLElement;

export const avail = (): string[] => availableBlocks({ social: socialAvailable(), channels: channelsOn() });

interface RowInfo { id: string; title: string; sub: string; custom: boolean }

/** Titre et sous-titre d'une rangée de l'application ou ajoutée. */
export function infoOf(id: string, l: HomeLayout): RowInfo {
  const c = l.rows.find((r) => r.id === id);
  if (c) return { id, title: c.title, sub: c.sub || tr('Ajoutée par toi'), custom: true };
  const b = BLOCKS.find((x) => x.id === id);
  return { id, title: b ? b.label : id, sub: b ? b.kind : '', custom: false };
}

/** Affiches de la rangée telle qu'elle est sur l'accueil (déjà chargées), pour l'aperçu. */
function thumbsOf(id: string): string {
  const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('.hb[data-hb="' + id + '"] img')).filter((i) => i.src && !i.closest('.hb-more')).slice(0, THUMBS);
  const cells = imgs.map((i) => '<img src="' + esc(i.src) + '" alt="" loading="lazy" decoding="async">');
  while (cells.length < THUMBS) cells.push('<span class="he-ph"></span>');
  return '<span class="he-thumbs" aria-hidden="true">' + cells.join('') + '</span>';
}

const btn = (act: string, ico: keyof typeof ICONS, label: string): string =>
  '<button type="button" class="he-ib" data-he="' + act + '" aria-label="' + esc(label) + '" title="' + esc(label) + '">' + icon(ico) + '</button>';

function rowHTML(r: RowInfo): string {
  return '<li class="he-row" data-id="' + esc(r.id) + '">' +
    '<span class="he-grip" aria-hidden="true">' + icon('grip', true) + '</span>' +
    '<button type="button" class="he-grab" data-he="grab" aria-pressed="false" aria-describedby="he-help">' +
    '<span class="he-title">' + esc(r.title) + '</span><span class="he-sub">' + esc(r.sub) + '</span></button>' +
    thumbsOf(r.id) +
    '<span class="he-acts">' + btn('up', 'up', tr('Monter {title}', { title: r.title })) + btn('down', 'down', tr('Descendre {title}', { title: r.title })) +
    btn('hide', 'eye', tr('Masquer {title}', { title: r.title })) + (r.custom ? btn('remove', 'trash', tr('Retirer {title}', { title: r.title })) : '') + '</span></li>';
}

const hiddenChip = (r: RowInfo): string =>
  '<button type="button" class="he-chip" data-he="show" data-id="' + esc(r.id) + '">' + icon('plus') + esc(r.title) + '</button>';

/** Liste des rangées affichées, puis des masquées, d'après la disposition. */
export function listsHTML(l: HomeLayout): { shown: string; hidden: string } {
  const hidden = new Set(l.hidden);
  const all = fullOrder(l, avail());
  return {
    shown: all.filter((id) => !hidden.has(id)).map((id) => rowHTML(infoOf(id, l))).join(''),
    hidden: all.filter((id) => hidden.has(id)).map((id) => hiddenChip(infoOf(id, l))).join(''),
  };
}

function presetsHTML(l: HomeLayout): string {
  const cur = presetOf(l);
  return PRESETS.map((p) => '<button type="button" class="pill" data-he-preset="' + p.id + '" aria-pressed="' + String(cur === p.id) + '">' + esc(p.label) + '</button>').join('');
}

function pageHTML(): string {
  return topBar(false) +
    '<article class="svc-page he-page" aria-labelledby="he-title">' +
    '<header class="he-head"><div class="he-head-text"><h1 class="search-title" id="he-title" tabindex="-1">' + tr('Personnaliser l’accueil') + '</h1>' +
    '<p class="he-intro" id="he-help">' + tr('Glisse les rangées ou utilise les flèches. À la télécommande : OK pour prendre une rangée, haut et bas pour la déplacer, OK pour la poser. L’œil la masque. Tout s’enregistre tout seul.') + '</p>' +
    // Mode TV : la même aide, en étapes courtes (CSS : affichée à la place de la précédente).
    '<ol class="he-intro-tv" aria-hidden="true"><li>' + tr('OK sur une rangée pour la prendre') + '</li><li>' + tr('▲ ▼ pour la déplacer, OK pour la poser') + '</li><li>' + tr('► puis OK sur l’œil pour la masquer') + '</li></ol></div>' +
    '<div class="he-head-acts"><button type="button" class="btn btn-ghost btn-sm" data-he="reset">' + tr('Réinitialiser') + '</button>' +
    '<a class="btn btn-primary btn-sm" href="#/" data-go>' + tr('Terminé') + '</a></div></header>' +
    '<div class="he-presets" data-nav role="group" aria-label="' + tr('Points de départ') + '"><span class="he-label">' + tr('Point de départ') + '</span><span class="pills" id="he-presets"></span></div>' +
    '<div class="he-cols"><section class="he-main" aria-label="' + tr('Rangées de l’accueil') + '">' +
    '<ol class="he-list" id="he-list" data-nav></ol>' +
    '<h2 class="he-label he-hidden-h">' + tr('Rangées masquées') + '</h2><div class="he-hidden" id="he-hidden" data-nav></div></section>' +
    '<aside class="he-add" id="he-add" aria-labelledby="he-add-h"></aside></div></article>';
}

// ---------- État et rendu ----------

let layout: HomeLayout = getLayout();
let grabbed: string | null = null;

/** Enregistre et redessine les listes. `focus` : sélecteur à refocaliser après le rendu. */
async function commit(next: HomeLayout, focus?: string): Promise<void> {
  if (!(await saveLayout(next))) { toast(tr('Trop de rangées ajoutées : retire-en une d’abord.')); return; }
  layout = next;
  paint(focus);
}

export function paint(focus?: string): void {
  const list = detailEl.querySelector('#he-list');
  const hid = detailEl.querySelector('#he-hidden');
  const pre = detailEl.querySelector('#he-presets');
  if (!list || !hid || !pre) return;
  const { shown, hidden } = listsHTML(layout);
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
  list.innerHTML = shown;
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
  hid.innerHTML = hidden || '<p class="he-empty">' + tr('Aucune rangée masquée. Touche l’œil d’une rangée pour la ranger ici.') + '</p>';
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
  pre.innerHTML = presetsHTML(layout);
  if (grabbed) list.querySelector('.he-row[data-id="' + grabbed + '"]')?.classList.add('is-grabbed');
  if (focus) detailEl.querySelector<HTMLElement>(focus)?.focus({ preventScroll: false });
}

const rowSel = (id: string, act: string): string => '.he-row[data-id="' + id + '"] [data-he="' + act + '"]';

/** Actions des boutons de la page (délégation). */
export function onAction(act: string, id: string): void {
  const a = avail();
  if (act === 'up' || act === 'down') void commit(moveBlock(layout, a, id, act === 'up' ? -1 : 1), rowSel(id, act));
  else if (act === 'hide') void commit(setHidden(layout, id, true), '#he-list [data-he="grab"]');
  else if (act === 'show') void commit(setHidden(layout, id, false), rowSel(id, 'grab'));
  else if (act === 'remove') void commit(removeRow(layout, id), '#he-list [data-he="grab"]');
  else if (act === 'reset') void commit(applyPreset(layout, 'eq'));
  else if (act === 'grab') toggleGrab(id);
}

function toggleGrab(id: string): void {
  grabbed = grabbed === id ? null : id;
  detailEl.querySelectorAll('.he-row').forEach((li) => {
    const on = li.getAttribute('data-id') === grabbed;
    li.classList.toggle('is-grabbed', on);
    li.querySelector('[data-he="grab"]')?.setAttribute('aria-pressed', String(on));
  });
}

/** Flèches haut et bas sur une rangée prise (OK) : la déplacent ; Échap ou Retour la posent. */
export function onKey(e: KeyboardEvent): void {
  const el = e.target instanceof Element ? e.target.closest<HTMLElement>('.he-row') : null;
  const id = el?.dataset.id;
  if (!id || grabbed !== id) return;
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') void commit(moveBlock(layout, avail(), id, e.key === 'ArrowUp' ? -1 : 1), rowSel(id, 'grab'));
  else if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack') toggleGrab(id);
  // Rangée prise : gauche / droite ne quittent pas la rangée (la télécommande la lâcherait ailleurs, encore prise).
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { /* touche avalée */ }
  else return;
  e.preventDefault();
  e.stopPropagation();
}

// ---------- Glisser ----------

interface Drag { li: HTMLElement; list: HTMLElement; pointer: number }
let drag: Drag | null = null;
let holdTimer = 0;

function lift(li: HTMLElement, pointer: number): void {
  const list = li.parentElement as HTMLElement;
  drag = { li, list, pointer };
  li.classList.add('is-lifted');
  list.classList.add('is-dragging');
}

/** Place la carte soulevée d'après la position verticale du pointeur. */
export function dragTo(y: number): void {
  if (!drag) return;
  const others = Array.from(drag.list.querySelectorAll<HTMLElement>('.he-row')).filter((x) => x !== drag?.li);
  const before = others.find((x) => { const r = x.getBoundingClientRect(); return y < r.top + r.height / 2; });
  if (before) { if (drag.li.nextElementSibling !== before) drag.list.insertBefore(drag.li, before); }
  else if (drag.list.lastElementChild !== drag.li) drag.list.appendChild(drag.li);
}

export function drop(): void {
  clearTimeout(holdTimer);
  if (!drag) return;
  const { li, list } = drag;
  drag = null;
  li.classList.remove('is-lifted');
  list.classList.remove('is-dragging');
  const ids = Array.from(list.querySelectorAll<HTMLElement>('.he-row')).map((x) => x.dataset.id ?? '');
  void commit(reorderVisible(layout, avail(), ids));
}

function onPointerDown(e: PointerEvent): void {
  const li = e.target instanceof Element ? e.target.closest<HTMLElement>('.he-row') : null;
  if (!li || (e.target instanceof Element && e.target.closest('.he-acts'))) return;
  if (e.pointerType === 'mouse') {
    if (e.button !== 0 || !(e.target instanceof Element && e.target.closest('.he-grip, .he-grab'))) return;
    e.preventDefault();
    lift(li, e.pointerId);
    return;
  }
  clearTimeout(holdTimer);
  holdTimer = window.setTimeout(() => { lift(li, e.pointerId); navigator.vibrate?.(20); }, HOLD_TOUCH_MS);
}

function onPointerMove(e: PointerEvent): void {
  if (!drag) { if (e.pointerType !== 'mouse') clearTimeout(holdTimer); return; }
  e.preventDefault();
  dragTo(e.clientY);
}

// ---------- Page ----------

function wire(page: HTMLElement): void {
  page.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    const b = t?.closest<HTMLElement>('[data-he]');
    const p = t?.closest<HTMLElement>('[data-he-preset]');
    if (p) { void commit(applyPreset(layout, p.dataset.hePreset as PresetId), '[data-he-preset="' + p.dataset.hePreset + '"]'); return; }
    if (!b || drag) return;
    onAction(b.dataset.he ?? '', b.dataset.id ?? b.closest<HTMLElement>('.he-row')?.dataset.id ?? '');
  });
  page.addEventListener('keydown', onKey);
  const list = page.querySelector<HTMLElement>('#he-list');
  list?.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove, { passive: false });
  window.addEventListener('pointerup', drop);
  window.addEventListener('pointercancel', drop);
  list?.addEventListener('contextmenu', (e) => { if (drag) e.preventDefault(); });
}

/** Rangée ajoutée depuis le panneau : enregistrée, la liste suit. */
export async function addFromPanel(next: HomeLayout, id: string): Promise<boolean> {
  const before = layout;
  await commit(next, rowSel(id, 'grab'));
  return layout !== before;
}

export function teardownHomeEdit(): void {
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', drop);
  window.removeEventListener('pointercancel', drop);
  drag = null;
  grabbed = null;
}

export function showHomeEdit(): void {
  if (isKidProfile()) return;
  teardownFiche();
  teardownHomeEdit();
  (state as { kind?: string }).kind = 'homeedit';
  document.title = tr('Personnaliser l’accueil · Laststream');
  layout = getLayout();
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
  detailEl.innerHTML = pageHTML();
  const page = detailEl.querySelector<HTMLElement>('.he-page');
  if (!page) return;
  wire(page);
  paint();
  const aside = page.querySelector<HTMLElement>('#he-add');
  if (aside) mountAddPanel(aside, { layout: () => layout, add: addFromPanel, available: avail });
  detailEl.querySelector<HTMLElement>('#he-title')?.focus({ preventScroll: true });
}

