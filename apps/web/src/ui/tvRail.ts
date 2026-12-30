import { canAdmin, isKidProfile, isProfileLocked, isServerMode } from '../data/auth';
import { feedbackAvailable } from '../data/feedback';
import { channelsOn } from '../data/flags';
import { getState, subscribe } from '../data/socialStore';
import { userStore } from '../data/userStore';
import { avatarAttrs } from './avatar-art';
import { avail, badgeHTML, downloadsAllowed } from './downloadBtn';
import { inProfileMode, profileMenuHTML, setProfileMode, type ProfileMenuOptions } from './tvRailProfile';
import { pushLayer } from './backStack';
import { brandMark } from './fragments';
import { ICON } from './icons';
import { friendsBadgeHTML, socialAvailable } from './socialButton';
import { DESK_RAIL } from './shellRoute';
import { esc } from './util';
import { focusFirstOnScreen } from '../remote/spatial';
import { t } from '../i18n';
import '../styles/tvRail.css';

export interface RailEntry { id: string; href: string; attrs: string; icon: keyof typeof ICON; label: string }

export interface RailOptions extends Partial<Omit<ProfileMenuOptions, 'canSwitch'>> { social: boolean; streaming: boolean; canSwitch: boolean; downloads?: boolean }

export function railEntries(o: RailOptions): RailEntry[] {
  const go = ' data-go';
  return [
    { id: 'search', href: '#/search', attrs: go, icon: 'search', label: t('Rechercher') },
    { id: 'home', href: '#/', attrs: go, icon: 'home', label: t('Accueil') },
    { id: 'tonight', href: '#/choisir', attrs: go + ' data-tvr-accent', icon: 'dice', label: t('Ce soir ?') },
    { id: 'series', href: '#/series', attrs: go, icon: 'layers', label: t('Séries') },
    { id: 'films', href: '#/films', attrs: go, icon: 'film', label: t('Films') },
    { id: 'scenes', href: '#/scenes', attrs: go, icon: 'star', label: t('Scènes cultes') },
    { id: 'tv', href: '#/tele', attrs: go, icon: 'tv', label: t('TV') },
    ...(o.streaming ? [{ id: 'streaming', href: '#/streaming', attrs: go, icon: 'party' as const, label: t('Streaming') }] : []),
    { id: 'documentaires', href: '#/documentaires', attrs: go, icon: 'compass', label: t('Documentaires') },
    ...(o.social ? [{ id: 'ensemble', href: '#/ensemble', attrs: go, icon: 'users' as const, label: t('Ensemble') },
      { id: 'friends', href: '#/friends', attrs: ' data-soc-open', icon: 'forum' as const, label: t('Amis') }] : []),
    { id: 'library', href: '#/library', attrs: ' data-libnav', icon: 'list', label: t('Ma liste') },
    ...(o.downloads ? [{ id: 'downloads', href: '#/downloads', attrs: go + ' data-dl-nav', icon: 'download' as const, label: t('Téléchargements') }] : []),
    { id: 'settings', href: '#/settings', attrs: ' data-settings', icon: 'gear', label: t('Réglages') },
  ];
}

const ROUTES: [string, string][] = [
  ['#/search', 'search'], ['#/choisir', 'tonight'], ['#/series', 'series'], ['#/films', 'films'], ['#/scenes', 'scenes'],
  ['#/tele', 'tv'], ['#/tv-live', 'tv'], ['#/streaming', 'streaming'], ['#/documentaires', 'documentaires'],
  ['#/ensemble', 'ensemble'], ['#/friends', 'friends'], ['#/library', 'library'], ['#/downloads', 'downloads'], ['#/settings', 'settings'],
  ['#/stats', 'profile'], ['#/fonctions', 'profile'], ['#/admin', 'profile'],
];

export function currentEntry(hash: string): string {
  if (hash === '' || hash === '#' || hash === '#/') return 'home';
  const hit = ROUTES.find(([p]) => hash === p || hash.startsWith(p + '/') || hash.startsWith(p + '?'));
  return hit ? hit[1] : '';
}

export function onlineCount(s: { friends: { pid: string; status: string }[]; household?: { pid: string; status: string }[] }): number {
  const on = new Set<string>();
  [...s.friends, ...(s.household || [])].forEach((f) => { if (f.status !== 'offline') on.add(f.pid); });
  return on.size;
}

