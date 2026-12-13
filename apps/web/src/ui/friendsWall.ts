/* Page Amis (#/friends) en mur de tuiles, variante 3 de la maquette « Refonte Amis » (2026-12-12), pareille au bureau, au
 * téléphone et à la télécommande (grille : haut / bas / gauche / droite, OK). Remplace la barre latérale comme page des amis :
 * - en tête : titre, nombre d'amis en ligne, « Messages » et « Activité » (ouvrent la barre latérale sur cet onglet) ;
 * - ajout par Nom#TAG ; demandes reçues, envoyées et demandes de rejoindre mon salon ;
 * - une tuile par ami, en fond ce qu'il regarde (sinon son dernier titre) : présents d'abord, hors ligne ensuite, grisés ;
 *   la tuile ouvre la fiche de l'ami (barre latérale), « Rejoindre » sous la tuile d'un ami qui regarde ;
 * - à côté : « Inviter un ami » (QR code du lien d'invitation + copier) et « Sur ce compte » (profils du foyer, à part).
 * Données : store social en direct (aucun polling). Tout texte venant du serveur passe par esc(). */
import '../styles/ensemble.css';
import '../styles/friendsWall.css';
import { canAdmin, isKidProfile, isServerMode } from '../data/auth';
import * as store from '../data/socialStore';
import { validateHandle } from '../data/socialV2Api';
import { detailEl, toast } from './dom';
import { teardownFiche } from './fiche';
import { brand } from './fragments';
import { tabbar } from './home';
import { ICON } from './icons';
import { copyInvite, linkOf, refreshInvites, usableInvite } from './invites.js';
import { qrSvg } from './qrcode';
import { wallSections } from './friendsWallModel';
import { ADD_ERRORS, agoText, avatarHTML, customStatusText, episodeCode, nameOf, posterSrc, shortName, socialErrorMessage } from './socialFmt';
import { socialAvailable } from './socialButton';
import { ensureSocial } from './socialHooks';
import { state } from './state.js';
import { mainNavHTML, topActionsHTML } from './topnav';
import { esc, rewriteKeepingFocus } from './util';
import { t as tr } from '../i18n';
import type { FriendRequest, FriendView } from '../data/socialV2Api';
import type { SocialState } from '../data/socialStore';
import type { WallTile } from './friendsWallModel';

type Sidebar = {
  openFriendCard: (pid: string) => void; openSidebarTab: (tab: string) => void; watchWithFriend: (pid: string) => void;
  acceptJoin: (pid: string) => unknown; declineJoin: (pid: string) => unknown;
};

const root = detailEl as HTMLElement;
const BAR_ID = '-fw';

/** Ligne sous le nom : ce qu'il regarde, son statut personnalisé, sinon sa présence (avec l'ancienneté hors ligne). */
export function tileLine(t: WallTile): string {
  const f = t.friend;
  if (t.state === 'live' && f.watching) return [f.watching.title, episodeCode(f.watching)].filter(Boolean).join(' · ');
  const cs = customStatusText(f.customStatus);
  if (cs && t.state !== 'offline') return cs;
  if (t.state === 'away') return tr('Absent');
  if (t.state === 'dnd') return tr('Ne pas déranger');
  if (t.state === 'online') return t.mediaTitle ? tr('Disponible · a vu {title}', { title: t.mediaTitle }) : tr('Disponible');
  const seen = f.lastSeen ? agoText(f.lastSeen) : '';
  return seen ? tr('Hors ligne · {seen}', { seen }) : tr('Hors ligne');
}

/** Tuile d'un ami : bouton qui ouvre sa fiche ; « Rejoindre » dessous quand il regarde un titre. */
export function tileHTML(t: WallTile): string {
  const f = t.friend;
  const pid = esc(f.pid);
  const name = shortName(f);
  const line = tileLine(t);
  const url = posterSrc(t.poster);
  const live = t.state === 'live';
  const art = '<span class="fw-art' + (url ? '' : ' no-img') + '" aria-hidden="true">' + (url ? '<img src="' + esc(url) + '" alt="" loading="lazy" decoding="async">' : '') + '</span>';
  const join = live ? '<button type="button" class="btn btn-primary fw-join" data-fw-join="' + pid + '">' + ICON.play + esc(tr('Rejoindre {name}', { name })) + '</button>' : '';
  return '<li class="fw-tile is-' + t.state + '"><button type="button" class="fw-card" data-fw-open="' + pid + '" aria-label="' + esc(name + ' · ' + line) + '">' + art +
    (live ? '<span class="fw-live">' + tr('En direct') + '</span>' : '') +
    '<span class="fw-who">' + avatarHTML(f, 'fw-av', live ? '' : t.state) + '<span class="fw-txt"><b>' + esc(name) + '</b><span>' + esc(line) + '</span></span></span></button>' + join + '</li>';
}

