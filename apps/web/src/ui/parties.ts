/* Watch parties : liste des salons publics (onglet « Salons publics » de la page Ensemble, ensemble.ts ; la vue « Maintenant » est dans ensembleHome.ts) et page d'un salon (#/party/<id>, lien d'invitation) pour le rejoindre. */
import { isKidProfile, isServerMode } from '../data/auth';
import { getParty, listParties, type PartyListItem, type PartyRoom } from '../data/socialApi';
import { socialErrorText } from '../data/socialText';
import { userStore } from '../data/userStore';
import { canJoinRoom, partyBridge } from '../party/bridge';
import { openLogin } from './auth-ui.js';
import { IMG } from './constants';
import { detailEl, toast } from './dom.js';
import { teardownFiche } from './fiche.js';
import { topBar } from './fragments';
import { ICON } from './icons';
import { sortedFriends } from './partyfriends';
import { agoText } from './socialFmt';
import { state } from './state.js';
import { esc, rewriteKeepingFocus } from './util';
import { t as tr } from '../i18n';

const root = detailEl as HTMLElement;
type Friend = ReturnType<typeof sortedFriends>[number];
type HostFriend = Pick<Friend, 'muted' | 'handle'>;

const LANGS = [['', tr('Toutes')], ['fr', tr('Français')], ['en', tr('Anglais')], ['es', tr('Espagnol')], ['de', tr('Allemand')], ['it', tr('Italien')], ['vo', 'VO']];
const KINDS = [['', tr('Tout')], ['movie', tr('Films')], ['series', tr('Séries')]];
let filter = { language: '', kind: '' };
let cursor: string | null = null;
let rooms: PartyListItem[] = [];
let loading = false;
/** Dernier message d'erreur de chargement ('' = aucun) : relu par chaque redessin (présence des amis) pour ne pas l'effacer. */
let paneErr = '';
/** Compteur de montages : une réponse ou un clic dont le montage est périmé n'écrit plus rien. */
let mountGen = 0;
/** Dernier HTML écrit par élément (évite de réécrire le DOM quand rien ne change). */
const written = new WeakMap<Element, string>();
function setHtml(el: Element, html: string) {
  if (written.get(el) === html) return;
  written.set(el, html);
  rewriteKeepingFocus(el, html);
}

const langName = (c: string) => (c === 'vo' ? 'VO' : (LANGS.find(([k]) => k === c) || [c, c || ''])[1]);
const norm = (s: unknown) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const REFRESH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></svg>';

function shell(title: string, eyebrow: string, body: string) {
  return topBar(false) + '<article class="svc-page soc-page" aria-labelledby="svc-title"><header class="svc-head svc-head-plain"><div class="svc-head-t">' +
    '<p class="svc-eyebrow">' + esc(eyebrow) + '</p><h1 class="svc-title" id="svc-title" tabindex="-1">' + esc(title) + '</h1></div></header><div class="soc-body">' + body + '</div></article>';
}

const message = (text: string) => '<p class="row-msg" role="status">' + esc(text) + '</p>';

/** Action « Créer une watch party » : point d'entrée unique (la fenêtre de proposition avec recherche la remplacera, ODY-173). */
export function openCreateParty() {
  try { location.hash = '#/search'; } catch (_) { /* adresse inchangée */ }
  toast(tr('Choisis un titre, puis clique sur Watch party sur sa fiche.'));
}

// ---------- Liste des salons publics ----------
/** Ami hôte du salon `host` (même rapprochement par nom que friendRooms), ou null.
 * Limite : le salon n'expose que le nom libre de l'hôte (non unique), donc un homonyme non ami peut être classé chez les amis. */
export const hostFriend = <F extends HostFriend>(host: string | undefined, friends: readonly F[]): F | null => friends.find((f) => !f.muted && (norm(f.handle.name) === norm(host) || norm(f.handle.full) === norm(host))) || null;

const openedText = (r: PartyListItem) => {
  const t = agoText(Date.parse(r.createdAt));
  return t ? ' ' + tr('· ouvert') + ' ' + t : '';
};

const posterHTML = (poster: string | null | undefined) => '<span class="wp-poster' + (poster ? '' : ' no-img') + '">' + (poster ? '<img src="' + esc(IMG('w185', poster)) + '" alt="" loading="lazy" decoding="async">' : '') + '</span>';

