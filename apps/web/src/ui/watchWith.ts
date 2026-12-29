/* Feuille « Avec qui ? » de la fiche d'un titre (LAST-199 lot B, refonte « Avec qui ? » de la maquette « Refonte Amis », 2026-12-12) :
 * les amis classés pour CE titre, avec la raison en clair (dans un salon, le regarde, l'a dans sa liste, l'a commencé, en ligne,
 * a adoré, l'a déjà vu, hors ligne ; voir withWhoModel). Un ami dans un salon ou qui regarde déjà ce titre se rejoint ; les autres
 * se cochent (bouton à bascule, OK à la télécommande) puis « Lancer avec … » ouvre la boîte « Watch party » avec eux déjà cochés.
 * « Planifier une soirée » ouvre la feuille de création, titre prérempli. Présence : socialStore ; salons d'amis : mêmes règles que
 * la page Ensemble (hostFriend, friendRooms). Réservée à un compte connecté, profil adulte. Feuille basse sur mobile. */
import { auth } from '../data/auth';
import { friendName } from '../data/homeSocial';
import { eveningsAvailable } from '../data/eveningsStore';
import { listParties } from '../data/socialApi';
import { getState, loadActivity, requestJoin, subscribe } from '../data/socialStore';
import { userStore } from '../data/userStore';
import { toast } from './dom';
import { openEveningForm } from './eveningForm';
import { friendRooms } from './homeSocialRows';
import { hostFriend } from './parties';
import { sortedFriends } from './partyfriends';
import { launchWith } from './partylaunch';
import { openSheet } from './sheet';
import { agoText, avatarHTML, socialErrorMessage } from './socialFmt';
import { esc, rewriteKeepingFocus } from './util';
import { isPickable, launchLabel, whoRows } from './withWhoModel';
import { t as tr } from '../i18n';
import type { Json } from '../data/lt';
import type { FriendV3 } from '../data/socialV3Api';
import type { WhoMedia, WhoRow } from './withWhoModel';
import '../styles/evenings.css';

/** Salon ouvert, tel que renvoyé par la liste des salons. */
type Room = Json;
/** Titre de la fiche. */
type Model = { name?: string; type?: string; id?: number | string; key?: string; posterPath?: string | null };

/** Amis montrés au plus. */
const ROWS_MAX = 12;

/** Amis invitables : mes amis et les profils de mon foyer (jamais les amis en sourdine, écartés par whoRows). */
const friendsNow = () => sortedFriends();

/** Salon ouvert par ami (pid → id du salon), d'après les salons d'amis. */
export function roomsByFriend(friends: FriendV3[], rooms: Room[]): Map<string, string> {
  const byPid = new Map<string, string>();
  for (const r of friendRooms(rooms, friends)) {
    const f = hostFriend(r.host, friends);
    if (f && !byPid.has(f.pid)) byPid.set(f.pid, String(r.id));
  }
  return byPid;
}

/** Raison en clair d'une ligne. */
export function reasonText(r: WhoRow): string {
  switch (r.reason) {
    case 'room': return tr('Dans un salon, rejoins-le');
    case 'watching': return tr('Le regarde en ce moment');
    case 'listed': return tr('L’a dans sa liste');
    case 'started': return tr('L’a commencé');
    case 'online': return tr('En ligne, pas encore vu');
    case 'loved': return tr('A adoré ({r}/5) · déjà vu', { r: String(r.rating).replace('.', ',') });
    case 'seen': return tr('L’a déjà vu');
    default: return r.friend.lastSeen ? tr('Hors ligne · {seen}', { seen: agoText(r.friend.lastSeen) }) : tr('Hors ligne');
  }
}

/** Ligne : bouton à bascule (cocher pour inviter), ou Rejoindre pour un ami dans un salon ou qui regarde ce titre. */
export function rowHTML(r: WhoRow, picked: ReadonlySet<string>): string {
  const f = r.friend;
  const name = friendName(f);
  const who = avatarHTML(f, 'ss-av-m', f.status === 'offline' ? '' : f.status) + '<span class="ww-nm"><b>' + esc(name) + '</b><small>' + esc(reasonText(r)) + '</small></span>';
  if (r.reason === 'room') {
    return '<li class="ww-row">' + who + '<a class="btn btn-primary ww-btn" href="#/party/' + encodeURIComponent(r.roomId || '') + '" data-go data-ww-go aria-label="' +
      tr('Rejoindre le salon de {name}', { name: esc(name) }) + '">' + tr('Rejoindre') + '</a></li>';
  }
  if (!isPickable(r)) {
    return '<li class="ww-row">' + who + '<button type="button" class="btn btn-primary ww-btn" data-ww-join="' + esc(f.pid) + '" aria-label="' + tr('Rejoindre {name}', { name: esc(name) }) + '">' + tr('Rejoindre') + '</button></li>';
  }
  const on = picked.has(f.pid);
  return '<li class="ww-row"><button type="button" class="ww-pick' + (on ? ' is-on' : '') + '" data-ww-pick="' + esc(f.pid) + '" aria-pressed="' + on + '">' + who +
    '<span class="ww-check" aria-hidden="true"></span></button></li>';
}

