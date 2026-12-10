/* Barre du haut (accueil adulte et enfant) : menu « Explorer », menu du profil, clavier, défilement.
 * Le rendu est fonctionnel : les appelants passent les indicateurs (enfant, amis, propriétaire, serveur). */
import { hasCommunity, isKidProfile, isProfileLocked, signOut } from '../data/auth';
import { feedbackAvailable } from '../data/feedback';
import { channelsOn } from '../data/flags';
import { userStore } from '../data/userStore';
import { avatarAttrs } from './avatar-art';
import { ICON } from './icons';
import { friendsButtonHTML } from './socialButton';
import { downloadsNavHTML } from './downloadBtn.js';
import { esc } from './util';
import { toast } from './dom.js';
import { t as tr } from '../i18n';

const TOP_DROP = '.topbar [data-drop]';

/** Lien d'un menu : icône + libellé. */
type NavEntry = [string, string, string, keyof typeof ICON, string];

const menuLink = (href: string, attrs: string, icon: keyof typeof ICON, label: string) =>
  '<a href="' + href + '"' + attrs + '>' + ICON[icon] + '<span>' + label + '</span></a>';

/** Menu principal : [identifiant, adresse, attributs du lien, icône, libellé].
 * Collections et Découvrir vivent dans la Recherche (vide) et sur l'accueil ; « Choisir pour moi » est le bouton « Ce soir ? ».
 * « TV » regroupe le direct, le guide, la soirée, le replay et les émissions ; « Streaming » les chaînes YouTube et Twitch
 * (seulement avec le flag « youtube-twitch »). */
const NAV_TV: NavEntry = ['tv', '#/tele', ' data-go', 'play', tr('TV')];
/** « Scènes cultes » (LAST-1728) : dans le menu principal, juste après Films, pour la mettre en avant (jamais sur le profil enfant,
 * dont la barre ne passe pas par mainNav). */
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

/** Attributs d'état du lien de la page affichée (`current` : identifiant de mainNav()). */
const currentAttrs = (id: string, current: string | undefined) => (id === current ? ' aria-current="page"' : '');

/** Entrée « Ensemble » (comptes connectés hors profil enfant) : [identifiant, adresse, attributs, icône, libellé], après Documentaires. */
const ENSEMBLE_NAV: NavEntry = ['ensemble', '#/ensemble', ' data-go', 'users', tr('Ensemble')];

/** Menu « Explorer » : les entrées hors menu principal ; sous 1220 px, les entrées du menu principal (et Ensemble si social) s'y ajoutent (classe nav-pop-compact). */
function exploreMenuHTML(idSuffix: string, current: string | undefined, social: unknown) {
  const compact = '<ul class="nav-pop-list nav-pop-compact">' +
    (social ? [...mainNav(), ENSEMBLE_NAV] : mainNav()).map(([id, href, attrs, icon, label]) => '<li>' + menuLink(href, attrs + currentAttrs(id, current), icon, label) + '</li>').join('') + '</ul>';
  const main = '<ul class="nav-pop-list">' +
    '<li>' + menuLink('#/library', ' data-libnav', 'list', tr('Ma liste')) + '</li>' +
    '<li>' + menuLink('#/calendar', ' data-calnav', 'calendar', tr('Calendrier')) + '</li>' +
    (social && hasCommunity() ? '<li>' + menuLink('#/forum', ' data-go' + currentAttrs('forum', current), 'forum', tr('Forum')) + '</li>' : '') + '</ul>';
  return '<div class="nav-drop" data-drop>' +
    '<button type="button" class="nav-drop-btn" data-drop-btn aria-expanded="false" aria-controls="nav-explore' + idSuffix + '">' + tr('Explorer') + ICON.chev + '</button>' +
    '<div class="nav-pop nav-pop-explore" id="nav-explore' + idSuffix + '" hidden>' + main + compact + '</div></div>';
}

/**
 * Liens de la barre du haut (adulte) : Séries, Films, Scènes cultes, TV, Streaming (flag), Documentaires, Ensemble (point d'accent, si `social`), puis le menu « Explorer ».
 * `current` : identifiant de l'entrée de la page affichée (soulignée, aria-current), vide sur l'accueil (le logo y ramène).
 * `social` : compte connecté hors profil enfant (voir socialAvailable).
 */
export function mainNavHTML({ current = '', idSuffix = '', social = false } = {}) {
  const ens = social
    ? '<a href="' + ENSEMBLE_NAV[1] + '"' + ENSEMBLE_NAV[2] + ' class="nav-wide nav-ens' + (current === 'ensemble' ? ' is-current' : '') + '"' + currentAttrs('ensemble', current) +
      '><span class="nav-dot" aria-hidden="true"></span>' + tr('Ensemble') + '</a>'
    : '';
  return mainNav().map(([id, href, attrs, , label]) =>
    '<a href="' + href + '"' + attrs + ' class="nav-wide' + (id === current ? ' is-current' : '') + '"' + currentAttrs(id, current) + '>' + label + '</a>').join('') +
    ens + exploreMenuHTML(idSuffix, current, social);
}

