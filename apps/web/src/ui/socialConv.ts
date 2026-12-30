import * as store from '../data/socialStore';
import { auth, onAuthChange } from '../data/auth';
import { registerSocialHook } from './socialHooks';
import { socialAvailable } from './socialButton';
import { renderConversationList } from './socialConvList';
import { createThread } from './socialConvThread';
import { avatarEl, h, iconBtn, SVG } from './socialConvDom';
import { MAX_TABS, MOBILE_MAX, convInfo, loadWinState, normalizeConv, saveWinState, setActiveConv } from './socialConvModel';
import { t } from '../i18n';
import type { SocialState } from '../data/socialStore';

type Deps = { launch: (...a: never[]) => unknown; toast: (m: string) => unknown };
type ThreadCtrl = ReturnType<typeof createThread> & { mode?: string };

let deps: Deps = { launch: () => undefined, toast: () => undefined };
let active: string | null = null;
let min: string[] = [];
let ctrl: ThreadCtrl | null = null;
let root: HTMLElement | null = null;
let tabsEl: HTMLElement | null = null;
let slot: HTMLElement | null = null;
let unsub: (() => void) | null = null;
let mql: MediaQueryList | null = null;
let observers: (() => void)[] = [];
let restored = false;
let offAuth: (() => void) | null = null;
let authPid: string | null = null;

const profileId = () => (auth.profile ? auth.profile.id : '');
const isMobile = () => (mql ? mql.matches : (typeof window !== 'undefined' && window.innerWidth <= MOBILE_MAX));
const persist = () => { if (!isMobile()) saveWinState(profileId(), { active, min }); };

function anchor() {
  if (!root) return;
  const sb = document.getElementById('social-sidebar');
  const w = sb && !sb.hidden ? sb.getBoundingClientRect().width : 0;
  root.style.setProperty('--cvw-right', (w + 16) + 'px');
}

