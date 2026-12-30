import '../styles/admin.css';
import { canAdmin } from '../data/auth';
import * as api from '../data/adminApi';
import { elevationExpiresAt, obtainElevation, setElevationPrompt } from '../data/adminApi';
import { CursorPager, fmtInt, formatCountdown } from '../data/adminModel';
import { closeAllLayers, confirmDialog, passwordDialog } from './admin-dialog';
import { closePalette, defaultActions, installPaletteShortcuts, openPalette } from './admin-palette';
import { openAccount as openAccountDrawer } from './admin/account-drawer';
import { adminErr, attempt } from './admin/common';
import { badgeShown, elevationBoxHTML, pageHTML, statusHTML } from './admin/shell';
import { findSection, SECTIONS } from './admin/sections';
import { detailEl, toast } from './dom';
import { teardownFiche } from './fiche';
import { state } from './state';
import { t as tr } from '../i18n';

type Slot = { status: string; value: unknown; error: string };
interface ShellSection { id: string; render(S: unknown): string; bind?(el: HTMLElement, ctx: unknown): void; load?(ctx: unknown, quiet: boolean): unknown }
interface AdminCtx {
  S: typeof S; sectionId: string; alive(): boolean; isCurrent(): boolean; paint(auto?: boolean): void;
  fetch(key: string, fn: () => unknown, quiet: boolean): Promise<void>; refresh(quiet?: boolean): unknown; go(sid: string): boolean;
  toast: typeof toast; confirmDialog: typeof confirmDialog; elevate(): Promise<void>; badges(): void;
}
type Kept = Map<string, { value: string; checked: boolean }>;
const sectionOf = (id: string) => findSection(id) as unknown as ShellSection | null;
const root = detailEl as HTMLElement;

const idle = (): Slot => ({ status: 'idle', value: null, error: '' });
const S = {
  sec: 'overview', range: '1h', updatedAt: 0,
  status: null as string | null, badges: { todo: null, online: null, reports: null } as Record<string, number | null>,
  ov: idle(), acc: idle(), accQuery: { q: '', status: '', order: 'newest', filter: 'all' }, accSel: new Set<string>(), accPager: new CursorPager(),
  ref: idle(), inv: idle(), invStatus: 'active', online: idle(), perf: idle(), caches: idle(), purges: {} as Record<string, unknown>, tv: idle(), rooms: idle(), reports: idle(), repStatus: 'open',
  settings: idle(), audit: idle(), auditPager: new CursorPager(), auditAction: '',
  health: idle(), traffic: idle(), live: idle(), inbox: idle(), liveAt: 0,
};
const REFRESH_MS = 30_000;
const SHELL_SECTIONS = new Set(['overview', 'inbox']);
const slots = S as unknown as Record<string, Slot>;
const tokens: Record<string, number> = {};
const ctxs = new Map<string, AdminCtx>();
let refreshTimer: ReturnType<typeof setInterval> | 0 = 0;
let tickTimer: ReturnType<typeof setInterval> | 0 = 0;
let hooked = false;
let deferred = false;

const content = () => root.querySelector<HTMLElement>('#adm-content');
const live = () => state.kind === 'admin' && !!content();
const FIELD = 'input, textarea, select';
const isField = (box: Element, node: unknown) => node instanceof HTMLElement && box.contains(node) && node.matches(FIELD);

function keepFields(el: HTMLElement) {
  const kept: Kept = new Map();
  el.querySelectorAll<HTMLInputElement>('[data-adm-focus]').forEach((n) => {
    if (isField(el, n)) kept.set(n.dataset.admFocus as string, { value: n.value, checked: n.checked });
  });
  return kept;
}

function restoreFields(el: HTMLElement, kept: Kept) {
  el.querySelectorAll<HTMLInputElement>('[data-adm-focus]').forEach((n) => {
    const k = kept.get(n.dataset.admFocus as string);
    if (!k || !isField(el, n)) return;
    if (n.type === 'checkbox' || n.type === 'radio') n.checked = k.checked;
    else n.value = k.value;
  });
}

