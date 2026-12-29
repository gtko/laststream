/* Vue « Maintenant » de la page Ensemble, concept A de la maquette (2026-12-11, « Rangées façon accueil ») : mêmes rangées que
 * l'accueil, pensées pour la télécommande (rangées défilantes = une unité de navigation) comme pour la souris.
 * 1. « Tes amis » : une tuile par ami (avatar, statut, ce qu'il regarde), ouvre sa fiche ; dernière tuile « Ajouter un ami ».
 * 2. « Salons et soirées » : salons des amis, amis qui regardent seuls, soirées prévues, salons publics, puis « Créer un salon ».
 * Données : présence du store social en direct, salons (une requête à l'ouverture), soirées à venir. Aucun polling.
 * Les boutons Rejoindre / Je viens / Lancer une soirée sont branchés par homeSocialRows (mêmes attributs que l'accueil).
 * Tout texte venant du serveur passe par esc(). */
import { listParties } from '../data/socialApi';
import { getState, loadActivity, subscribe } from '../data/socialStore';
import { userStore } from '../data/userStore';
import { loadHomeEvenings } from '../data/eveningsHome';
import { subscribeEvenings } from '../data/eveningsStore';
import { circleOf, eveningDay, eveningTime, friendName, hasEveningJoin, upcomingEvenings } from '../data/homeSocial';
import { friendRooms } from './homeSocialRows';
import { posterPathFor } from './posters';
import { roomCard, watchCard } from './homeSocialNow';
import { agoText, avatarHTML, episodeCode, posterSrc, SEEN_LABEL } from './socialFmt';
import { safeTmdbImage } from './safeImg';
import { ensFriendsBadgeHTML } from './socialButton';
import { ensureSocial } from './socialHooks';
import { ICON } from './icons';
import { state } from './state';
import { esc, rewriteKeepingFocus } from './util';
import { t } from '../i18n';
import type { SocialState } from '../data/socialStore';
import type { ActivityItem, FriendV3 } from '../data/socialV3Api';
import type { Evening } from '../data/homeSocial';
import '../styles/homeSocial.css';

type Room = Awaited<ReturnType<typeof listParties>>['rooms'][number];

/** Tuiles d'amis au plus (au-delà : « Tous les amis »). */
const FRIENDS_MAX = 16;
const RANK: Record<string, number> = { online: 0, away: 1, dnd: 2, offline: 3 };

/** Amis non masqués : qui regarde d'abord, puis en ligne, absent, occupé, hors ligne ; à statut égal, par nom. */
export function friendsOrder(s: Pick<SocialState, 'friends' | 'household'>): FriendV3[] {
  const rank = (f: FriendV3) => (f.watching && f.status !== 'offline' ? -1 : RANK[f.status] ?? 3);
  return circleOf(s).filter((f) => !f.muted).sort((a, b) => rank(a) - rank(b) || friendName(a).localeCompare(friendName(b)));
}

function friendTile(f: FriendV3) {
  const name = friendName(f);
  const live = !!(f.watching && f.watching.title && f.status !== 'offline');
  const line = live ? (f.watching as NonNullable<FriendV3['watching']>).title : SEEN_LABEL[f.status] || '';
  return '<button type="button" class="ensh-friend' + (live ? ' is-live' : '') + '" data-ensh-friend="' + esc(f.pid) + '" aria-label="' +
    esc(name + ' · ' + line) + '">' + avatarHTML(f, 'ensh-av', live ? '' : f.status) + '<b>' + esc(name) + '</b><span>' + esc(line) + '</span></button>';
}

