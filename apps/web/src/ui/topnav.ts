import { hasCommunity, isKidProfile, isProfileLocked, signOut } from '../data/auth';
import { feedbackAvailable } from '../data/feedback';
import { channelsOn } from '../data/flags';
import { userStore } from '../data/userStore';
import { avatarAttrs } from './avatar-art';
import { ICON } from './icons';
import { friendsButtonHTML } from './socialButton';
import { downloadsNavHTML } from './downloadBtn';
import { esc } from './util';
import { toast } from './dom';
import { t as tr } from '../i18n';
import { initTopnavFit } from './topnavFit';

const TOP_DROP = '.topbar [data-drop]';

type NavEntry = [string, string, string, keyof typeof ICON, string];

const menuLink = (href: string, attrs: string, icon: keyof typeof ICON, label: string) =>
  '<a href="' + href + '"' + attrs + '>' + ICON[icon] + '<span>' + label + '</span></a>';

const NAV_TV: NavEntry = ['tv', '#/tele', ' data-go', 'play', tr('TV')];
const NAV_SCENES: NavEntry = ['scenes', '#/scenes', ' data-go', 'film', tr('Scènes cultes')];
const NAV_STREAMING: NavEntry = ['streaming', '#/streaming', ' data-go', 'tv', tr('Streaming')];
const mainNav = (): NavEntry[] => [
  ['series', '#/series', ' data-go', 'layers', tr('Séries')],
  ['films', '#/films', ' data-go', 'film', tr('Films')],
  NAV_SCENES,
  NAV_TV,
  ...(channelsOn() ? [NAV_STREAMING] : []),
  ['documentaires', '#/documentaires', ' data-go', 'info', tr('Documentaires')],
];

const currentAttrs = (id: string, current: string | undefined) => (id === current ? ' aria-current="page"' : '');

const ENSEMBLE_NAV: NavEntry = ['ensemble', '#/ensemble', ' data-go', 'users', tr('Ensemble')];

function exploreMenuHTML(idSuffix: string, current: string | undefined, social: unknown) {
  const compact = '<ul class="nav-pop-list nav-pop-compact" hidden>' +
    (social ? [...mainNav(), ENSEMBLE_NAV] : mainNav()).map(([id, href, attrs, icon, label]) => '<li data-nav-id="' + id + '" hidden>' + menuLink(href, attrs + currentAttrs(id, current), icon, label) + '</li>').join('') + '</ul>';
  const main = '<ul class="nav-pop-list">' +
    '<li>' + menuLink('#/library', ' data-libnav', 'list', tr('Ma liste')) + '</li>' +
    '<li>' + menuLink('#/calendar', ' data-calnav', 'calendar', tr('Calendrier')) + '</li>' +
    (social && hasCommunity() ? '<li>' + menuLink('#/forum', ' data-go' + currentAttrs('forum', current), 'forum', tr('Forum')) + '</li>' : '') + '</ul>';
  return '<div class="nav-drop" data-drop>' +
    '<button type="button" class="nav-drop-btn" data-drop-btn aria-expanded="false" aria-controls="nav-explore' + idSuffix + '">' + tr('Explorer') + ICON.chev + '</button>' +
    '<div class="nav-pop nav-pop-explore" id="nav-explore' + idSuffix + '" hidden>' + main + compact + '</div></div>';
}

export function mainNavHTML({ current = '', idSuffix = '', social = false } = {}) {
  const ens = social
    ? '<a href="' + ENSEMBLE_NAV[1] + '"' + ENSEMBLE_NAV[2] + ' data-nav-id="ensemble" class="nav-wide nav-ens' + (current === 'ensemble' ? ' is-current' : '') + '"' + currentAttrs('ensemble', current) +
      '><span class="nav-dot" aria-hidden="true"></span>' + tr('Ensemble') + '</a>'
    : '';
  return mainNav().map(([id, href, attrs, , label]) =>
    '<a href="' + href + '"' + attrs + ' data-nav-id="' + id + '" class="nav-wide' + (id === current ? ' is-current' : '') + '"' + currentAttrs(id, current) + '>' + label + '</a>').join('') +
    ens + exploreMenuHTML(idSuffix, current, social);
}

