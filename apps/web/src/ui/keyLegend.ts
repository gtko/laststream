import { t as tr } from '../i18n';
import { ctxTarget } from './ctxmenu';
import { holdable } from './tvHold';
import '../styles/keyLegend.css';

export type LegendMode = 'tv' | 'desk';
export interface LegendEntry { keys: string[]; sub?: string; label: string }

export const LEGEND_HIDE_MS = 6000;
const EDGE_PX = 300;
const DESK_NAV = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab']);
const FIELD = 'input, textarea, select, [contenteditable="true"]';
const CARD_BUTTON = '.t-more, .t-remove, [data-fiche-more], [data-continue-remove]';

const ownTarget = (el: Element): ReturnType<typeof ctxTarget> => (el.matches(CARD_BUTTON) ? null : ctxTarget(el));

function openVerb(kind: string): string {
  if (kind === 'episode' || kind === 'video') return tr('Lire');
  if (kind === 'channel') return tr('Regarder');
  if (kind === 'person') return tr('Voir la fiche');
  return tr('Ouvrir');
}

const railOn = (): boolean => document.documentElement.classList.contains('has-tv-rail');

const ROW_SEL = '.row, .f-posters, .wk-track, .ch-row, .tvh-zap, .cast-row, .vid-row';

function nearLeftEdge(el: Element): boolean {
  const row = el.closest<HTMLElement>(ROW_SEL);
  if (row) {
    if ((Number(row.dataset.railX) || row.scrollLeft) > 40) return false;
    let slot: Element | null = el;
    while (slot && slot.parentElement !== row) slot = slot.parentElement;
    if (!slot) return false;
    let prev = slot.previousElementSibling;
    while (prev) {
      if (!(prev instanceof HTMLElement && (prev.hidden || prev.getAttribute('aria-hidden') === 'true'))) return false;
      prev = prev.previousElementSibling;
    }
    return true;
  }
  return el.getBoundingClientRect().left < EDGE_PX;
}

function tvEntries(el: Element): LegendEntry[] {
  const back: LegendEntry = { keys: ['↩'], label: tr('Retour') };
  if (el.closest('.ctxmenu')) return [{ keys: ['▲', '▼'], label: tr('Choisir') }, { keys: ['OK'], label: tr('Valider') }, { keys: ['↩'], label: tr('Fermer') }];
  if (el.closest('#tv-rail')) return [{ keys: ['▲', '▼'], label: tr('Choisir') }, { keys: ['OK'], label: tr('Ouvrir') }, { keys: ['▶'], label: tr('Fermer le menu') }];
  if (el.closest('[data-reorder]') && el.matches('[data-tile]')) {
    return [{ keys: ['OK'], label: tr('Ouvrir') }, { keys: ['OK'], sub: tr('maintenu'), label: tr('Déplacer') }, back];
  }
  if (el.matches('[data-src-row]')) {
    return el.closest('.is-grabbed') ? [{ keys: ['▲', '▼'], label: tr('Déplacer') }, { keys: ['OK'], label: tr('Poser') }]
      : [{ keys: ['OK'], label: tr('Actions') }, back];
  }
  const out: LegendEntry[] = [];
  if (el.matches('[role="slider"]')) out.push({ keys: ['◀', '▶'], label: tr('Régler') }, { keys: ['OK'], label: tr('Valider') });
  else if (el.matches(FIELD)) out.push({ keys: ['OK'], label: tr('Écrire') });
  else {
    const t = holdable(el) ? ownTarget(el) : null;
    if (t) {
      out.push({ keys: ['OK'], label: openVerb(t.kind) }, { keys: ['OK'], sub: tr('maintenu'), label: tr('Plus d’actions') });
      if (document.documentElement.classList.contains('tv-peek-on') && t.kind === 'title') out.push({ keys: ['⏯'], label: tr('Son de l’aperçu') });
    } else out.push({ keys: ['OK'], label: tr('Valider') });
  }
  if (railOn() && nearLeftEdge(el)) out.push({ keys: ['◀'], label: tr('Menu') });
  out.push(back);
  return out;
}

function deskEntries(el: Element): LegendEntry[] {
  if (el.closest('.ctxmenu')) return [{ keys: ['↑', '↓'], label: tr('Choisir') }, { keys: ['Entrée'], label: tr('Valider') }, { keys: ['Échap'], label: tr('Fermer') }];
  if (el.matches(FIELD)) return [];
  const t = ownTarget(el);
  if (t) return [{ keys: ['Entrée'], label: openVerb(t.kind) }, { keys: ['Maj', 'F10'], label: tr('Plus d’actions') }, { keys: ['Tab'], label: tr('Suivant') }];
  return [{ keys: ['Entrée'], label: tr('Valider') }, { keys: ['Tab'], label: tr('Suivant') }];
}

export function legendFor(el: Element | null, mode: LegendMode): LegendEntry[] {
  if (!(el instanceof HTMLElement) || el === document.body) return [];
  return mode === 'tv' ? tvEntries(el) : deskEntries(el);
}

function entryHTML(e: LegendEntry): HTMLElement {
  const item = document.createElement('span');
  item.className = 'kl-item';
  for (const k of e.keys) {
    const kbd = document.createElement('kbd');
    kbd.textContent = k;
    item.appendChild(kbd);
  }
  if (e.sub) {
    const sub = document.createElement('small');
    sub.textContent = e.sub;
    item.appendChild(sub);
  }
  const label = document.createElement('span');
  label.textContent = e.label;
  item.appendChild(label);
  return item;
}

let bar: HTMLElement | null = null;
let mode: LegendMode = 'tv';
let shown = false;
let hideTimer = 0;
let lastSig = '';

const sigOf = (entries: LegendEntry[]): string =>
  entries.map((e) => e.keys.join(',') + '|' + (e.sub ?? '') + '|' + e.label).join(';');

function paint(): void {
  if (!bar) return;
  const blocked = document.body.classList.contains('modal-open');
  const entries = shown && !blocked ? legendFor(document.activeElement, mode) : [];
  const on = entries.length > 0;
  const sig = on ? sigOf(entries) : '';
  if (sig === lastSig && bar.classList.contains('is-on') === on) return;
  lastSig = sig;
  bar.replaceChildren(...entries.map(entryHTML));
  bar.classList.toggle('is-on', on);
}

function hide(): void {
  shown = false;
  clearTimeout(hideTimer);
  paint();
}

function wake(): void {
  shown = true;
  clearTimeout(hideTimer);
  hideTimer = window.setTimeout(hide, LEGEND_HIDE_MS);
  requestAnimationFrame(paint);
}

export function onLegendKey(e: KeyboardEvent, trusted = e.isTrusted): void {
  if (!trusted) return;
  if (mode === 'desk' && !DESK_NAV.has(e.key) && !shown) return;
  wake();
}

export function startKeyLegend(m: LegendMode, awake = false): void {
  if (bar) return;
  mode = m;
  bar = document.createElement('div');
  bar.className = 'key-legend';
  bar.dataset.mode = m;
  bar.setAttribute('aria-hidden', 'true');
  document.body.appendChild(bar);
  window.addEventListener('keydown', (e) => onLegendKey(e), true);
  document.addEventListener('focusin', () => { if (shown) requestAnimationFrame(paint); });
  if (m === 'desk') {
    window.addEventListener('pointerdown', hide, true);
    window.addEventListener('mousemove', (e) => { if (shown && (e.movementX || e.movementY)) hide(); }, { passive: true });
  }
  if (awake) wake();
}
