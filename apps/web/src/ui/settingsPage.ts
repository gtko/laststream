import { isTvDevice } from './device';
import { detailEl } from './dom';
import { bindSettingsNav, syncNav } from './settings-nav';
import { bindSettingsSearch } from './settingsSearch';
import { bindSteps, syncSteps } from './settingsTvStep';
import '../styles/homeprefs.css';

const root = detailEl as HTMLElement;

export const view = { cat: 'playback', menuOnly: true, pushed: false };

function showPanel(id: string): HTMLElement | null {
  const panel = root.querySelector<HTMLElement>('#set-p-' + id);
  if (!panel) return null;
  view.cat = id;
  view.menuOnly = false;
  root.querySelectorAll<HTMLElement>('.set-panel').forEach((p) => { p.hidden = p !== panel; });
  root.querySelector('.set-page')?.classList.remove('is-menu');
  syncNav(root, id);
  if (isTvDevice()) syncSteps(root);
  return panel;
}

function setHash(id: string, push: boolean): void {
  const url = '#/settings/' + id;
  if (location.hash === url) return;
  try { history[push ? 'pushState' : 'replaceState'](history.state, '', url); } catch (_) {}
}

export function goCategory(id: string, focus = true): void {
  const fromMenu = view.menuOnly && location.hash === '#/settings';
  const panel = showPanel(id);
  if (!panel) return;
  if (fromMenu) view.pushed = true;
  setHash(id, fromMenu);
  window.scrollTo(0, 0);
  if (focus) panel.focus({ preventScroll: true });
}

export function showMenu(): void {
  view.menuOnly = true;
  view.pushed = false;
  root.querySelector('.set-page')?.classList.add('is-menu');
  window.scrollTo(0, 0);
}

export function backToMenu(): void {
  if (view.pushed) { view.pushed = false; history.back(); return; }
  showMenu();
  try { history.replaceState(history.state, '', '#/settings'); } catch (_) {}
}

export function toggleMore(btn: Element): void {
  const body = btn.closest('.set-more')?.querySelector<HTMLElement>('.set-more-c');
  if (!body) return;
  const open = btn.getAttribute('aria-expanded') !== 'true';
  btn.setAttribute('aria-expanded', String(open));
  body.hidden = !open;
  if (open && isTvDevice()) syncSteps(root);
}

export const openedMore = (): string[] => Array.from(root.querySelectorAll<HTMLElement>('.set-panel'))
  .filter((p) => p.querySelector('[data-set-more][aria-expanded="true"]')).map((p) => p.dataset.cat ?? '');

export function reopenMore(cats: string[]): void {
  cats.forEach((cat) => { const b = root.querySelector('#set-p-' + cat + ' [data-set-more]'); if (b) toggleMore(b); });
}

function openFound(cat: string, row: HTMLElement): void {
  if (!showPanel(cat)) return;
  setHash(cat, false);
  const more = row.closest<HTMLElement>('.set-more-c');
  const btn = more?.hidden ? more.closest('.set-more')?.querySelector('[data-set-more]') : null;
  if (btn) toggleMore(btn);
  if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center' });
  row.classList.add('is-found');
  setTimeout(() => row.classList.remove('is-found'), 2400);
  row.querySelector<HTMLElement>('button, select, input, a[href]')?.focus({ preventScroll: true });
}

bindSettingsNav(root, () => isTvDevice());
bindSteps(root);
bindSettingsSearch(root, openFound);

root.addEventListener('focusin', (e) => {
  if (!isTvDevice() || !(e.target instanceof Element)) return;
  const id = e.target.closest<HTMLElement>('.set-nav-list [data-set-cat]')?.dataset.setCat;
  if (id && id !== view.cat && showPanel(id)) setHash(id, false);
});