const tonightButtonHTML = () =>
  '<a href="#/choisir" data-go class="nav-tonight" aria-label="' + tr('Ce soir ? Choisir pour moi') + '">' + ICON.dice + '<span>' + tr('Ce soir ?') + '</span></a>';

export function topActionsHTML({ kid = false, social = false, server = false, owner = false, search = '', idSuffix = '' } = {}) {
  const current = userStore.currentProfile();
  const name = current.name || '?';
  const initial = name.slice(0, 1).toUpperCase();
  const bg = current.avatarColor || current.avatar ? avatarAttrs(current.avatar, current.avatarColor) : '';
  const items = [
    kid ? '' : menuLink('#/stats', ' data-go', 'stats', tr('Statistiques')),
    kid ? '' : menuLink('#/fonctions', ' data-go', 'star', tr('Fonctions et badges')),
    kid ? '' : menuLink('#/settings', ' data-go', 'gear', tr('Réglages')),
    owner && !kid ? menuLink('#/admin', ' data-go', 'shield', tr('Administration')) : '',
    !kid && feedbackAvailable() ? '<button type="button" class="nav-pop-item" data-nav-feedback>' + ICON.feedback + '<span>' + tr('Envoyer un feedback') + '</span></button>' : '',
    server && !isProfileLocked() ? '<button type="button" class="nav-pop-item" data-nav-switch>' + ICON.switch + '<span>' + tr('Changer de profil') + '</span></button>' : '',
    server && !kid ? '<button type="button" class="nav-pop-item" data-nav-logout>' + ICON.logout + '<span>' + tr('Se déconnecter') + '</span></button>' : '',
  ].join('');
  return '<div class="top-actions">' + (kid || search ? '' : tonightButtonHTML()) +
    (search || '<button type="button" class="icon-btn" data-search aria-label="' + tr('Rechercher') + '">' + ICON.search + '</button>') +
    (kid ? '' : downloadsNavHTML()) +
    (social ? friendsButtonHTML('icon-btn') : '') +
    '<div class="nav-drop nav-drop-profile" data-drop>' +
    '<button type="button" class="avatar nav-avatar" data-drop-btn aria-expanded="false" aria-controls="nav-profile' + idSuffix + '"' + bg +
    ' aria-label="' + tr('Profil {name}, menu', { name: esc(name) }) + '">' + esc(initial) + '</button>' +
    '<div class="nav-pop nav-pop-profile" id="nav-profile' + idSuffix + '" hidden>' +
    '<div class="nav-pop-who">' + esc(name) + (kid ? '<span class="nav-pop-sub">' + tr('Profil enfant') + '</span>' : '') + '</div>' +
    items + '</div></div></div>';
}

const topDrops = () => Array.from(document.querySelectorAll<HTMLElement>(TOP_DROP));
const panelOf = (drop: Element) => drop.querySelector('.nav-pop') as HTMLElement;
const triggerOf = (drop: Element) => drop.querySelector('[data-drop-btn]') as HTMLElement;
const isOpen = (drop: Element) => !panelOf(drop).hidden;
const itemsOf = (drop: Element) => Array.from(panelOf(drop).querySelectorAll<HTMLElement>('a[href], button:not([disabled])'))
  .sort((a, b) => Number(!a.closest('.nav-pop-compact')) - Number(!b.closest('.nav-pop-compact')));

function openDrop(drop: Element, focusFirst: boolean) {
  closeAll(drop);
  panelOf(drop).hidden = false;
  triggerOf(drop).setAttribute('aria-expanded', 'true');
  if (focusFirst) moveFocus(drop, 1);
}

