import { spatialMove, type Dir } from '../remote/spatial';
import { tvRemoteAction } from './tvControls';

const DIRS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

export const isTvUi = (): boolean => document.documentElement.dataset.device === 'tv';

export function focusPlayerMain(root: HTMLElement | null): void {
  if (!root) return;
  const b = [root.querySelector<HTMLElement>('[data-pplay]'), root.querySelector<HTMLElement>('.player-top [data-pclose]')]
    .find((x) => x && !x.hidden && x.getClientRects().length > 0);
  if (b) b.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
}

function focusedIn(root: HTMLElement): HTMLElement | null {
  const a = document.activeElement;
  return a instanceof HTMLElement && root.contains(a) && a.getClientRects().length > 0 ? a : null;
}

const isVolume = (a: Element | null): a is HTMLInputElement => a instanceof HTMLInputElement && a.matches('[data-pvol]');
export const isVolumeEditing = (a: Element | null): boolean => isVolume(a) && a.dataset.tvEdit === '1';
export function setVolumeEditing(a: HTMLInputElement, on: boolean): void {
  if (on) a.dataset.tvEdit = '1';
  else delete a.dataset.tvEdit;
}
const BACK_KEYS = new Set(['Escape', 'Backspace', 'BrowserBack', 'GoBack']);

function volumeKey(a: HTMLElement | null, key: string): boolean | undefined {
  if (!isVolume(a)) return undefined;
  const editing = isVolumeEditing(a);
  if (key === 'Enter') { setVolumeEditing(a, !editing); return true; }
  if (!editing) return undefined;
  if (key === 'ArrowLeft' || key === 'ArrowRight') return false;
  if (BACK_KEYS.has(key)) { setVolumeEditing(a, false); return true; }
  setVolumeEditing(a, false);
  return undefined;
}

function moveInPlayer(root: HTMLElement, key: string): boolean {
  const a = focusedIn(root);
  if (!a) { focusPlayerMain(root); return true; }
  const dir = DIRS[key];
  if (dir) spatialMove(dir);
  return true;
}

export function playerRemoteKey(...[root, e, wasHidden, zap]: [root: HTMLElement | null, e: KeyboardEvent, wasHidden: boolean, zap: (delta: number) => void]): boolean | null {
  if (!root || e.ctrlKey || e.metaKey || e.altKey) return null;
  if (!wasHidden) {
    const v = volumeKey(focusedIn(root), e.key);
    if (v !== undefined) return v;
  }
  const ra = tvRemoteAction(e.key, wasHidden);
  if (ra === 'prev' || ra === 'next') { zap(ra === 'prev' ? -1 : 1); return true; }
  if (ra === 'wake') {
    if (!focusedIn(root)) focusPlayerMain(root);
    return true;
  }
  return ra === 'move' ? moveInPlayer(root, e.key) : null;
}