/** Rangée « Tes amis » ; sans ami, une seule tuile « Ajouter un ami ». */
export function friendsRowHTML(s: Pick<SocialState, 'friends' | 'household'>) {
  const all = friendsOrder(s);
  const watching = all.filter((f) => f.watching && f.status !== 'offline').length;
  const online = all.filter((f) => f.status !== 'offline').length;
  const count = [online ? t('{n} en ligne', { n: online }) : '', watching ? (watching > 1 ? t('{n} regardent', { n: watching }) : t('1 regarde')) : ''].filter(Boolean).join(' · ');
  return '<section class="row-section ensh-sec" aria-labelledby="ensh-h-friends"><div class="hsn-head"><h2 class="row-title" id="ensh-h-friends">' + t('Tes amis') + '</h2>' +
    (count ? '<span class="hsn-count">' + esc(count) + '</span>' : '') +
    '<a class="row-link" href="#/friends" data-go>' + t('Tous les amis') + ensFriendsBadgeHTML() + '</a></div>' +
    '<div class="ensh-row">' + all.slice(0, FRIENDS_MAX).map(friendTile).join('') +
    '<a class="ensh-friend ensh-add" href="#/friends" data-go>' + ICON.plus + '<b>' + t('Ajouter un ami') + '</b></a></div></section>';
}

/** Carte 16:9 d'une soirée prévue : jour et heure en pastille, hôte, titre, « Je viens ». */
function eveningCard(e: Evening, friends: readonly FriendV3[]) {
  const url = safeTmdbImage(e.poster, 'w500');
  const host = e.host ? friends.find((f) => friendName(f) === e.host || f.handle.name === e.host) : undefined;
  const going = (e.going || []).length;
  const sub = [e.title || t('Soirée proposée'), going ? t('{length} confirmé{v}', { length: going, v: going > 1 ? 's' : '' }) : ''].filter(Boolean).join(' · ');
  return '<article class="hsn-card is-evening"><div class="hsn-media"><span class="hsn-art' + (url ? '' : ' no-img') + '" aria-hidden="true">' +
    (url ? '<img src="' + esc(url) + '" alt="" loading="lazy" decoding="async">' : '') + '</span>' +
    '<span class="hsn-badge">' + esc(eveningDay(e.startsAt) + ' · ' + eveningTime(e.startsAt)) + '</span>' +
    '<span class="hsn-who">' + (host ? avatarHTML(host, 'hsn-av') : '') + '<span class="hsn-txt"><b>' + esc(e.host ? t('Soirée de {host}', { host: e.host }) : t('Soirée')) + '</b><span>' + esc(sub) + '</span></span></span></div>' +
    '<div class="hsn-acts">' + (hasEveningJoin() && e.joinable !== false ? '<button type="button" class="btn btn-primary hsn-btn" data-hsr-evening="' + esc(e.id) + '">' + t('Je viens') + '</button>' : '<span class="ensh-going">' + t('Tu y vas') + '</span>') + '</div></article>';
}

/** Fin de rangée : deux grandes tuiles d'action, aussi hautes que les cartes, faciles à viser à la souris comme à la télécommande. */
const bigAction = (attr: string, icon: string, label: string, hint: string) => '<button type="button" class="ensh-big" ' + attr + '><span class="ensh-big-ico">' + icon + '</span>' +
  '<span class="ensh-big-t">' + label + '</span><span class="ensh-big-s">' + hint + '</span></button>';
const createCard = () => '<div class="hsn-card ensh-create">' +
  bigAction('data-ens-create', ICON.plus, t('Créer un salon'), t('Regardez ensemble, maintenant')) +
  bigAction('data-evening-new', ICON.calendar, t('Proposer une soirée'), t('Choisis un soir, invite tes amis')) + '</div>';