function closeDrop(drop: Element, returnFocus = false) {
  if (!isOpen(drop)) return;
  panelOf(drop).hidden = true;
  triggerOf(drop).setAttribute('aria-expanded', 'false');
  if (returnFocus) triggerOf(drop).focus();
}

function closeAll(keep: Element | null = null) {
  topDrops().forEach((d) => { if (d !== keep) closeDrop(d); });
}

function moveFocus(drop: Element, dir: number) {
  const list = itemsOf(drop);
  const n = list.length;
  if (!n) return;
  const cur = list.indexOf(document.activeElement as HTMLElement);
  for (let k = 0; k < n; k += 1) {
    const idx = cur < 0 ? (dir > 0 ? k : n - 1 - k) : (((cur + dir * (k + 1)) % n) + n) % n;
    const cand = list[idx];
    cand.focus();
    if (document.activeElement === cand) return;
  }
}

async function onClick(e: MouseEvent) {
  const t = e.target;
  if (!(t instanceof Element)) return;
  const trigger = t.closest('.topbar [data-drop-btn]');
  if (trigger) {
    const drop = trigger.closest(TOP_DROP) as Element;
    if (isOpen(drop)) closeDrop(drop);
    else openDrop(drop, e.detail === 0);
    return;
  }
  const sw = t.closest('[data-nav-switch]');
  if (sw) {
    e.preventDefault();
    closeAll();
    void import('./auth-ui').then((m) => (isKidProfile() ? m.leaveKidProfile() : m.openPicker()), () => toast(tr('Impossible de charger cet écran, vérifiez la connexion.')));
    return;
  }
  const fb = t.closest('[data-nav-feedback]');
  if (fb) {
    e.preventDefault();
    const trigger = fb.closest(TOP_DROP)?.querySelector('[data-drop-btn]') || null;
    closeAll();
    void import('./feedback').then((m) => m.openFeedback({ error: null, opener: trigger }), () => toast(tr('Impossible de charger cet écran, vérifiez la connexion.')));
    return;
  }
  const lo = t.closest('[data-nav-logout]');
  if (lo) {
    e.preventDefault();
    closeAll();
    await signOut();
    location.hash = '#/';
    location.reload();
    return;
  }
  if (t.closest('.topbar .nav-pop')) {
    if (t.closest('a')) closeAll();
    return;
  }
  closeAll();
}

function onKeyDown(e: KeyboardEvent) {
  const open = topDrops().find(isOpen);
  if (!open) {
    const trigger = e.target instanceof Element ? e.target.closest('.topbar [data-drop-btn]') : null;
    if (trigger && e.key === 'ArrowDown') {
      e.preventDefault();
      openDrop(trigger.closest(TOP_DROP) as Element, true);
    }
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    closeDrop(open, true);
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!open.contains(document.activeElement)) return;
    e.preventDefault();
    moveFocus(open, e.key === 'ArrowDown' ? 1 : -1);
  }
}

function onFocusOut(e: FocusEvent) {
  const open = topDrops().find(isOpen);
  if (!open) return;
  const next = e.relatedTarget;
  if (next instanceof Element && !open.contains(next)) closeDrop(open);
}

export function syncTopbar() {
  const scrolled = window.scrollY > 8;
  document.querySelectorAll('.topbar').forEach((bar) => { if (bar.classList.contains('is-scrolled') !== scrolled) bar.classList.toggle('is-scrolled', scrolled); });
}

let topbarQueued = false;
function queueTopbar() {
  if (topbarQueued) return;
  topbarQueued = true;
  requestAnimationFrame(() => { topbarQueued = false; syncTopbar(); });
}

let ready = false;
export function initTopnav() {
  if (ready) return;
  ready = true;
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('focusout', onFocusOut);
  window.addEventListener('scroll', queueTopbar, { passive: true });
  initTopnavFit();
}

initTopnav();
