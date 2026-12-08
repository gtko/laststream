/* Menu « ⋯ » du titre d'une rangée de l'accueil : monter, descendre, masquer (avec « Annuler »), retirer une rangée
 * ajoutée, ou ouvrir l'éditeur complet. Le changement est appliqué tout de suite dans la page, sans la redessiner. */
import '../styles/homeRowMenu.css';
import { getLayout, removeRow, saveLayout, setHidden, consumeLayoutDirty, fullOrder, type HomeLayout } from '../data/homeLayout';
import { availableBlocks } from './homeBlocks';
import { toast } from './dom.js';
import { t as tr } from '../i18n';

export interface MenuDeps {
  /** Redessine tout l'accueil (annulation d'un masquage). */
  rerender: () => void;
  social: boolean;
  channels: boolean;
}

const DOTS = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';

let openMenu: HTMLElement | null = null;
let opener: HTMLElement | null = null;

/** Blocs affichés de l'accueil, dans l'ordre de la page. */
const blocksOf = (rows: Element): HTMLElement[] => Array.from(rows.querySelectorAll<HTMLElement>(':scope > .hb[data-hb]'));

/** Pose un bouton « ⋯ » sur le titre de chaque rangée qui en a un et n'en a pas encore. */
export function decorate(rows: Element): void {
  for (const hb of blocksOf(rows)) {
    const h = hb.querySelector('h2.row-title');
    if (!h || h.querySelector('.hb-more')) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'hb-more';
    b.dataset.hbMore = hb.dataset.hb;
    b.setAttribute('aria-haspopup', 'menu');
    b.setAttribute('aria-label', tr('Options de la rangée {title}', { title: (h.textContent ?? '').trim() }));
    // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
    b.innerHTML = DOTS;
    h.appendChild(b);
  }
}

export function closeRowMenu(focusBack = true): void {
  if (!openMenu) return;
  openMenu.remove();
  openMenu = null;
  opener?.setAttribute('aria-expanded', 'false');
  if (focusBack) opener?.focus({ preventScroll: true });
  opener = null;
}

const item = (act: string, label: string): string => '<button type="button" role="menuitem" class="hb-mi" data-hb-act="' + act + '">' + label + '</button>';

function menuHTML(id: string, l: HomeLayout): string {
  const custom = l.rows.some((r) => r.id === id);
  return item('up', tr('Monter')) + item('down', tr('Descendre')) + item('hide', tr('Masquer cette rangée')) +
    (custom ? item('remove', tr('Retirer cette rangée')) : '') + '<hr class="hb-sep">' + item('edit', tr('Modifier tout l’accueil…'));
}

/** Ouvre le menu d'une rangée sous son bouton « ⋯ ». */
export function openRowMenu(btn: HTMLElement, deps: MenuDeps): void {
  closeRowMenu(false);
  const id = btn.dataset.hbMore ?? '';
  const menu = document.createElement('div');
  menu.className = 'hb-menu';
  menu.setAttribute('role', 'menu');
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
  menu.innerHTML = menuHTML(id, getLayout());
  const r = btn.getBoundingClientRect();
  menu.style.top = String(r.bottom + window.scrollY + 6) + 'px';
  menu.style.left = String(Math.max(8, r.left + window.scrollX - 8)) + 'px';
  document.body.appendChild(menu);
  openMenu = menu;
  opener = btn;
  btn.setAttribute('aria-expanded', 'true');
  menu.addEventListener('click', (e) => {
    const act = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-hb-act]')?.dataset.hbAct : undefined;
    if (act) void runAction(act, id, btn, deps);
  });
  menu.addEventListener('keydown', (e) => menuKeys(e, menu));
  menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  menu.scrollIntoView?.({ block: 'nearest' });
}

/** Flèches haut et bas dans le menu, Échap pour le fermer. */
function menuKeys(e: KeyboardEvent, menu: HTMLElement): void {
  const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  const i = items.indexOf(document.activeElement as HTMLElement);
  if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack') closeRowMenu();
  else if (e.key === 'ArrowDown') items[(i + 1) % items.length]?.focus();
  else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length]?.focus();
  else return;
  e.preventDefault();
  e.stopPropagation();
}

/** Échange un bloc avec son voisin affiché (`delta` = -1 ou 1) dans la page. Renvoie l'id du voisin. */
function swapInPage(hb: HTMLElement, delta: number): string | undefined {
  const list = blocksOf(hb.parentElement as Element);
  const other = list[list.indexOf(hb) + delta];
  if (!other) return undefined;
  if (delta < 0) other.before(hb);
  else other.after(hb);
  hb.scrollIntoView?.({ block: 'nearest' });
  return other.dataset.hb;
}

/** Échange deux rangées dans la disposition : celle que la page montre comme voisine, même si une rangée vide la sépare. */
function swapIds(l: HomeLayout, avail: readonly string[], a: string, b: string): HomeLayout {
  const all = fullOrder(l, avail);
  const i = all.indexOf(a);
  const j = all.indexOf(b);
  if (i === -1 || j === -1) return l;
  all[i] = b;
  all[j] = a;
  return { ...l, order: all };
}

async function persist(l: HomeLayout): Promise<void> {
  await saveLayout(l);
  consumeLayoutDirty(); // la page est déjà à jour : pas de nouveau rendu au retour
}

async function runAction(act: string, id: string, btn: HTMLElement, deps: MenuDeps): Promise<void> {
  const hb = btn.closest<HTMLElement>('.hb');
  closeRowMenu(act !== 'hide' && act !== 'remove');
  if (act === 'edit') { location.hash = '#/accueil/modifier'; return; }
  if (!hb) return;
  const avail = availableBlocks(deps);
  const l = getLayout();
  if (act === 'up' || act === 'down') {
    const delta = act === 'up' ? -1 : 1;
    const other = swapInPage(hb, delta);
    if (other) await persist(swapIds(l, avail, id, other));
    btn.focus({ preventScroll: true });
    return;
  }
  const title = (hb.querySelector('h2.row-title')?.textContent ?? '').trim();
  hb.remove();
  if (act === 'remove') { await persist(removeRow(l, id)); toast(tr('Rangée retirée')); return; }
  await persist(setHidden(l, id, true));
  toast(tr('« {title} » est masquée', { title }), {
    ms: 6000,
    action: { label: tr('Annuler'), run: () => { void persist(setHidden(getLayout(), id, false)).then(deps.rerender); } },
  });
}

/** Branche les menus « ⋯ » sur les rangées de l'accueil (rangées remplies plus tard comprises). Renvoie l'arrêt. */
export function mountRowMenus(rows: Element, deps: MenuDeps): () => void {
  decorate(rows);
  let queued = false;
  const mo = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; decorate(rows); });
  });
  mo.observe(rows, { childList: true, subtree: true });
  const onClick = (e: Event): void => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>('.hb-more') : null;
    if (b) { e.preventDefault(); e.stopPropagation(); openRowMenu(b, deps); }
  };
  const onDocClick = (e: Event): void => {
    if (openMenu && e.target instanceof Node && !openMenu.contains(e.target) && !(e.target instanceof Element && e.target.closest('.hb-more'))) closeRowMenu(false);
  };
  rows.addEventListener('click', onClick);
  document.addEventListener('click', onDocClick);
  return () => { mo.disconnect(); rows.removeEventListener('click', onClick); document.removeEventListener('click', onDocClick); closeRowMenu(false); };
}