/** Bouton « Ce soir ? » (#/choisir) : un titre proposé tout de suite. Libellé masqué sur les écrans étroits (icône seule). */
const tonightButtonHTML = () =>
  '<a href="#/choisir" data-go class="nav-tonight" aria-label="' + tr('Ce soir ? Choisir pour moi') + '">' + ICON.dice + '<span>' + tr('Ce soir ?') + '</span></a>';

/**
 * Recherche (loupe, ou champ fourni par `search` : page Recherche), Amis (si social), puis l'avatar qui ouvre le menu du profil.
 * kid : profil enfant (seulement « Changer de profil »). social : bouton Amis (barre latérale, pastille). server : profil de compte (changement, déconnexion). owner : propriétaire du serveur.
 */
export function topActionsHTML({ kid = false, social = false, server = false, owner = false, search = '', idSuffix = '' } = {}) {
  const current = userStore.currentProfile();
  const name = current.name || '?';
  const initial = name.slice(0, 1).toUpperCase();
  const bg = current.avatarColor || current.avatar ? avatarAttrs(current.avatar, current.avatarColor) : '';
  // Rétrospective de l'année (LAST-1691) : mise en avant en décembre et janvier (même règle que retroYearFor de data/retro.ts,
  // recopiée ici pour ne pas charger ce module au démarrage).
  const now = new Date();
  const retroSeason = now.getMonth() === 11 || now.getMonth() === 0;
  const items = [
    kid || !retroSeason ? '' : menuLink('#/retro', ' data-go', 'star', tr('Rétrospective {year}', { year: now.getFullYear() - (now.getMonth() === 0 ? 1 : 0) })),
    kid ? '' : menuLink('#/stats', ' data-go', 'stats', tr('Statistiques')),
    kid ? '' : menuLink('#/gout', ' data-go', 'compass', tr('Carte du goût')),
    kid ? '' : menuLink('#/settings', ' data-go', 'gear', tr('Réglages')),
    owner && !kid ? menuLink('#/admin', ' data-go', 'shield', tr('Administration')) : '',
    // Feedback (LAST-1654) : seulement s'il a une destination (Sentry ou forum), jamais pour un profil enfant.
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

// ---------- Comportement ----------
const topDrops = () => Array.from(document.querySelectorAll<HTMLElement>(TOP_DROP));
const panelOf = (drop: Element) => drop.querySelector('.nav-pop') as HTMLElement;
const triggerOf = (drop: Element) => drop.querySelector('[data-drop-btn]') as HTMLElement;
const isOpen = (drop: Element) => !panelOf(drop).hidden;
/** Éléments du menu dans l'ordre affiché : les liens d'accès rapide (écrans étroits) sont en tête. */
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

/** Flèche haut/bas : passe à l'élément suivant ou précédent du menu (les éléments masqués sont ignorés). */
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
    else openDrop(drop, e.detail === 0); // clavier (Entrée, Espace) : on entre dans le menu
    return;
  }
  const sw = t.closest('[data-nav-switch]');
  if (sw) {
    e.preventDefault();
    closeAll();
    void import('./auth-ui.js').then((m) => (isKidProfile() ? m.leaveKidProfile() : m.openPicker()), () => toast(tr('Impossible de charger cet écran, vérifiez la connexion.')));
    return;
  }
  const fb = t.closest('[data-nav-feedback]');
  if (fb) {
    e.preventDefault();
    const trigger = fb.closest(TOP_DROP)?.querySelector('[data-drop-btn]') || null;
    closeAll();
    void import('./feedback.js').then((m) => m.openFeedback({ error: null, opener: trigger }), () => toast(tr('Impossible de charger cet écran, vérifiez la connexion.')));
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
    if (t.closest('a')) closeAll(); // un lien ferme le menu ; le reste du menu reste ouvert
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

/** Le focus quitte le menu : on le referme (un clic hors zone est géré par onClick). */
function onFocusOut(e: FocusEvent) {
  const open = topDrops().find(isOpen);
  if (!open) return;
  const next = e.relatedTarget;
  if (next instanceof Element && !open.contains(next)) closeDrop(open);
}

/** Fond opaque et flou dès qu'on défile ; transparent tant qu'on est en haut de page. (Plusieurs barres : accueil masqué + page Recherche.) */
export function syncTopbar() {
  const scrolled = window.scrollY > 8;
  document.querySelectorAll('.topbar').forEach((bar) => bar.classList.toggle('is-scrolled', scrolled));
}

let ready = false;
/** Branche les écouteurs une seule fois (menus, clavier, défilement). */
export function initTopnav() {
  if (ready) return;
  ready = true;
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('focusout', onFocusOut);
  window.addEventListener('scroll', syncTopbar, { passive: true });
}

initTopnav();