/** Contenu de la liste : lignes, ou le message qui explique pourquoi il n'y en a pas. */
export function watchWithListHTML(rows: WhoRow[], picked: ReadonlySet<string>): string {
  if (rows.length) return '<ul class="ww-list">' + rows.map((r) => rowHTML(r, picked)).join('') + '</ul>';
  return '<p class="ww-empty">' + tr('Tu n’as pas encore d’amis ici.') + ' <a href="#/friends" data-go data-ww-go>' + tr('Ajouter des amis') + '</a>' + tr(', ou planifie une soirée pour les inviter plus tard.') + '</p>';
}

const mediaOf = (model: Model | null): WhoMedia => ({ type: model && model.type === 'tv' ? 'tv' : 'movie', tmdbId: Number(model && model.id) || 0 });
/** Clic dans la feuille : rejoindre, cocher, lancer, planifier, ouvrir un salon. Vrai si la feuille doit se fermer. */
function onSheetClick(t: Element, ctx: { picked: Set<string>; repaint: () => void; opener: Element | null; model: Model | null }): boolean {
  if (t.closest('[data-ww-go]')) return true;
  const pick = t.closest<HTMLElement>('[data-ww-pick]');
  if (pick) {
    const pid = pick.dataset.wwPick as string;
    if (ctx.picked.has(pid)) ctx.picked.delete(pid); else ctx.picked.add(pid);
    ctx.repaint();
    return false;
  }
  const join = t.closest<HTMLElement>('[data-ww-join]');
  if (join) {
    const pid = join.dataset.wwJoin as string;
    requestJoin(pid).then(() => toast(tr('Demande envoyée : tu rejoins dès qu’il accepte.')), (err) => toast(socialErrorMessage(err)));
    return true;
  }
  if (t.closest('[data-ww-plan]')) {
    openEveningForm({ title: ctx.model && ctx.model.name ? String(ctx.model.name) : '', opener: ctx.opener });
    return true;
  }
  if (t.closest('[data-ww-launch]')) {
    if (ctx.opener) launchWith(ctx.opener, ctx.model, [...ctx.picked]);
    return true;
  }
  return false;
}

/** Nom des amis cochés, dans l'ordre des lignes. */
const pickedNames = (rows: WhoRow[], picked: ReadonlySet<string>) => rows.filter((r) => picked.has(r.friend.pid)).map((r) => friendName(r.friend));

/**
 * Ouvre la feuille pour `model` (titre de la fiche : `{ name, type, id, ... }`). Rend la feuille, ou `null` quand elle n'existe pas
 * pour ce profil (hors compte, profil enfant) : l'appelant garde alors son comportement d'origine.
 */
export function openWatchWith(opener: Element | null, model: Model | null) {
  if (!eveningsAvailable()) return null;
  const pid0 = auth.profile ? auth.profile.id : '';
  const same = () => (auth.profile ? auth.profile.id : '') === pid0;
  const media = mediaOf(model);
  const picked = new Set<string>();
  let rooms: Room[] = [];
  let unsub: () => void = () => undefined;
  let last = '';
  const name = model && model.name ? String(model.name) : '';
  const sheet = openSheet({
    title: name ? tr('Avec qui regarder {title} ?', { title: name }) : tr('Avec qui ?'),
    cls: 'ww-sheet',
    opener,
    onClose: () => unsub(),
    html: '<p class="ww-lead">' + tr('Chacun lit avec son propre compte, au même moment.') + '</p><div data-ww-slot></div>' +
      '<div class="ww-foot"><button type="button" class="btn btn-primary ww-launch" data-ww-launch></button>' +
      '<button type="button" class="btn btn-ghost ww-plan" data-ww-plan>' + tr('Planifier une soirée') + '</button></div>',
  });
  const slot = sheet.el.querySelector('[data-ww-slot]');
  const launch = sheet.el.querySelector('[data-ww-launch]');
  if (!(slot instanceof HTMLElement)) return sheet;
  const paint = () => {
    if (sheet.closed || !same()) return;
    const friends = friendsNow();
    const rows = whoRows(friends, getState().activity || [], media, roomsByFriend(friends, rooms)).slice(0, ROWS_MAX);
    for (const pid of [...picked]) if (!rows.some((r) => r.friend.pid === pid && isPickable(r))) picked.delete(pid);
    if (launch) launch.textContent = launchLabel(pickedNames(rows, picked), tr);
    const html = watchWithListHTML(rows, picked);
    if (html === last) return;
    last = html;
    rewriteKeepingFocus(slot, html);
  };
  paint();
  unsub = subscribe(paint);
  void loadActivity({ limit: 60 }).catch(() => {});
  // Salons ouverts : lus une fois ; une réponse arrivée après la fermeture ou un changement de profil est ignorée.
  listParties(userStore.currentProfile().id, { limit: 20 }).then(
    (res) => { if (!sheet.closed && same()) { rooms = (res && res.rooms) || []; paint(); } },
    () => undefined,
  );
  sheet.el.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (t && onSheetClick(t, { picked, repaint: paint, opener, model })) sheet.close(true);
  });
  return sheet;
}