/** Carte d'un salon public : affiche, type, langue, hôte, jauge des participants, Entrer (ou Complet). */
function roomCardHTML(r: PartyListItem) {
  const nb = Number(r.participants) || 0;
  const max = Number(r.maxParticipants) || 0;
  const full = nb >= max;
  const pct = max > 0 ? Math.min(100, Math.round((nb / max) * 100)) : 0;
  return '<li class="wp-card" data-room="' + esc(r.id) + '">' + posterHTML(r.poster) +
    '<div class="wp-info"><strong class="wp-t">' + esc(r.title) + '</strong>' +
    '<span class="wp-chips"><span class="wp-chip">' + (r.mediaType === 'series' ? tr('Série') : tr('Film')) + '</span>' + (r.language ? '<span class="wp-chip">' + esc(langName(r.language)) + '</span>' : '') + '</span>' +
    '<span class="wp-m"><span class="wp-host">' + tr('Hôte : {host}', { host: esc(r.host) }) + openedText(r) + '</span></span>' +
    '<span class="wp-gauge"><span class="wp-bar" aria-hidden="true"><i style="width:' + pct + '%"></i></span><span class="wp-n">' + nb + tr('/{max} participant', { max }) + (nb > 1 ? 's' : '') + '</span></span>' +
    (full ? '<button type="button" class="btn btn-ghost wp-join" disabled>' + tr('Complet') + '</button>'
      : '<a class="btn btn-primary wp-join" href="#/party/' + encodeURIComponent(r.id) + '" data-go>' + tr('Entrer') + '</a>') + '</div></li>';
}

const CREATE_BTN = '<button type="button" class="btn btn-primary" data-wp-create>' + ICON.plus + tr('Créer une watch party') + '</button>';

function emptyHTML() {
  const active = [filter.language && langName(filter.language), filter.kind && (KINDS.find(([k]) => k === filter.kind) || [])[1]].filter(Boolean);
  if (active.length) {
    return '<div class="wp-empty-box"><span class="wp-empty-ico">' + ICON.party + '</span><h2>' + tr('Aucun salon en {v} pour le moment', { v: esc(active.join(' · ')) }) + '</h2>' +
      '<div class="wp-empty-acts"><button type="button" class="btn btn-ghost" data-wp-clear>' + tr('Voir tous les salons') + '</button>' + CREATE_BTN + '</div></div>';
  }
  return '<div class="wp-empty-box"><span class="wp-empty-ico">' + ICON.party + '</span><h2>' + tr('Aucun salon ouvert pour le moment') + '</h2>' +
    '<p>' + tr('Lance la tienne : choisis un titre, invite tes amis ou ouvre-la au public. Chacun lit avec sa propre source, vos lectures restent calées ensemble.') + '</p>' +
    '<div class="wp-empty-acts">' + CREATE_BTN + '<a class="btn btn-ghost" href="#/friends" data-go>' + tr('Voir mes amis') + '</a></div></div>';
}