function watchLayout() {
  anchor();
  const sb = document.getElementById('social-sidebar');
  if (sb && typeof MutationObserver !== 'undefined') {
    const mo = new MutationObserver(anchor);
    mo.observe(sb, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
    observers.push(() => mo.disconnect());
  }
  if (sb && typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(anchor);
    ro.observe(sb);
    observers.push(() => ro.disconnect());
  }
  window.addEventListener('resize', anchor);
  observers.push(() => window.removeEventListener('resize', anchor));
}

function ensureRoot() {
  if (root) return;
  root = h('div', 'cvw-root');
  slot = h('div', 'cvw-slot');
  tabsEl = h('div', 'cvw-tabs');
  root.append(slot, tabsEl);
  document.body.append(root);
  watchLayout();
  unsub = store.subscribe(onStore);
}

function teardownRoot() {
  if (ctrl) { ctrl.destroy(); ctrl = null; }
  if (unsub) { unsub(); unsub = null; }
  observers.forEach((f) => f());
  observers = [];
  if (root) { root.remove(); root = null; }
  slot = null;
  tabsEl = null;
  setActiveConv(null);
}

function mountActive() {
  if (ctrl && ctrl.conv === active && ctrl.mode === (isMobile() ? 'sheet' : 'window')) return;
  if (ctrl) { ctrl.destroy(); ctrl = null; }
  if (!active) return;
  const mode = isMobile() ? 'sheet' : 'window';
  ctrl = createThread({
    conv: active, mode, deps,
    onClose: () => closeConv(active),
    onMinimize: mode === 'window' ? () => minimize() : undefined,
  });
  ctrl.mode = mode;
  root!.classList.toggle('is-sheet', mode === 'sheet');
  slot!.append(ctrl.el);
  ctrl.activate();
}

function paintTabs(s = store.getState()) {
  if (!tabsEl) return;
  tabsEl.textContent = '';
  for (const conv of min) {
    const inf = convInfo(conv, s);
    const name = inf ? inf.name : t('Discussion');
    const tab = h('div', 'cvw-tab');
    const main = h('button', 'cvw-tab-main', null, { type: 'button', 'aria-label': t('Ouvrir la discussion avec {name}', { name }) + (inf && inf.unread ? t(', {unread} non lu', { unread: inf.unread }) + (inf.unread > 1 ? 's' : '') : '') });
    main.append(
      inf && inf.kind === 'group' ? avatarEl({ name, avatarColor: inf.members[0] && inf.members[0].avatarColor }, 26)
        : avatarEl({ name, avatarColor: inf && inf.avatarColor, avatar: inf && inf.avatar }, 26),
      h('span', 'cvw-tab-name', name),
    );
    if (inf && inf.unread > 0) main.append(h('span', 'cvw-badge', inf.unread > 99 ? '99+' : String(inf.unread), { 'aria-hidden': 'true' }));
    main.addEventListener('click', () => open(conv));
    const x = iconBtn('cvw-tab-x', t('Fermer la discussion avec {name}', { name }), SVG.close.replace(/width="18" height="18"/, 'width="14" height="14"'), () => closeConv(conv));
    tab.append(main, x);
    tabsEl.append(tab);
  }
}

function onStore(s: SocialState) {
  if (!socialAvailable()) { closeAll(); return; }
  if (s.me) {
    const gone = (c: string) => !convInfo(c, s);
    const known = s.conversations.length + s.groups.length + s.friends.length + s.household.length > 0;
    if (active && known && gone(active)) closeConv(active);
    const before = min.length;
    min = min.filter((c) => !known || !gone(c));
    if (min.length !== before) persist();
  }
  if (ctrl) ctrl.update(s);
  paintTabs(s);
}

function open(conv: string) {
  if (!active || active !== conv) {
    if (active && !isMobile() && !min.includes(active)) min.unshift(active);
    min = min.filter((c) => c !== conv).slice(0, MAX_TABS);
    active = conv;
  }
  if (isMobile()) min = [];
  setActiveConv(active);
  persist();
  mountActive();
  paintTabs();
  if (ctrl) ctrl.activate();
}

function minimize() {
  if (!active) return;
  min = [active, ...min.filter((c) => c !== active)].slice(0, MAX_TABS);
  active = null;
  if (ctrl) { ctrl.destroy(); ctrl = null; }
  setActiveConv(null);
  persist();
  paintTabs();
}

function closeConv(conv: string | null) {
  if (conv === active) {
    active = null;
    if (ctrl) { ctrl.destroy(); ctrl = null; }
    setActiveConv(null);
  }
  min = min.filter((c) => c !== conv);
  persist();
  paintTabs();
  if (!active && min.length === 0) teardownRoot();
}

function closeAll() {
  active = null;
  min = [];
  teardownRoot();
}

export function openConversation(arg: unknown) {
  const conv = normalizeConv(arg);
  if (!conv || !socialAvailable()) return;
  ensureRoot();
  if (!store.getState().me) Promise.resolve().then(() => store.refresh()).catch(() => undefined);
  open(conv);
}

export function resetSocialConv() {
  closeAll();
  restored = false;
  if (offAuth) { offAuth(); offAuth = null; }
  authPid = null;
  if (mql && onMql) mql.removeEventListener('change', onMql);
  mql = null;
}

function onMql() {
  if (!root) return;
  mountActive();
  paintTabs();
}

function restore() {
  if (restored || isMobile()) return;
  const saved = loadWinState(profileId());
  if (!saved.active && saved.min.length === 0) { restored = true; return; }
  const off = store.subscribe((s) => {
    if (!s.me || restored) return;
    restored = true;
    queueMicrotask(off);
    if (!socialAvailable() || root) return;
    const ok = (c: string) => !!convInfo(c, s);
    const a = saved.active && ok(saved.active) ? saved.active : null;
    const m = saved.min.filter(ok);
    if (!a && m.length === 0) return;
    ensureRoot();
    min = m;
    active = a;
    setActiveConv(active);
    mountActive();
    paintTabs(s);
  });
}

export function configureSocialConv(d: Deps) {
  deps = { launch: d.launch, toast: d.toast };
  if (typeof window !== 'undefined' && window.matchMedia && !mql) {
    mql = window.matchMedia('(max-width: ' + MOBILE_MAX + 'px)');
    mql.addEventListener('change', onMql);
  }
  authPid = profileId();
  if (!offAuth) offAuth = onAuthChange(onAuth);
  if (socialAvailable()) restore();
}

function onAuth() {
  const pid = profileId();
  if (pid === authPid) return;
  authPid = pid;
  closeAll();
  restored = false;
  if (pid && socialAvailable()) restore();
}

registerSocialHook('openConversation', openConversation);
registerSocialHook('renderConversationList', (el: HTMLElement) => renderConversationList(el, deps));
