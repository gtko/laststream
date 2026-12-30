import { reportMessage } from '../data/monitor';
import { getUiUpdateAuto, getUiUpdateNotify } from '../data/prefs';
import {
  bannerModel, checkForUpdate, checkPlayUpdate, dismiss, dismissPlay, INSTALL_MESSAGES, installUpdate, playUpdateSupported, sizeLabel,
  startPlayUpdate, updateSupported, type InstallResult, type UpdateManifest,
} from '../data/appUpdate';
import { connectShell, type ShellTransport } from '../player/shell';
import {
  applyUpdate, currentBuild, fetchDeployedBuild, isSnoozed, readSnooze, shouldShowBanner, snoozeBuild, uiUpdateActive,
} from '../data/uiUpdate';
import { t as tr } from '../i18n';

const APP_RECHECK_MS = 60 * 60 * 1000;
const FIRST_CHECK_MS = 5000;
const RECHECK_MS = 10 * 60 * 1000;
const FOCUS_MIN_MS = 60 * 1000;
const WATCH_MS = 2000;
const IDLE_AUTO_MS = 5 * 60 * 1000;
const CONFIRM_MSG = tr('La lecture sera interrompue (ta position est sauvegardée). Mettre à jour maintenant ?');
const TRIED_KEY = 'laststream.uiupdate.tried';
const ACTIVITY = ['pointerdown', 'keydown', 'touchstart', 'wheel'];

let banner: HTMLElement | null = null;

