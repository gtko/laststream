import '../styles/settings-nav.css';

const ITEMS = '.set-nav-list [data-set-cat]';
const PANEL_TARGETS = 'button:not([disabled]):not([tabindex="-1"]), a[href], select:not([disabled]), input:not([disabled]):not([type="hidden"]), [tabindex="0"]';
const all = (root: ParentNode, sel: string) => Array.from(root.querySelectorAll<HTMLElement>(sel));
const shown = (el: HTMLElement) => !el.closest('[hidden]') && getComputedStyle(el).display !== 'none';

export function syncNav(el: HTMLElement | null, id: string) {
  all(el as HTMLElement, ITEMS).forEach((b) => {
    const on = b.dataset.setCat === id;
    b.setAttribute('aria-current', on ? 'true' : 'false');
    b.tabIndex = on ? 0 : -1;
  });
}

function moveFocus(list: HTMLElement[], key: string) {
  const i = list.indexOf(document.activeElement as HTMLElement);
  let n: number;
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

export function firstPanelTarget(root: HTMLElement): HTMLElement | null {
  const panel = root.querySelector<HTMLElement>('.set-panel:not([hidden])');
  return panel ? all(panel, PANEL_TARGETS).find((el) => shown(el) && !el.matches('.set-back')) ?? null : null;
}

function leavesPanel(t: Element): boolean {
  if (t.closest('input, textarea, select, [data-set-step]')) return false;
  const group = t.closest('[data-nav]');
  if (!group) return true;
  return all(group, PANEL_TARGETS).filter(shown)[0] === t;
}

const isBack = (e: KeyboardEvent) => e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack';

export function bindSettingsNav(el: HTMLElement | null, backToMenu: () => boolean) {
  const root = el as HTMLElement;
  const current = () => root.querySelector<HTMLElement>(ITEMS + '[aria-current="true"]') ?? root.querySelector<HTMLElement>(ITEMS);
  root.addEventListener('keydown', (e: KeyboardEvent) => {
    const t = e.target;
    if (!(t instanceof Element) || !t.closest('.set-page')) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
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