/** Rangée « Salons et soirées » : salons des amis, amis qui regardent seuls, soirées, salons publics, puis la carte de création. */
export function sessionsRowHTML(s: Pick<SocialState, 'friends' | 'household'>, rooms: readonly Room[], evenings: readonly Evening[], loading = false) {
  const circle = circleOf(s);
  const mine = friendRooms(rooms, circle);
  const pub = rooms.filter((r) => !mine.includes(r) && (Number(r.participants) || 0) < (Number(r.maxParticipants) || 0));
  const hosts = new Set(mine.map((r) => r.host));
  const solo = friendsOrder(s).filter((f) => f.watching && f.watching.title && f.status !== 'offline' && f.status !== 'dnd' && !hosts.has(f.handle.name) && !hosts.has(f.handle.full));
  const cards = mine.map((r) => roomCard(r, circle)).join('') + solo.map(watchCard).join('') + evenings.map((e) => eveningCard(e, circle)).join('') +
    pub.map((r) => roomCard(r, circle, t('Salon public'))).join('');
  return '<section class="row-section ensh-sec" aria-labelledby="ensh-h-sessions"><div class="hsn-head"><h2 class="row-title" id="ensh-h-sessions">' + t('Salons et soirées') + '</h2>' +
    (loading ? '<span class="hsn-count" role="status">' + t('Chargement…') + '</span>' : '') + '</div>' +
    '<div class="hsn-row">' + cards + createCard() + '</div></section>';
}

// ---------- Activité de tes amis ----------
const ACTIVITY_MAX = 12;
/** Pastille de l'affiche : ce que l'ami a fait, en un mot. */
const BADGE: Record<string, string> = { started: t('Commencé'), finished: t('Terminé'), noted: t('Note'), favorited: t('Favori'), listed: t('Liste') };
const badgeOf = (it: ActivityItem) => (it.kind === 'rated' && it.rating != null ? '★ ' + String(it.rating).replace('.', ',') : BADGE[it.kind] || '');