export interface UiUpdateDeps {
  active?: boolean;
  fetchBuild?: () => Promise<string | null>;
  apply?: () => unknown;
  isBusy?: () => boolean;
  isPlayerOpen?: (() => boolean) | null;
  now?: () => number;
  confirm?: (m: string) => boolean;
  current?: string;
  session?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  report?: (m: string) => void;
  firstDelay?: number;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function close() {
  if (banner) banner.remove();
  banner = null;
}

export function showUpdateBanner(manifest: UpdateManifest, deps: { install?: (m: UpdateManifest, onProgress: (p: number) => void) => Promise<InstallResult> } = {}): HTMLElement {
  close();
  const install = deps.install || installUpdate;
  const model = bannerModel(manifest);
  const root = el('div', 'upd-banner');
  root.setAttribute('role', 'status');
  const msg = el('p', 'upd-text', model.text);
  const sub = el('p', 'upd-sub', [sizeLabel(manifest.size), manifest.notes].filter(Boolean).join(' · '));
  sub.hidden = !sub.textContent;
  const info = el('div', 'upd-info');
  info.append(msg, sub);
  const go = el('button', 'upd-go', model.action);
  go.type = 'button';
  const x = el('button', 'upd-x', '×');
  x.type = 'button';
  x.setAttribute('aria-label', tr('Plus tard'));
  x.addEventListener('click', () => { dismiss(manifest); close(); });
  go.addEventListener('click', async () => {
    go.disabled = true;
    x.hidden = true;
    sub.hidden = false;
    sub.textContent = tr('Téléchargement…');
    const result = await install(manifest, (p: number) => { if (p >= 0) sub.textContent = `${tr('Téléchargement… {p} %', { p })}`; });
    if (result === 'started') {
      sub.textContent = tr('Installation : valide l’écran Android qui s’ouvre.');
      go.disabled = false;
      x.hidden = false;
      return;
    }
    sub.textContent = INSTALL_MESSAGES[result as Exclude<InstallResult, 'started'>] || INSTALL_MESSAGES.network;
    go.disabled = false;
    x.hidden = false;
  });
  root.append(info, go, x);
  document.body.append(root);
  banner = root;
  return root;
}

export function showPlayUpdateBanner(versionCode: number, deps: { start?: () => Promise<boolean> } = {}): HTMLElement {
  close();
  const start = deps.start || startPlayUpdate;
  const root = el('div', 'upd-banner');
  root.setAttribute('role', 'status');
  const info = el('div', 'upd-info');
  info.append(el('p', 'upd-text', tr('Une nouvelle version de Laststream est disponible.')));
  const go = el('button', 'upd-go', tr('Mettre à jour'));
  go.type = 'button';
  const x = el('button', 'upd-x', '×');
  x.type = 'button';
  x.setAttribute('aria-label', tr('Plus tard'));
  x.addEventListener('click', () => { dismissPlay(versionCode); close(); });
  go.addEventListener('click', async () => {
    go.disabled = true;
    const started = await start();
    go.disabled = false;
    if (started) close();
  });
  root.append(info, go, x);
  document.body.append(root);
  banner = root;
  return root;
}

export function initUpdateBanner(): () => void {
  const play = playUpdateSupported();
  if (!play && !updateSupported()) return () => {};
  let stopped = false;
  const run = async () => {
    if (banner || stopped) return;
    if (play) {
      const code = await checkPlayUpdate();
      if (code && !stopped) showPlayUpdateBanner(code);
      return;
    }
    const m = await checkForUpdate();
    if (m && !stopped) showUpdateBanner(m);
  };
  run();
  const timer = setInterval(run, APP_RECHECK_MS);
  return () => {
    stopped = true;
    clearInterval(timer);
    close();
  };
}

const busyWith = (isPlayerOpen: (() => boolean) | null | undefined) => () => {
  const tv = document.getElementById('player');
  return !!isPlayerOpen?.() || (!!tv && !tv.hidden) || !!document.fullscreenElement;
};

export function initUiUpdateBanner(deps: UiUpdateDeps = {}): { check: () => Promise<void>; refresh: () => void; destroy: () => void } | null {
  const active = deps.active ?? uiUpdateActive();
  if (!active) return null;
  const fetchBuild = deps.fetchBuild || (() => fetchDeployedBuild());
  const apply = deps.apply || (() => applyUpdate());
  const busy = deps.isBusy || busyWith(deps.isPlayerOpen);
  const now = deps.now || Date.now;
  const confirmFn = deps.confirm || ((m: string) => window.confirm(m));
  const current = deps.current ?? currentBuild();

  let pending: string | null = null;
  let root: HTMLElement | null = null;
  let watch: ReturnType<typeof setInterval> | null = null;
  let lastCheck = 0;
  let lastActivity = now();
  let blocked: string | null = null;
  let destroyed = false;

  const store = deps.session ?? globalThis.sessionStorage;
  try {
    const tried = store?.getItem(TRIED_KEY);
    if (tried && tried === current) (store as Storage).removeItem(TRIED_KEY);
    else if (tried) {
      blocked = tried;
      const warn = deps.report || ((m: string) => { try { reportMessage(m, { level: 'warning' }); } catch {} console.warn(m); });
      warn('uiupdate_auto_failed');
    }
  } catch {}

  const remove = () => { if (root) root.remove(); root = null; };
  const stopWatch = () => { if (watch) clearInterval(watch); watch = null; };

  function build() {
    const r = el('div', 'uiupd-banner');
    r.setAttribute('role', 'status');
    const info = el('div', 'upd-info');
    info.append(el('p', 'upd-text', tr('Une nouvelle version est disponible')), el('p', 'upd-sub', tr('L’interface sera rechargée sur la même page.')));
    const go = el('button', 'upd-go', tr('Mettre à jour'));
    go.type = 'button';
    const x = el('button', 'upd-later', tr('Plus tard'));
    x.type = 'button';
    go.addEventListener('click', () => {
      if (busy() && !confirmFn(CONFIRM_MSG)) return;
      go.disabled = true;
      apply();
    });
    x.addEventListener('click', () => {
      if (pending) snoozeBuild(pending, now());
      pending = null;
      stopWatch();
      remove();
    });
    r.append(info, go, x);
    return r;
  }

  const wantsWatch = () => pending !== null && (root !== null || (getUiUpdateAuto() && pending !== blocked));
  function syncWatch() {
    if (wantsWatch()) { if (!watch) watch = setInterval(refresh, WATCH_MS); } else stopWatch();
  }

  function refresh() {
    if (destroyed) return;
    if (pending === null) { syncWatch(); return; }
    if (isSnoozed(readSnooze(), pending, now())) { remove(); syncWatch(); return; }
    const hide = busy();
    if (shouldShowBanner(current, pending, getUiUpdateNotify(), null, now())) {
      if (!root) { root = build(); document.body.append(root); }
      root.hidden = hide;
    } else remove();
    if (!hide && pending !== blocked && getUiUpdateAuto() && now() - lastActivity >= IDLE_AUTO_MS) {
      stopWatch();
      try { store?.setItem(TRIED_KEY, pending); } catch {}
      apply();
      return;
    }
    syncWatch();
  }

  async function check() {
    if (!getUiUpdateNotify() && !getUiUpdateAuto()) return;
    lastCheck = now();
    const deployed = await fetchBuild();
    if (deployed === null || destroyed) return;
    pending = deployed !== current ? deployed : null;
    if (pending === null) remove();
    refresh();
  }

  const touch = () => { lastActivity = now(); };
  const listeners = new AbortController();
  const { signal } = listeners;
  ACTIVITY.forEach((t) => window.addEventListener(t, touch, { passive: true, capture: true, signal }));
  document.addEventListener('fullscreenchange', refresh, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && now() - lastCheck >= FOCUS_MIN_MS) check();
  }, { signal });
  const firstTimer = setTimeout(check, deps.firstDelay ?? FIRST_CHECK_MS);
  const recheckTimer = setInterval(check, RECHECK_MS);

  function destroy() {
    destroyed = true;
    clearTimeout(firstTimer);
    clearInterval(recheckTimer);
    stopWatch();
    listeners.abort();
    remove();
  }

  return { check, refresh, destroy };
}

const isTauriShell = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function initShellUpdateBanner(deps: { isTauri?: boolean; connect?: () => Promise<Pick<ShellTransport, 'on' | 'send'> | null> } = {}): Promise<() => void> {
  const tauri = deps.isTauri ?? isTauriShell();
  if (tauri) return () => {};
  const shell = await (deps.connect || connectShell)().catch(() => null);
  if (!shell) return () => {};
  let root: HTMLElement | null = null;
  let stopped = false;
  const remove = () => { if (root) root.remove(); root = null; };
  shell.on('autoupdater-show-notif', () => {
    if (stopped || root) return;
    const r = el('div', 'uiupd-banner');
    r.setAttribute('role', 'status');
    const info = el('div', 'upd-info');
    info.append(
      el('p', 'upd-text', tr('La nouvelle app Laststream est prête')),
      el('p', 'upd-sub', tr('L’app se ferme et l’installeur s’ouvre : suis ses étapes, ta connexion est conservée.')),
    );
    const go = el('button', 'upd-go', tr('Installer'));
    go.type = 'button';
    const later = el('button', 'upd-later', tr('Plus tard'));
    later.type = 'button';
    go.addEventListener('click', () => {
      go.disabled = true;
      shell.send('autoupdater-notif-clicked');
    });
    later.addEventListener('click', remove);
    r.append(info, go, later);
    document.body.append(r);
    root = r;
  });
  return () => { stopped = true; remove(); };
}