async function fetchKey(...[id, key, fn, quiet]: [id: string, key: string, fn: () => unknown, quiet: boolean]) {
  const token = (tokens[key] = (tokens[key] || 0) + 1);
  if (!quiet || (slots[key] as Slot).status !== 'ready') { slots[key] = { status: 'loading', value: null, error: '' }; if (S.sec === id) paint(quiet); }
  try {
    const value = await fn();
    if (token !== tokens[key]) return;
    slots[key] = { status: 'ready', value, error: '' };
    if (key === 'perf' || key === 'ov') S.updatedAt = Date.now();
  } catch (err) {
    if (token !== tokens[key]) return;
    slots[key] = { status: 'error', value: null, error: adminErr(err) };
  }
  if (S.sec === id) paint(quiet);
}

function ctxOf(id: string): AdminCtx {
  let c = ctxs.get(id);
  if (!c) {
    c = {
      S,
      sectionId: id,
      alive: live,
      isCurrent: () => live() && S.sec === id,
      paint,
      fetch: (key: string, fn: () => unknown, quiet: boolean) => fetchKey(id, key, fn, quiet),
      refresh: (quiet = false) => loadSection(id, quiet),
      go: (sid: string) => setSection(sid),
      toast,
      confirmDialog,
      elevate,
      badges: updateShell,
    };
    ctxs.set(id, c);
  }
  return c;
}

function paint(auto = false) {
  const el = content();
  if (!el || !live()) return;
  const sec = sectionOf(S.sec);
  if (!sec) return;
  const active = document.activeElement;
  if (auto && isField(el, active)) { deferred = true; return; }
  deferred = false;
  const scroll = window.scrollY;
  const focusKey = active instanceof HTMLElement && el.contains(active) ? active.dataset.admFocus || '' : '';
  const kept = auto ? keepFields(el) : null;
  el.innerHTML = sec.render(S); // eslint-disable-line laststream/no-html-sink
  if (kept) restoreFields(el, kept);
  if (sec.bind) sec.bind(el, ctxOf(sec.id));
  if (focusKey) {
    const n = Array.from(el.querySelectorAll<HTMLElement>('[data-adm-focus]')).find((x) => x.dataset.admFocus === focusKey);
    if (n) n.focus({ preventScroll: true });
  }
  window.scrollTo(0, scroll);
  syncElevation();
}

function onFocusOut() {
  if (!deferred) return;
  setTimeout(() => { if (deferred && live()) paint(true); }, 0);
}

document.addEventListener('focusout', onFocusOut);

function loadSection(id: string, quiet: boolean) {
  const sec = sectionOf(id);
  return sec && sec.load ? sec.load(ctxOf(id), quiet) : undefined;
}

function setSection(id: string) {
  if (!findSection(id)) return false;
  if (id === S.sec) return true;
  S.sec = id;
  updateNav();
  paint();
  loadSection(id, true);
  const h = root.querySelector<HTMLElement>('#adm-h');
  if (h) h.focus({ preventScroll: true });
  return true;
}