const actBtn = (act: string, pid: string, label: string, pri = false) =>
  '<button type="button" class="btn ' + (pri ? 'btn-primary' : 'btn-ghost') + ' fw-req-btn" data-fw-act="' + act + ':' + esc(pid) + '">' + esc(label) + '</button>';

/** Demande : avatar, nom, ce qu'elle veut, actions. */
function requestHTML(p: FriendRequest | FriendView, text: string, acts: string) {
  return '<li class="fw-req">' + avatarHTML(p, 'fw-req-av') + '<span class="fw-req-t"><b>' + esc(nameOf(p)) + '</b><span>' + esc(text) + '</span></span><span class="fw-req-acts">' + acts + '</span></li>';
}

/** Demandes : rejoindre mon salon, amitiés reçues, puis envoyées. Vide sans demande. */
export function requestsHTML(s: Pick<SocialState, 'incoming' | 'outgoing' | 'joinRequests'>): string {
  const rows = [
    ...(s.joinRequests || []).map((r) => requestHTML(r, tr('demande à rejoindre ta watch party'), actBtn('join-accept', r.pid, tr('Accepter'), true) + actBtn('join-decline', r.pid, tr('Refuser')))),
    ...s.incoming.map((r) => requestHTML(r, tr('veut devenir ton ami'), actBtn('accept', r.pid, tr('Accepter'), true) + actBtn('decline', r.pid, tr('Refuser')))),
    ...s.outgoing.map((r) => requestHTML(r, tr('demande envoyée'), actBtn('cancel', r.pid, tr('Annuler')))),
  ];
  if (!rows.length) return '';
  return '<section class="fw-sec" aria-labelledby="fw-h-req"><h2 class="fw-h" id="fw-h-req">' + tr('Demandes') + ' <em class="fw-count">' + rows.length + '</em></h2><ul class="fw-reqs">' + rows.join('') + '</ul></section>';
}

const gridHTML = (id: string, title: string, tiles: WallTile[]) => !tiles.length ? '' :
  '<section class="fw-sec" aria-labelledby="fw-h-' + id + '"><h2 class="fw-h" id="fw-h-' + id + '">' + esc(title) + ' <em class="fw-count">' + tiles.length + '</em></h2><ul class="fw-grid">' + tiles.map(tileHTML).join('') + '</ul></section>';

/** Colonne principale : demandes, amis présents, amis hors ligne ; sans ami, une invitation à en ajouter. */
export function mainHTML(s: SocialState): string {
  const w = wallSections(s);
  const empty = !w.here.length && !w.away.length;
  return requestsHTML(s) + (empty
    ? '<p class="fw-empty">' + tr('Pas encore d’ami. Ajoute quelqu’un avec son Nom#TAG, ou envoie-lui ton lien d’invitation.') + '</p>'
    : gridHTML('here', tr('En ligne'), w.here) + gridHTML('away', tr('Hors ligne'), w.away));
}

/** « Sur ce compte » : profils du foyer (ils ne sont pas des amis), un bouton chacun vers sa fiche. */
export function householdHTML(list: readonly FriendView[]): string {
  if (!list.length) return '';
  return '<section class="fw-box" aria-labelledby="fw-h-home"><h2 class="fw-box-t" id="fw-h-home">' + tr('Sur ce compte') + '</h2><p class="fw-box-s">' + tr('Les profils de ton foyer, à part de tes amis.') + '</p>' +
    '<ul class="fw-home">' + list.map((p) => '<li><button type="button" class="fw-home-p" data-fw-open="' + esc(p.pid) + '">' + avatarHTML(p, 'fw-home-av', p.status === 'offline' ? '' : p.status) +
    '<span>' + esc(shortName(p)) + '</span></button></li>').join('') + '</ul></section>';
}

/** Nombre d'amis en ligne, pour le sous-titre. */
export function subtitle(s: Pick<SocialState, 'friends'>): string {
  const on = s.friends.filter((f) => f.status !== 'offline').length;
  const all = s.friends.length;
  if (!all) return tr('Ajoute tes amis pour regarder ensemble.');
  return on ? tr('{on} en ligne sur {all}', { on, all }) : tr('{all} amis, personne en ligne pour le moment', { all });
}

