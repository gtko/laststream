import { pickNext, type Box, type Dir } from '../remote/spatial';

type TvFocus = 'none' | 'seek' | 'control';

type TvAction =
  | { type: 'seek'; by: number; reveal: boolean }
  | { type: 'reveal' }
  | { type: 'toggle-play'; reveal: boolean }
  | { type: 'move'; dir: Dir };

const DIRS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

export function tvPlayerKey(key: string, ctx: { uiShown: boolean; focus: TvFocus; pending?: boolean }, step: number): TvAction | null {
  const ok = key === 'Enter' || key === 'Select';
  const dir = DIRS[key];
  if (!ok && !dir) return null;
  if (ctx.pending && ctx.focus === 'none') return { type: 'reveal' };
  const free = !ctx.uiShown || ctx.focus !== 'control';
  if (ok) return free ? { type: 'toggle-play', reveal: true } : null;
  return free ? freeArrow(dir as Dir, step, ctx.focus === 'seek') : { type: 'move', dir: dir as Dir };
}

function freeArrow(dir: Dir, step: number, onSeek: boolean): TvAction {
  if (!onSeek) return { type: 'reveal' };
  if (dir === 'left' || dir === 'right') return { type: 'seek', by: dir === 'left' ? -step : step, reveal: true };
  return { type: 'move', dir };
}

export function tvBackStep(ctx: { panelOpen: boolean; uiShown: boolean }): 'panel' | 'hide' | 'leave' {
  if (ctx.panelOpen) return 'panel';
  if (ctx.uiShown) return 'hide';
  return 'leave';
}

export const isTvMode = (): boolean => typeof document !== 'undefined' && document.documentElement.dataset.device === 'tv';

const CONTROLS = '.lp-top button, .lp-seek, .lp-bottom button, .lp-skip, .lp-skipno, .lp-next button, .lp-endrow button, .lp-resume button, .lp-error button, .lp-watchchip button';
const PRIORITY = ['.lp-resume button', '.lp-error button', '.lp-next button', '.lp-endrow button', '.lp-skip'];

const box = (el: Element): Box => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; };

function shown(el: HTMLElement): boolean {
  if (el.closest('[hidden], [inert], .lp-center') || (el as HTMLButtonElement).disabled) return false;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  const cs = getComputedStyle(el);
  return cs.display !== 'none' && cs.visibility !== 'hidden';
}

function tvControls(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(CONTROLS)].filter(shown);
}

export function tvFocusOf(root: HTMLElement): TvFocus {
  const a = document.activeElement;
  if (!(a instanceof HTMLElement) || !root.contains(a)) return 'none';
  if (a.matches('.lp-seek')) return 'seek';
  return a.matches(CONTROLS) && shown(a) ? 'control' : 'none';
}

const focusVisible = (el: HTMLElement): void => el.focus({ preventScroll: true, focusVisible: true } as FocusOptions);

export function pendingCard(root: HTMLElement): boolean {
  return [...root.querySelectorAll<HTMLElement>('.lp-resume button, .lp-error button')].some(shown);
}

export function focusDefault(root: HTMLElement): void {
  const first = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)].find(shown);
  const target = PRIORITY.map(first).find(Boolean) ?? first('.lp-row [data-role="play"]') ?? tvControls(root)[0];
  if (target) focusVisible(target);
}

export function moveTvFocus(root: HTMLElement, dir: Dir): boolean {
  const all = tvControls(root);
  const cur = document.activeElement instanceof HTMLElement ? all.indexOf(document.activeElement) : -1;
  if (cur < 0) { focusDefault(root); return true; }
  if (dir === 'down' && all[cur]?.matches('.lp-seek')) {
    const play = all.find((el) => el.matches('.lp-row [data-role="play"]'));
    if (play) { focusVisible(play); return true; }
  }
  const from = box(all[cur] as HTMLElement);
  const sameLine = (b: Box) => b.top < from.top + from.height && b.top + b.height > from.top;
  const others = all.filter((el, i) => i !== cur && (dir === 'up' || dir === 'down' || sameLine(box(el))));
  const i = pickNext(from, others.map(box), dir);
  if (i < 0) return false;
  focusVisible(others[i] as HTMLElement);
  return true;
}

export interface TvPlayerOps { ready: boolean; togglePlay(): void; seekBy(by: number): void; wake(): void }

export function runTvAction(root: HTMLElement, action: TvAction, ops: TvPlayerOps): void {
  ops.wake();
  if (action.type === 'move') { moveTvFocus(root, action.dir); return; }
  if (action.type === 'seek') {
    if (ops.ready) ops.seekBy(action.by);
    if (tvFocusOf(root) !== 'seek') root.querySelector<HTMLElement>('.lp-seek')?.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
    return;
  }
  if (action.type === 'toggle-play' && ops.ready) ops.togglePlay();
  if (tvFocusOf(root) === 'none') focusDefault(root);
}