function updateNav() {
  root.querySelectorAll<HTMLElement>('[data-adm-sec]').forEach((b) => {
    if (b.dataset.admSec === S.sec) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
}

function updateShell() {
  if (!live()) return;
  const st = root.querySelector<HTMLElement>('[data-adm-status]');
  if (st && st.dataset.state !== String(S.status)) st.outerHTML = statusHTML(S.status); // eslint-disable-line laststream/no-html-sink
  root.querySelectorAll<HTMLElement>('[data-adm-badge]').forEach((b) => {
    const n = S.badges[b.dataset.admBadge as string] as number;
    b.hidden = !badgeShown(n);
    b.textContent = badgeShown(n) ? fmtInt(n) : '';
  });
}

async function refreshShell() {
  const [status, inbox, online, reports] = await Promise.allSettled([api.getStatus(), api.getInbox(), api.getLive(), api.listReports('open')]);
  const val = <T>(r: PromiseSettledResult<T>) => (r.status === 'fulfilled' ? r.value : null);
  const keyOf = (r: PromiseSettledResult<unknown>): Slot => (r.status === 'fulfilled' ? { status: 'ready', value: r.value, error: '' } : { status: 'error', value: null, error: adminErr(r.reason) });
  const report = val(status);
  S.status = report && typeof report.status === 'string' ? report.status : 'unknown';
  S.health = keyOf(status);
  S.inbox = keyOf(inbox);
  S.live = keyOf(online);
  if (online.status === 'fulfilled') S.liveAt = Date.now();
  const inb = val(inbox);
  const on = val(online);
  const rep = val(reports);
  S.badges = {
    todo: inb && Number.isFinite(inb.total) ? inb.total : null,
    online: on && Number.isFinite(on.online) ? on.online : null,
    reports: rep && Array.isArray(rep.reports) ? rep.reports.length : null,
  };
  updateShell();
  if (SHELL_SECTIONS.has(S.sec)) paint(true);
}

function startTick() {
  if (tickTimer) return;
  tickTimer = setInterval(() => {
    if (!live()) { stopTick(); return; }
    syncElevation();
  }, 1000);
}

function stopTick() {
  if (tickTimer) { clearInterval(tickTimer); tickTimer = 0; }
}

function syncElevation() {
  const box = root.querySelector<HTMLElement>('[data-adm-elev]');
  if (!box) return;
  const at = elevationExpiresAt();
  if (at == null) {
    stopTick();
    if (box.dataset.state !== 'off') box.outerHTML = elevationBoxHTML(null); // eslint-disable-line laststream/no-html-sink
    return;
  }
  if (box.dataset.state !== 'on') {
    box.outerHTML = elevationBoxHTML(at); // eslint-disable-line laststream/no-html-sink
  } else {
    const t = box.querySelector('[data-adm-elev-txt]');
    if (t) t.textContent = formatCountdown(at - Date.now());
  }
  startTick();
}

async function elevate() {
  await attempt(() => obtainElevation(), toast);
  syncElevation();
}

function startRefresh() {
  if (refreshTimer) return;
  refreshTimer = setInterval(() => {
    if (!live()) { clearInterval(refreshTimer); refreshTimer = 0; stopTick(); return; }
    if (document.hidden) return;
    refreshShell();
    if (S.sec === 'performance') loadSection('performance', true);
  }, REFRESH_MS);
}

function onVisible() {
  if (document.hidden || !live()) return;
  refreshShell();
  if (S.sec === 'performance' && Date.now() - S.updatedAt > REFRESH_MS) loadSection('performance', true);
}

function onClick(e: Event) {
  const t = e.target instanceof Element ? e.target : null;
  if (!t || !t.closest('.adm-shell')) return;
  const nav = t.closest<HTMLElement>('[data-adm-sec]');
  if (nav) { e.preventDefault(); setSection(nav.dataset.admSec as string); return; }
  if (t.closest('[data-adm-reload]')) { e.preventDefault(); refreshShell(); loadSection(S.sec, false); return; }
  if (t.closest('[data-adm-palette]')) { openPalette(paletteDeps()); return; }
  if (t.closest('[data-adm-elevate]')) { e.preventDefault(); elevate(); }
}

document.addEventListener('click', onClick);

function paletteDeps() {
  const go = (sid: string) => setSection(sid);
  return {
    sections: SECTIONS,
    go,
    openAccount: (id: string) => { openAccountDrawer(ctxOf('accounts'), id); },
    actions: defaultActions({ go }),
    elevate: async () => { await obtainElevation(); syncElevation(); },
  };
}

let stopShortcuts: (() => void) | null = null;
function armShortcuts() {
  if (stopShortcuts) stopShortcuts();
  stopShortcuts = installPaletteShortcuts(
    () => { if (live()) openPalette(paletteDeps()); },
    () => live() && !document.querySelector('.adm-layer'),
  );
}

function disarmShortcuts() {
  closePalette();
  if (stopShortcuts) { stopShortcuts(); stopShortcuts = null; }
}

export function showAdmin() {
  if (!canAdmin()) { location.replace('#/'); return; }
  teardownFiche();
  state.kind = 'admin';
  document.title = tr('Administration · Laststream');
  setElevationPrompt(({ error }) => passwordDialog({ error }));
  if (!hooked) {
    hooked = true;
    window.addEventListener('hashchange', closeAllLayers);
    window.addEventListener('hashchange', () => {
      if (/^#\/admin(\/|$)/.test(location.hash)) return;
      closePalette();
      disarmShortcuts();
    });
    document.addEventListener('visibilitychange', onVisible);
  }
  root.innerHTML = pageHTML(S); // eslint-disable-line laststream/no-html-sink
  const h1 = root.querySelector<HTMLElement>('#adm-title');
  if (h1) h1.focus({ preventScroll: true });
  paint();
  loadSection(S.sec, false);
  refreshShell();
  startRefresh();
  armShortcuts();
}

export const __admin = { S, paint, loadSection, refreshShell, syncElevation, elevate, setSection, stopTick };