function pageHTML(s: SocialState) {
  const unread = s.unread > 0 ? '<span class="soc-badge fw-badge">' + (s.unread > 99 ? '99+' : s.unread) + '</span>' : '';
  return '<div class="s-a ens-root fw-root"><header class="topbar">' + brand() + '<nav class="nav" aria-label="' + tr('Principale') + '">' + mainNavHTML({ current: 'friends', idSuffix: BAR_ID, social: true }) + '</nav>' +
    topActionsHTML({ social: true, server: isServerMode(), owner: canAdmin(), idSuffix: BAR_ID }) + '</header>' +
    '<article class="svc-page ens-page fw-page" aria-labelledby="fw-title"><header class="ens-head fw-head"><div class="ens-head-t"><h1 class="ens-title" id="fw-title" tabindex="-1">' + tr('Amis') + '</h1>' +
    '<p class="ens-sub" id="fw-sub">' + esc(subtitle(s)) + '</p></div><div class="ens-acts"><button type="button" class="btn btn-ghost" data-fw-tab="messages">' + tr('Messages') + '<span id="fw-unread">' + unread + '</span></button>' +
    '<button type="button" class="btn btn-ghost" data-fw-tab="activity">' + tr('Activité') + '</button></div></header>' +
    '<form class="fw-add" data-fw-add novalidate><label class="sr-only" for="fw-add-in">' + tr('Ajouter un ami avec son Nom#TAG') + '</label>' +
    '<input id="fw-add-in" class="fw-add-in" name="handle" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="40" placeholder="' + tr('Ajouter un ami : Nom#TAG') + '">' +
    '<button type="submit" class="btn btn-primary">' + ICON.plus + tr('Ajouter') + '</button><p class="fw-add-msg" id="fw-add-msg" role="status"></p></form>' +
    '<div class="fw-body"><div class="fw-main" id="fw-main"></div><aside class="fw-side" aria-label="' + tr('Inviter et profils du compte') + '"><section class="fw-box fw-invite" id="fw-invite" aria-labelledby="fw-h-inv"></section><div id="fw-home"></div></aside></div>' +
    '</article>' + tabbar('ensemble') + '</div>';
}

let written = '';
let subscribed = false;

/** Repeint ce qui suit le store : sous-titre, non-lus, demandes et tuiles, foyer. */
export function paintWall(s: SocialState = store.getState()) {
  if (state.kind !== 'friends' || !root.isConnected) return;
  const main = root.querySelector('#fw-main');
  if (!main) return;
  const sub = root.querySelector('#fw-sub');
  if (sub) sub.textContent = subtitle(s);
  const unread = root.querySelector('#fw-unread');
  // eslint-disable-next-line laststream/no-html-sink -- nombre seulement
  if (unread) unread.innerHTML = s.unread > 0 ? '<span class="soc-badge fw-badge">' + (s.unread > 99 ? '99+' : s.unread) + '</span>' : '';
  const html = mainHTML(s);
  if (html !== written) { written = html; rewriteKeepingFocus(main, html); }
  const home = root.querySelector('#fw-home');
  if (home) rewriteKeepingFocus(home, householdHTML(s.household));
}

/** Encadré « Inviter un ami » : QR code et bouton du premier lien encore libre, sinon le pseudo à partager. */
export function paintInvite(box: Element, link: string, id: string, me: string) {
  // eslint-disable-next-line laststream/no-html-sink -- textes traduits, pseudo et id passés par esc
  box.innerHTML = '<h2 class="fw-box-t" id="fw-h-inv">' + tr('Inviter un ami') + '</h2><div class="fw-inv"><span class="fw-qr" data-fw-qr></span><div class="fw-inv-t">' +
    '<p class="fw-box-s">' + (link ? tr('Scanne avec un téléphone ou envoie le lien : la personne arrive directement dans tes amis.') : tr('Plus de lien d’invitation libre : donne ton pseudo.')) + '</p>' +
    (link ? '<button type="button" class="btn btn-ghost fw-inv-btn" data-fw-copy="' + esc(id) + '">' + tr('Copier le lien') + '</button>' : '') +
    (me ? '<span class="fw-me">' + tr('Ton pseudo : {me}', { me: esc(me) }) + '</span>' : '') + '</div></div>';
  const slot = box.querySelector('[data-fw-qr]');
  if (slot && link) slot.appendChild(qrSvg(link, tr('QR code du lien d’invitation')));
  else if (slot) slot.remove();
}

async function loadInvite() {
  const box = root.querySelector('#fw-invite');
  if (!box) return;
  try { await refreshInvites(); } catch { /* sans lien : le pseudo suffit */ }
  const inv = usableInvite();
  const me = store.getState().me;
  if (state.kind === 'friends' && box.isConnected) paintInvite(box, inv ? linkOf(inv) : '', inv ? inv.id : '', me ? nameOf(me) : '');
}