const itemHTML = (e: RailEntry, current: string, online: number) => {
  const cur = e.id === current ? ' aria-current="page"' : '';
  const badge = e.id === 'ensemble' && online > 0 ? '<span class="tvr-x tvr-online">' + esc(t('{n} en ligne', { n: online })) + '</span>' : '';
  const dl = e.id === 'downloads' ? badgeHTML('tvr-badge') : e.id === 'friends' ? friendsBadgeHTML() : '';
  return '<a href="' + e.href + '"' + e.attrs + cur + ' class="tvr-i" data-tvr="' + e.id + '"' +
    ' aria-label="' + esc(e.label + (online > 0 && e.id === 'ensemble' ? ', ' + t('{n} en ligne', { n: online }) : '')) + '">' +
    '<span class="tvr-ico">' + ICON[e.icon] + (badge ? '<span class="tvr-dot" aria-hidden="true"></span>' : '') + dl + '</span>' +
    '<span class="tvr-l">' + esc(e.label) + '</span>' + badge + '</a>';
};

const profileName = () => userStore.currentProfile().name || '?';

function profileHTML(current: string) {
  const p = userStore.currentProfile();
  const name = profileName();
  const av = '<span class="tvr-ico"><span class="avatar tvr-av"' + (p.avatarColor || p.avatar ? avatarAttrs(p.avatar, p.avatarColor) : '') + '>' +
    esc(name.slice(0, 1).toUpperCase()) + '</span></span>';
  const label = '<span class="tvr-l tvr-who"><span>' + esc(name) + '</span><span class="tvr-sub">' + esc(t('Profil et compte')) + '</span></span>';
  return '<button type="button" class="tvr-i tvr-me" data-tvr-profile data-tvr="profile" aria-expanded="false"' + (current === 'profile' ? ' aria-current="page"' : '') +
    ' aria-label="' + esc(t('Profil {name}, menu', { name })) + '">' + av + label + '</button>';
}

export function railHTML(o: RailOptions, current: string, online = 0): string {
  const entries = railEntries(o);
  const bottom = new Set(['settings']);
  const main = entries.filter((e) => !bottom.has(e.id)).map((e) => itemHTML(e, current, online)).join('');
  const foot = entries.filter((e) => bottom.has(e.id)).map((e) => itemHTML(e, current, online)).join('');
  return '<div class="tvr-brand" aria-hidden="true">' + brandMark() + '<span class="wordmark">last<span class="wm-accent">stream</span></span></div>' +
    '<div class="tvr-list">' + main + '</div><div class="tvr-foot">' + foot + profileHTML(current) + '</div>' +
    profileMenuHTML({ canSwitch: o.canSwitch, server: !!o.server, owner: !!o.owner, feedback: !!o.feedback }, profileName());
}

const RAIL_ID = 'tv-rail';
const rail = () => document.getElementById(RAIL_ID);
const items = (r: HTMLElement) => Array.from(r.querySelectorAll<HTMLElement>('a.tvr-i, button.tvr-i')).filter((el) => !el.closest('[hidden]'));
const inRail = (el: unknown): el is Element => el instanceof Element && !!el.closest('#' + RAIL_ID);

let lastOutside: HTMLElement | null = null;
let releaseBack: (() => void) | null = null;
let online = 0;
let wired = false;

const options = (): RailOptions => ({
  social: socialAvailable(), streaming: channelsOn(), canSwitch: isServerMode() && !isProfileLocked(), downloads: downloadsAllowed() && avail().ok,
  server: isServerMode(), owner: canAdmin(), feedback: feedbackAvailable(),
});

const tvMode = () => document.documentElement.dataset.device === 'tv';

const desk = () => typeof matchMedia === 'function' && matchMedia(DESK_RAIL).matches;

const wanted = () => !isKidProfile() && (tvMode() || desk());

function paint() {
  const r = rail();
  if (!r) return;
  const current = currentEntry(location.hash);
  if (r.contains(document.activeElement)) {
    items(r).forEach((el) => { if (el.dataset.tvr === current) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); });
    return;
  }
  const html = railHTML(options(), current, online);
  if (r.innerHTML === html) return;
  // eslint-disable-next-line laststream/no-html-sink
  r.innerHTML = html;
  r.classList.remove('is-profile');
}

function setOpen(open: boolean) {
  const r = rail();
  if (!r || r.classList.contains('is-open') === open) return;
  r.classList.toggle('is-open', open);
  if (!open) setProfileMode(r, false);
  document.documentElement.classList.toggle('tv-rail-open', open);
  if (open) releaseBack = pushLayer(() => { releaseBack = null; leaveRail(); });
  else if (releaseBack) { releaseBack(); releaseBack = null; }
}