/** Événements à montrer : le plus récent d'abord, un seul par ami et par titre (« a commencé » puis « a terminé » = « Terminé »). */
export function activityItems(items: readonly ActivityItem[], muted: ReadonlySet<string> = new Set()): ActivityItem[] {
  const seen = new Set<string>();
  return [...items].sort((a, b) => b.at - a.at).filter((it) => {
    const key = it.pid + ':' + (it.media && it.media.tmdbId);
    if (muted.has(it.pid) || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, ACTIVITY_MAX);
}

/** Affiches retrouvées pour les événements qui n'en portent pas (« tv:7 » → chemin TMDB, '' = introuvable). */
const foundPosters = new Map<string, string>();
const mediaKey = (m: Partial<ActivityItem['media']>) => ((m.type as string) === 'tv' || m.type === 'series' ? 'tv' : 'movie') + ':' + m.tmdbId;

/** Cherche les affiches manquantes de la rangée, puis la repeint une fois qu'elles sont toutes revenues. */
export async function fillActivityPosters(items: readonly ActivityItem[], repaint: () => void) {
  const missing = items.map((it) => it.media || ({} as ActivityItem['media'])).filter((m) => !posterSrc(m.poster) && Number.isInteger(m.tmdbId) && m.tmdbId > 0 && !foundPosters.has(mediaKey(m)));
  if (!missing.length) return;
  await Promise.all(missing.map(async (m) => {
    const key = mediaKey(m);
    foundPosters.set(key, await posterPathFor(key.startsWith('tv') ? 'tv' : 'movie', m.tmdbId).catch(() => ''));
  }));
  repaint();
}

/** Affiche de la carte : celle de l'événement, sinon celle retrouvée, sinon le début du titre. */
function activityArt(m: Partial<ActivityItem['media']>) {
  const url = posterSrc(m.poster) || posterSrc(foundPosters.get(mediaKey(m)));
  if (url) return '<span class="hsr-img"><img src="' + esc(url) + '" alt="" loading="lazy" decoding="async"></span>';
  return '<span class="hsr-img no-img"><span aria-hidden="true">' + esc(String(m.title || '').slice(0, 14).toUpperCase()) + '</span></span>';
}

function activityCard(it: ActivityItem) {
  const m: Partial<ActivityItem['media']> = it.media || {};
  const who = { handle: it.handle, avatarColor: it.avatarColor, avatar: it.avatar };
  const name = who.handle ? who.handle.name : '';
  const series = (m.type as string) === 'tv' || m.type === 'series';
  const ep = episodeCode({ type: series ? 'series' : 'movie', season: m.season, episode: m.episode });
  const href = Number.isInteger(m.tmdbId) && (m.tmdbId as number) > 0 ? '#/' + (series ? 'tv' : 'movie') + '/' + m.tmdbId : '';
  const badge = badgeOf(it);
  const inner = '<span class="hsr-pwrap">' + activityArt(m) +
    '<span class="hsr-fpill">' + avatarHTML(who, 'ensh-pav') + '<span>' + esc(name) + '</span></span>' +
    (badge ? '<span class="hsr-livetag ensh-badge is-' + esc(it.kind) + '">' + esc(badge) + '</span>' : '') + '</span>' +
    '<span class="hsr-pt">' + esc(m.title || '') + '</span><span class="hsr-pm">' + esc([ep, agoText(it.at)].filter(Boolean).join(' · ')) + '</span>';
  const label = esc(name + ' · ' + badge + ' · ' + (m.title || ''));
  return href ? '<a class="hsr-po ensh-act" href="' + href + '" data-go aria-label="' + label + '">' + inner + '</a>' : '<div class="hsr-po ensh-act">' + inner + '</div>';
}

/** Rangée « Activité de tes amis » : affiches comme les autres rangées, l'ami en pastille et ce qu'il a fait en badge. */
export function activityRowHTML(items: readonly ActivityItem[], muted: ReadonlySet<string> = new Set()) {
  const list = activityItems(items, muted);
  if (!list.length) return '';
  return '<section class="row-section ensh-sec" aria-labelledby="ensh-h-act"><div class="hsn-head"><h2 class="row-title" id="ensh-h-act">' + t('Activité de tes amis') + '</h2></div>' +
    '<div class="ensh-row">' + list.map(activityCard).join('') + '</div></section>';
}

let gen = 0;
let host: HTMLElement | null = null;
let rooms: Room[] = [];
let loading = false;
let subscribed = false;
let written = '';

function paint() {
  if (!host || !host.isConnected || state.kind !== 'ensemble') return;
  const s = getState();
  const muted = new Set(circleOf(s).filter((f) => f.muted).map((f) => f.pid));
  const html = friendsRowHTML(s) + sessionsRowHTML(s, rooms, upcomingEvenings(), loading) + activityRowHTML(s.activity || [], muted);
  void fillActivityPosters(activityItems(s.activity || [], muted), paint);
  if (html === written && host.innerHTML) return;
  written = html;
  rewriteKeepingFocus(host, html);
}

/** Remplit `el` (vue « Maintenant ») puis charge les salons et les soirées ; une réponse d'un montage périmé n'écrit rien. */
export function mountEnsembleHome(el: Element) {
  const mine = ++gen;
  host = el as HTMLElement;
  rooms = [];
  loading = true;
  written = '';
  if (!subscribed) {
    subscribed = true;
    subscribe(() => paint());
    subscribeEvenings(() => paint());
  }
  paint();
  const owner = userStore.currentProfile().id;
  const done = (list: Room[]) => {
    if (mine !== gen || owner !== userStore.currentProfile().id) return;
    rooms = list;
    loading = false;
    paint();
  };
  void loadHomeEvenings().catch(() => {});
  void loadActivity({ limit: 24 }).catch(() => {});
  listParties(owner, { limit: 20 }).then((r) => done(r.rooms || []), () => done([]));
}

/** Tuile d'ami : sa fiche dans le panneau social (chargé à la demande). */
document.addEventListener('click', (e) => {
  const tile = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-ensh-friend]') : null;
  if (!tile || state.kind !== 'ensemble') return;
  e.preventDefault();
  const pid = tile.dataset.enshFriend as string;
  void ensureSocial().then(() => import('./socialSidebar')).then((m: { openFriendCard: (pid: string) => void }) => m.openFriendCard(pid), () => {});
});