/** Ouvre la page (route #/friends). Hors compte ou profil enfant : un message. */
export function showFriendsWall() {
  teardownFiche();
  state.kind = 'friends';
  document.title = tr('Amis · Laststream');
  written = '';
  if (!socialAvailable()) {
    // eslint-disable-next-line laststream/no-html-sink -- textes traduits seulement
    root.innerHTML = '<article class="svc-page ens-page fw-page"><header class="ens-head"><h1 class="ens-title" id="fw-title" tabindex="-1">' + tr('Amis') + '</h1></header><p class="row-msg" role="status">' +
      (isKidProfile() ? tr('Cette page n’est pas disponible sur un profil enfant.') : tr('Connecte-toi à un compte Laststream pour utiliser les fonctions sociales.')) + '</p></article>';
  } else {
    // eslint-disable-next-line laststream/no-html-sink -- gabarit : textes traduits, données passées par esc
    root.innerHTML = pageHTML(store.getState());
    paintWall();
    void ensureSocial().then(() => { if (!store.getState().me) return store.refresh(); }).then(() => { paintWall(); return loadInvite(); }, () => {});
    void store.loadActivity({ limit: 40 }).catch(() => {});
    if (!subscribed) { subscribed = true; store.subscribe((s) => paintWall(s)); }
  }
  root.querySelector<HTMLElement>('#fw-title')?.focus({ preventScroll: true });
}

const sidebar = (): Promise<Sidebar> => ensureSocial().then(() => import('./socialSidebar.js') as Promise<Sidebar>);

/** Action d'une demande (`act:pid`) : le store répond, un toast dit le résultat. */
export async function runRequest(code: string) {
  const at = code.indexOf(':');
  const act = code.slice(0, at);
  const pid = code.slice(at + 1);
  try {
    if (act === 'accept') { const f = await store.accept(pid); toast(tr('{f} est maintenant ton ami.', { f: nameOf(f) })); }
    else if (act === 'decline' || act === 'cancel') { await store.decline(pid); toast(act === 'cancel' ? tr('Demande annulée') : tr('Demande refusée')); }
    else if (act === 'join-accept') await (await sidebar()).acceptJoin(pid);
    else if (act === 'join-decline') await (await sidebar()).declineJoin(pid);
  } catch (err) {
    toast(socialErrorMessage(err));
  }
}

/** « Ajouter » : Nom#TAG validé, demande envoyée (ou ami tout de suite si l'autre l'avait déjà demandé). */
export async function addFriend(form: HTMLFormElement) {
  const input = form.elements.namedItem('handle') as HTMLInputElement | null;
  const msg = form.querySelector('.fw-add-msg');
  if (!input || !msg) return;
  const raw = input.value.trim();
  if (!raw) { input.focus(); return; }
  const h = validateHandle(raw);
  if (!h) { msg.textContent = ADD_ERRORS.invalid_handle || ''; return; }
  msg.textContent = tr('Envoi…');
  try {
    const out = await store.sendRequest(h.full);
    input.value = '';
    msg.textContent = 'friend' in out ? tr('{full} est maintenant ton ami.', { full: h.full }) : tr('Demande envoyée à {full}.', { full: h.full });
  } catch (err) {
    msg.textContent = socialErrorMessage(err);
  }
}

/** Clic dans la page : tuile (fiche de l'ami), Rejoindre, onglets de la barre, demandes, copie du lien. */
export function onWallClick(e: Event) {
  if (state.kind !== 'friends') return;
  const t = e.target instanceof Element ? e.target : null;
  const el = t && t.closest<HTMLElement>('[data-fw-open], [data-fw-join], [data-fw-tab], [data-fw-act], [data-fw-copy]');
  if (!el) return;
  e.preventDefault();
  const d = el.dataset;
  if (d.fwAct) { void runRequest(d.fwAct); return; }
  if (d.fwCopy) { void copyInvite(d.fwCopy); return; }
  void sidebar().then((m) => {
    if (d.fwOpen) m.openFriendCard(d.fwOpen);
    else if (d.fwJoin) m.watchWithFriend(d.fwJoin);
    else if (d.fwTab) m.openSidebarTab(d.fwTab);
  }, () => toast(tr('Impossible de charger les amis.')));
}

root.addEventListener('click', onWallClick);
root.addEventListener('submit', (e) => {
  const f = e.target instanceof HTMLFormElement && e.target.matches('[data-fw-add]') ? e.target : null;
  if (!f || state.kind !== 'friends') return;
  e.preventDefault();
  void addFriend(f);
});
