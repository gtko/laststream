/* Rangées de l'accueil posées dans l'ordre du profil (data/homeLayout.ts) : chaque emplacement est enveloppé dans un
 * bloc `.hb[data-hb]` que l'éditeur et le menu « ⋯ » d'une rangée déplacent ou retirent. Les rangées masquées ne sont
 * pas posées du tout : leur module ne trouve pas son emplacement et ne charge rien.
 * Mode TV : virtualisation fenêtrée (active ± 3 rangées hydratées), déchargement des <img> hors écran via data-vsrc,
 * et purge immédiate sur l'évènement `ls-trim-memory` (pression mémoire Android LMK). */
import { getLayout, visibleOrder, type HomeLayout } from '../data/homeLayout';
import { t as tr } from '../i18n';

export interface HomeAvail {
  social: boolean;
  channels: boolean;
  ghost?: (id: string, title?: string) => string;
}

/** Rangées de l'application proposées sur cet accueil (amis et chaînes selon le compte et les réglages). */
export function availableBlocks(o: HomeAvail): string[] {
  const off = new Set([...(o.social ? [] : ['social']), ...(o.channels ? [] : ['chan'])]);
  return ['cont', 'scenes', 'later', 'chan', 'social', 'follow', 'ai', 'top', 'svc', 'ed', 'feat', 'wk', 'up', 'live', 'tonight', 'shows', 'reg', 'col', 'lib'].filter((id) => !off.has(id));
}

/** L'encart promotionnel suit la troisième rangée affichée. */
const PROMO_AFTER = 3;
/** Rayon de rangées hydratées autour de la rangée active en mode TV (active ± 3). */
export const HOME_WINDOW_RADIUS = 3;

const wrap = (id: string, inner: string): string => '<div class="hb" data-hb="' + id + '">' + inner + '</div>';
const customSlot = (id: string): string => '<div id="hc-' + id + '" class="hc-slot" data-hc="' + id + '"></div>';

/** Bouton d'entrée de l'éditeur, en bas de l'accueil. */
export const editEntryHTML = (): string =>
  '<div class="hb-edit"><a class="btn btn-ghost hb-edit-btn" href="#/accueil/modifier" data-go>' +
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>' +
  tr('Personnaliser l’accueil') + '</a></div>';

/**
 * HTML des rangées dans l'ordre du profil. `slots` : contenu de chaque rangée de l'application (emplacement vide ou
 * rangée déjà rendue). L'encart promotionnel (`promo`) suit la troisième rangée affichée.
 */
export function arrangeHome(slots: Record<string, string>, avail: HomeAvail, promo: string, layout: HomeLayout = getLayout()): string {
  const ids = visibleOrder(layout, availableBlocks(avail));
  const custom = new Map(layout.rows.map((r) => [r.id, r.title]));
  const parts = ids.map((id) => wrap(id, (custom.has(id) ? customSlot(id) : (slots[id] ?? '')) + (avail.ghost?.(id, custom.get(id)) ?? '')));
  parts.splice(Math.min(PROMO_AFTER, parts.length), 0, promo);
  return parts.join('') + editEntryHTML();
}

// ---------- Virtualisation verticale des rangées de l'accueil & déchargement mémoire TV ----------
function unloadBlock(block: HTMLElement): void {
  if (block.dataset.virt !== '1') {
    const h = block.offsetHeight;
    if (h > 0) block.style.minHeight = h + 'px';
    block.dataset.virt = '1';
    block.style.contentVisibility = 'hidden';
  }
  block.querySelectorAll<HTMLImageElement>('img[src]').forEach((img) => {
    const src = img.getAttribute('src');
    if (!src) return;
    img.dataset.vsrc = src;
    img.removeAttribute('src');
  });
}

function hydrateBlock(block: HTMLElement): void {
  if (block.dataset.virt === '1') {
    delete block.dataset.virt;
    block.style.removeProperty('content-visibility');
    block.style.removeProperty('min-height');
  }
  block.querySelectorAll<HTMLImageElement>('img[data-vsrc]').forEach((img) => {
    const src = img.dataset.vsrc;
    if (src) img.setAttribute('src', src);
    delete img.dataset.vsrc;
  });
}

function homeBlocksOf(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.hb'));
}

/** Maintient hydratées les rangées dans `[activeIdx - radius, activeIdx + radius]` et décharge les <img> au-delà. */
export function syncHomeWindow(root: ParentNode, activeIdx: number, radius = HOME_WINDOW_RADIUS): void {
  const blocks = homeBlocksOf(root);
  blocks.forEach((b, i) => {
    if (Math.abs(i - activeIdx) <= radius) hydrateBlock(b);
    else unloadBlock(b);
  });
}

/** Purge immédiate des <img> hors fenêtre (pression mémoire Android `ls-trim-memory`). */
export function purgeOffscreenImages(root: ParentNode, activeIdx: number, keepRadius = 1): void {
  syncHomeWindow(root, activeIdx, keepRadius);
}

let virtWired = false;
let virtRoot: HTMLElement | null = null;
let virtActiveIdx = 0;

function activeBlockIndex(root: ParentNode, el: Element | null): number {
  const block = el?.closest<HTMLElement>('.hb');
  if (!block) return virtActiveIdx;
  const idx = homeBlocksOf(root).indexOf(block);
  return idx >= 0 ? idx : virtActiveIdx;
}

/** Branche la virtualisation de l'accueil en mode TV et l'écoute de `ls-trim-memory`. */
export function initHomeVirtualizer(appRoot: HTMLElement): void {
  virtRoot = appRoot;
  virtActiveIdx = 0;
  if (document.documentElement.dataset.device === 'tv') syncHomeWindow(appRoot, 0);
  if (virtWired) return;
  virtWired = true;
  document.addEventListener('focusin', (e) => {
    if (!virtRoot || document.documentElement.dataset.device !== 'tv') return;
    if (!(e.target instanceof Element) || !virtRoot.contains(e.target)) return;
    const idx = activeBlockIndex(virtRoot, e.target);
    if (idx === virtActiveIdx) return;
    virtActiveIdx = idx;
    syncHomeWindow(virtRoot, idx);
  });
  document.addEventListener('ls-hydrate-block', (e) => {
    if (e.target instanceof HTMLElement && e.target.classList.contains('hb')) hydrateBlock(e.target);
  });
  window.addEventListener('ls-trim-memory', () => {
    if (virtRoot) purgeOffscreenImages(virtRoot, virtActiveIdx, 1);
  });
}