export function openTvRail(): boolean {
  const r = rail();
  const modal = document.getElementById('modal');
  if (!r || r.hidden || (modal && !modal.hidden) || document.querySelector('.sh-veil')) return false;
  const list = items(r);
  const target = list.find((el) => el.getAttribute('aria-current') === 'page') || list.find((el) => el.dataset.tvr === 'home') || list[0];
  if (!target) return false;
  target.focus();
  return r.contains(document.activeElement);
}

function leaveRail() {
  setOpen(false);
  const back = lastOutside;
  if (back && back.isConnected && back.getClientRects().length) back.focus();
  else focusFirstOnScreen();
}

const step = (r: HTMLElement, dir: number) => {
  const list = items(r);
  const i = list.indexOf(document.activeElement as HTMLElement);
  const next = list[Math.min(list.length - 1, Math.max(0, i + dir))];
  if (next && next !== document.activeElement) next.focus();
};

const BACK_KEYS = new Set(['Escape', 'GoBack', 'BrowserBack']);

function railAction(r: HTMLElement, k: string): (() => void) | null {
  if (inProfileMode(r) && (k === 'ArrowLeft' || BACK_KEYS.has(k))) return () => closeProfile(r, true);
  if (k === 'ArrowUp' || k === 'ArrowDown') return () => step(r, k === 'ArrowDown' ? 1 : -1);
  if (k === 'ArrowRight' || BACK_KEYS.has(k)) return leaveRail;
  return k === 'ArrowLeft' ? () => undefined : null;
}

function onKey(e: KeyboardEvent) {
  const r = rail();
  if (!r || !inRail(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
  const act = railAction(r, e.key);
  if (!act) return;
  act();
  e.preventDefault();
  e.stopPropagation();
}

function onFocusIn(e: FocusEvent) {
  if (inRail(e.target)) { setOpen(true); return; }
  if (e.target instanceof HTMLElement && e.target !== document.body) lastOutside = e.target;
  setOpen(false);
}

function openProfile(r: HTMLElement, focus: boolean) {
  setProfileMode(r, true);
  r.classList.add('is-open');
  if (focus) r.querySelector<HTMLElement>('.tvr-plist .tvr-i')?.focus();
}

function closeProfile(r: HTMLElement, focus: boolean) {
  setProfileMode(r, false);
  if (focus) r.querySelector<HTMLElement>('[data-tvr-profile]')?.focus();
}

function onProfileClick(e: MouseEvent): boolean {
  const r = rail();
  const el = e.target as Element;
  const back = el.closest('[data-tvr-back]');
  if (!r || (!back && !el.closest('[data-tvr-profile]'))) return false;
  e.preventDefault();
  const kbd = tvMode() || e.detail === 0;
  if (back) closeProfile(r, kbd); else openProfile(r, kbd);
  return true;
}

function onHover(e: MouseEvent) {
  const r = rail();
  if (!r || tvMode()) return;
  if (e.type === 'mouseenter') { r.classList.add('is-open', 'is-hover'); return; }
  if (!r.classList.contains('is-hover')) return;
  r.classList.remove('is-hover');
  if (r.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  setOpen(false);
  r.classList.remove('is-open');
  setProfileMode(r, false);
}

function onClick(e: MouseEvent) {
  if (!inRail(e.target) || !(e.target as Element).closest('.tvr-i')) return;
  if (onProfileClick(e)) return;
  lastOutside = null;
  setOpen(false);
  rail()?.classList.remove('is-open', 'is-hover');
  (document.activeElement as HTMLElement | null)?.blur();
  if (!tvMode()) return;
  window.setTimeout(() => { if (document.activeElement === document.body || !document.activeElement) focusFirstOnScreen(); }, 700);
}

export function mountTvRail(): void {
  const sync = () => {
    let r = rail();
    if (!wanted()) {
      if (r) r.hidden = true;
      document.documentElement.classList.remove('has-tv-rail');
      return;
    }
    if (!r) {
      r = document.createElement('nav');
      r.id = RAIL_ID;
      r.className = 'tv-rail';
      r.setAttribute('aria-label', t('Menu principal'));
      r.addEventListener('keydown', onKey);
      r.addEventListener('click', onClick);
      r.addEventListener('mouseenter', onHover);
      r.addEventListener('mouseleave', onHover);
      document.body.appendChild(r);
    }
    r.hidden = false;
    document.documentElement.classList.add('has-tv-rail');
    paint();
  };
  sync();
  if (wired) return;
  wired = true;
  window.addEventListener('hashchange', sync);
  if (typeof matchMedia === 'function') matchMedia(DESK_RAIL).addEventListener?.('change', sync);
  document.addEventListener('focusin', onFocusIn);
  subscribe((s) => { const n = onlineCount(s); if (n !== online) { online = n; paint(); } });
  online = onlineCount(getState());
  paint();
}