function syncFilters() {
  root.querySelectorAll<HTMLElement>('[data-wp-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.wpLang === filter.language)));
  root.querySelectorAll<HTMLElement>('[data-wp-kind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.wpKind === filter.kind)));
}

function paintRooms() {
  const slot = root.querySelector('#wp-list');
  if (!slot) return;
  const err = paneErr;
  const count = root.querySelector('#wp-count');
  const shown = rooms.filter((r) => !filter.kind || r.mediaType === filter.kind);
  if (count) count.textContent = err || (loading && !rooms.length) ? '' : tr('{length} salon{v} ouvert', { length: shown.length, v: (shown.length > 1 ? 's' : '') }) + (shown.length > 1 ? 's' : '');
  if (err) { setHtml(slot, '<p class="row-msg" role="alert">' + esc(err) + ' <button type="button" class="link-btn" data-wp-reload>' + tr('Réessayer') + '</button></p>'); return; }
  if (loading && !rooms.length) {
    setHtml(slot, '<p class="row-msg" role="status">' + tr('Chargement…') + '</p><ul class="wp-list wp-skel" aria-hidden="true"><li class="wp-card"></li><li class="wp-card"></li><li class="wp-card"></li></ul>');
    return;
  }
  const more = cursor ? '<div class="wp-more"><button type="button" class="btn btn-ghost" data-wp-more>' + tr('Charger plus') + '</button></div>' : '';
  setHtml(slot, (shown.length ? '<section class="soc-sec" aria-labelledby="wp-h-public"><h2 class="row-title" id="wp-h-public">' + tr('Salons publics<em>{length}</em>', { length: shown.length }) + '</h2><ul class="wp-list">' + shown.map(roomCardHTML).join('') + '</ul></section>' : emptyHTML()) + more);
}

let reqSeq = 0;
async function loadRooms(more: boolean) {
  if (more && loading) return;
  const seq = ++reqSeq;
  const gen = mountGen;
  const pid = userStore.currentProfile().id;
  const current = () => seq === reqSeq && gen === mountGen && pid === userStore.currentProfile().id;
  loading = true;
  paneErr = '';
  if (!more) { rooms = []; cursor = null; paintRooms(); }
  try {
    const res = await listParties(pid, { language: filter.language || undefined, limit: 20, cursor: more ? cursor : null });
    if (!current()) return;
    rooms = more ? [...rooms, ...res.rooms] : res.rooms;
    cursor = res.nextCursor;
    loading = false;
    if (state.kind === 'ensemble') paintRooms();
  } catch (err) {
    if (!current()) return;
    loading = false;
    paneErr = socialErrorText(err);
    if (state.kind === 'ensemble') paintRooms();
  }
}

/** Remplit `host` (onglet « Salons publics » de la page Ensemble) : filtres, puis salons chargés depuis le serveur. Réservé aux comptes connectés hors profil enfant (ensemble.ts). */
export function mountPartiesPane(host: Element) {
  mountGen++;
  reqSeq++; // une réponse d'un montage précédent (autre onglet, autre profil) ne doit rien écrire
  paneErr = '';
  loading = false;
  rooms = [];
  cursor = null;
  const intro = '<p class="wp-intro">' + tr('Chacun lit avec sa propre source : la watch party cale vos lectures l’une sur l’autre, aucun flux vidéo n’est partagé.') + '</p>';
  const bar = '<div class="wp-filters"><div class="wp-pills" role="group" aria-label="' + tr('Langue') + '">' +
    LANGS.map(([c, l]) => '<button type="button" class="pill" data-wp-lang="' + c + '" aria-pressed="' + (c === filter.language) + '">' + esc(l) + '</button>').join('') + '</div>' +
    '<div class="wp-seg" role="group" aria-label="' + tr('Type') + '">' + KINDS.map(([k, l]) => '<button type="button" class="wp-seg-btn" data-wp-kind="' + k + '" aria-pressed="' + (k === filter.kind) + '">' + esc(l) + '</button>').join('') + '</div>' +
    '<span class="wp-count" id="wp-count" aria-live="polite"></span>' +
    '<button type="button" class="wp-refresh" data-wp-reload aria-label="' + tr('Actualiser la liste') + '" title="' + tr('Actualiser la liste') + '">' + REFRESH + '</button></div>';
  // eslint-disable-next-line laststream/no-html-sink -- gabarit statique, libellés échappés par esc
  host.innerHTML = '<div class="soc-body wp-pane">' + intro + bar + '<div id="wp-list">' + message(tr('Chargement…')) + '</div></div>';
  loadRooms(false);
}

// ---------- Page d'un salon (lien d'invitation) ----------
function roomPageHTML(room: PartyRoom, note?: string) {
  const count = (Array.isArray(room.participants) ? room.participants.length : room.participants) as number;
  const kid = isKidProfile();
  const blocked = !canJoinRoom(room, kid);
  const ep = room.media.type === 'series' && room.media.season != null ? ' · S' + room.media.season + ':É' + room.media.episode : '';
  return '<div class="wp-card wp-big"><span class="wp-poster' + (room.poster ? '' : ' no-img') + '">' + (room.poster ? '<img src="' + esc(IMG('w342', room.poster)) + '" alt="">' : '') + '</span>' +
    '<div class="wp-info"><strong class="wp-t">' + esc(room.title) + esc(ep) + '</strong>' +
    '<span class="wp-m">' + (room.visibility === 'public' ? tr('Salon public') : tr('Salon privé')) + (room.language ? ' · ' + esc(langName(room.language)) : '') + '</span>' +
    '<span class="wp-m">' + tr('Hôte : {host} · {count}/{maxParticipants} participant', { host: esc(room.host), count, maxParticipants: room.maxParticipants }) + (count > 1 ? 's' : '') + '</span>' +
    '<p class="tv-form-msg" data-wp-msg role="status">' + esc(note || (blocked ? tr('Ce salon public n’est pas accessible depuis un profil enfant.') : '')) + '</p>' +
    '<div class="tv-form-actions"><button type="button" class="btn btn-primary" data-wp-join="' + esc(room.id) + '"' + (blocked ? ' disabled' : '') + '>' + tr('Rejoindre le salon') + '</button>' +
    '<a class="btn btn-ghost" href="#/" data-go>' + tr('Accueil') + '</a></div>' +
    '<p class="tv-form-note">' + tr('Ta lecture utilise ta propre source (ton débrideur) : aucun lien n’est échangé. Elle se cale sur celle de l’hôte.') + '</p></div></div>';
}

export async function showParty(id: string) {
  teardownFiche();
  state.kind = 'party';
  document.title = tr('Watch party · Laststream');
  if (!isServerMode()) {
    root.innerHTML = shell(tr('Watch party'), tr('Invitation'), message(tr('Ce lien est réservé aux comptes Laststream. Demande à l’hôte un lien d’invitation.')) + // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc
      '<div class="tv-form-actions"><button type="button" class="btn btn-primary" data-wp-login>' + tr('Se connecter') + '</button></div>');
    return;
  }
  root.innerHTML = shell(tr('Watch party'), tr('Invitation'), message(tr('Recherche du salon…'))); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc
  const token = state.token;
  try {
    const { room } = await getParty(id);
    if (state.kind !== 'party' || state.token !== token || !root.isConnected) return;
    root.innerHTML = shell(tr('Watch party'), tr('Invitation'), roomPageHTML(room)); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc
  } catch (err) {
    if (state.kind !== 'party') return;
    root.innerHTML = shell(tr('Watch party'), tr('Invitation'), message(socialErrorText(err)) + '<div class="tv-form-actions"><a class="btn btn-ghost" href="#/ensemble" data-go>' + tr('Salons ouverts') + '</a></div>'); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc
  }
}

/** Clic sur « Rejoindre » : connexion au salon puis lecture avec la source de l'utilisateur. */
async function joinFromPage(id: string, btn: HTMLButtonElement) {
  const msg = root.querySelector('[data-wp-msg]');
  btn.disabled = true;
  if (msg) msg.textContent = tr('Connexion au salon…');
  try {
    await partyBridge.joinAndPlay(id, userStore.currentProfile().id);
    // Lancement terminé ou annulé (retour arrière) : le bouton redevient utilisable pour le retour sur cette page.
    btn.disabled = false;
    if (msg) msg.textContent = '';
  } catch (err) {
    btn.disabled = false;
    partyBridge.leave();
    const text = (err as { code?: string } | null)?.code === 'media_unsupported' ? tr('Ce salon ne peut pas être lu depuis cette application.') : socialErrorText(err);
    if (msg) msg.textContent = text;
    else toast(text);
  }
}

root.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return;
  const join = t.closest<HTMLButtonElement>('[data-wp-join]');
  if (join && state.kind === 'party') { e.preventDefault(); joinFromPage(join.dataset.wpJoin as string, join); return; }
  if (t.closest('[data-wp-login]') && state.kind === 'party') { e.preventDefault(); openLogin(); return; }
  if (state.kind !== 'ensemble') return;
  if (t.closest('[data-wp-create]')) { e.preventDefault(); openCreateParty(); return; }
  if (t.closest('[data-wp-more]')) {
    e.preventDefault();
    loadRooms(true);
    const list = root.querySelector<HTMLElement>('#wp-list');
    if (list) { list.tabIndex = -1; list.focus({ preventScroll: true }); }
    return;
  }
  if (t.closest('[data-wp-reload]')) { e.preventDefault(); loadRooms(false); return; }
  const lang = t.closest<HTMLElement>('[data-wp-lang]');
  if (lang) { e.preventDefault(); if (lang.dataset.wpLang !== filter.language) { filter.language = lang.dataset.wpLang as string; syncFilters(); loadRooms(false); } return; }
  const kind = t.closest<HTMLElement>('[data-wp-kind]');
  if (kind) { e.preventDefault(); filter.kind = kind.dataset.wpKind as string; syncFilters(); paintRooms(); return; }
  if (t.closest('[data-wp-clear]')) {
    e.preventDefault();
    const refetch = filter.language !== '';
    filter = { language: '', kind: '' };
    syncFilters();
    if (refetch) loadRooms(false); else paintRooms();
    const all = root.querySelector<HTMLElement>('[data-wp-lang=""]');
    if (all) all.focus({ preventScroll: true });
  }
});
