/* Corps des sections sociales de l'accueil (LAST-194). Données : salons ouverts des amis (une requête à l'ouverture, aucun
 * polling), /home/watching et /home/recommendations (LAST-191), soirées proposées de data/homeSocial.ts (vides tant que le
 * serveur n'en sert pas). Une section sans donnée n'est pas écrite ; un échec réseau la fait disparaître sans bruit. Tout texte
 * venant du serveur passe par esc(). */
import { getState, requestJoin, subscribe } from '../data/socialStore';
import { homeRecommendations, homeWatching } from '../data/socialV3Api';
import { listParties } from '../data/socialApi';
import { userStore } from '../data/userStore';
import { connectHomeEvenings, loadHomeEvenings } from '../data/eveningsHome';
import { subscribeEvenings } from '../data/eveningsStore';
import { openEveningForm } from './eveningForm';
import { circleOf, friendName, eveningDay, eveningTime, hasEveningJoin, joinEvening, upcomingEvenings } from '../data/homeSocial';
import { nowHTML } from './homeSocialNow';
import { toast } from './dom';
import { socialAvailable } from './socialButton';
import { posterSrc } from './socialFmt';
import { esc } from './util';
import { t } from '../i18n';
import type { FriendV3 } from '../data/socialV3Api';
import type { Evening } from '../data/homeSocial';
import '../styles/homeSocial.css';

type Room = Awaited<ReturnType<typeof listParties>>['rooms'][number];
type WatchItem = Awaited<ReturnType<typeof homeWatching>>['items'][number];
type RecoItem = Awaited<ReturnType<typeof homeRecommendations>>['items'][number];
type Media = WatchItem['media'];
type Face = Pick<FriendV3, 'avatarColor' | 'nickname' | 'handle'>;

const WATCH_MAX = 12;
const RECO_MAX = 12;
const MOBILE_LIVE_MAX = 3;
const colorOf = (c: unknown) => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#3b3750');
const norm = (s: unknown) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const initials = (name: unknown) => esc(Array.from(String(name || '?')).slice(0, 2).join('').toUpperCase());
const TINTS = ['#a0552a', '#2d5d73', '#3c4a5c', '#7a2e2e', '#2f5a3e', '#5b3a7a'];
const tintOf = (title: unknown) => TINTS[Array.from(String(title || '')).reduce((h, c) => (h * 31 + (c.codePointAt(0) as number)) >>> 0, 0) % TINTS.length];

const avatar = (f: Face) => '<span class="hsr-av" aria-hidden="true" style="background:' + colorOf(f.avatarColor) + '">' + initials(friendName(f)) + '</span>';

/** Lien de la fiche d'un titre, ou null si l'identifiant n'est pas un entier valide. */
function ficheHref(m: Media | null | undefined) {
  return m && Number.isInteger(m.tmdbId) && m.tmdbId > 0 ? '#/' + (m.type === 'series' ? 'tv' : 'movie') + '/' + m.tmdbId : null;
}

/** Affiche : image TMDB valide, sinon bloc coloré portant le début du titre. */
function posterHTML(src: unknown, title: unknown) {
  const url = posterSrc(src);
  return '<span class="hsr-img' + (url ? '' : ' no-img') + '"' + (url ? '' : ' style="background:' + tintOf(title) + '"') + '>' +
    (url ? '<img src="' + esc(url) + '" alt="" loading="lazy" decoding="async">' : '<span aria-hidden="true">' + esc(String(title || '').slice(0, 14).toUpperCase()) + '</span>') + '</span>';
}

const epCode = (m: Media) => (m.type === 'series' && m.season != null && m.episode != null ? 'S' + m.season + '·E' + m.episode : '');

// ---------- Ensemble, ce soir ----------
/** Salons ouverts (non pleins) dont l'hôte est un ami ou un membre du foyer : même rapprochement par nom que « Chez tes amis » de la page Ensemble. */
export function friendRooms(rooms: readonly Room[], friends: readonly FriendV3[]) {
  const names = new Set<string>();
  friends.filter((f) => !f.muted).forEach((f) => { names.add(norm(f.handle.name)); names.add(norm(f.handle.full)); });
  names.delete('');
  return rooms.filter((r) => names.has(norm(r.host)) && (Number(r.participants) || 0) < (Number(r.maxParticipants) || 0));
}

function roomCard(r: Room) {
  const nb = Number(r.participants) || 0;
  return '<article class="hsr-card hsr-room"><div class="hsr-top">' + posterHTML(r.poster, r.title) + '<div class="hsr-body">' +
    '<span class="hsr-live"><i aria-hidden="true">' + t('</i>En direct · {nb} spectateur', { nb }) + (nb > 1 ? 's' : '') + '</span>' +
    '<h3 class="hsr-t">' + esc(r.title) + '</h3><p class="hsr-sub">' + t('Salon de {host}.', { host: esc(r.host) }) + '</p></div></div>' +
    '<div class="hsr-foot"><span class="hsr-who" aria-hidden="true">' + initials(r.host) + '</span>' +
    '<a class="btn btn-primary hsr-btn" href="#/party/' + encodeURIComponent(r.id) + '" data-go aria-label="' + t('Rejoindre le salon de {host} : {title}', { host: esc(r.host), title: esc(r.title) }) + '">' + t('Rejoindre') + '</a></div></article>';
}

/** Accueil mobile : « Léa regarde en ce moment » en haut de page, avec Rejoindre (les salons ne sont alors plus répétés plus bas). */
function liveCard(r: Room) {
  const nb = Number(r.participants) || 0;
  return '<article class="hsr-mlive"><span class="hsr-live"><i aria-hidden="true">' + t('</i>{host} regarde en ce moment', { host: esc(r.host) }) + '</span>' +
    '<div class="hsr-top">' + posterHTML(r.poster, r.title) + '<div class="hsr-body"><h3 class="hsr-t">' + esc(r.title) + '</h3>' +
    '<p class="hsr-sub">' + t('{nb} spectateur', { nb }) + (nb > 1 ? 's' : '') + '</p></div></div>' +
    '<a class="btn btn-primary hsr-btn hsr-mjoin" href="#/party/' + encodeURIComponent(r.id) + '" data-go aria-label="' + t('Rejoindre le salon de {host} : {title}', { host: esc(r.host), title: esc(r.title) }) + '">' + t('Rejoindre le salon') + '</a></article>';
}

export const mobileLiveHTML = (rooms: readonly Room[]) => rooms.slice(0, MOBILE_LIVE_MAX).map(liveCard).join('');

function eveningCard(e: Evening, friends: readonly FriendV3[]) {
  const going = (e.going || []).map((pid) => friends.find((f) => f.pid === pid)).filter((f): f is FriendV3 => !!f);
  return '<article class="hsr-card"><div class="hsr-top">' + posterHTML(e.poster, e.title) + '<div class="hsr-body">' +
    '<span class="hsr-eye">' + esc(eveningDay(e.startsAt)) + ' · ' + esc(eveningTime(e.startsAt)) + '</span>' +
    '<h3 class="hsr-t">' + esc(e.title || t('Soirée proposée')) + '</h3>' +
    '<p class="hsr-sub">' + (e.host ? t('Proposée par {host}.', { host: esc(e.host) }) + ' ' : '') + (going.length ? t('{length} confirmé{v}.', { length: going.length, v: (going.length > 1 ? 's' : '') }) : '') + '</p></div></div>' +
    '<div class="hsr-foot"><span class="hsr-stack" aria-hidden="true">' + going.slice(0, 3).map(avatar).join('') + '</span>' +
    (hasEveningJoin() && e.joinable !== false ? '<button type="button" class="btn btn-ghost hsr-btn" data-hsr-evening="' + esc(e.id) + '">' + t('Je viens') + '</button>' : '') + '</div></article>';
}

const proposeCard = () => '<article class="hsr-card hsr-card-add"><h3 class="hsr-t">' + t('Rien de prévu ?') + '</h3>' +
  '<p class="hsr-sub">' + t('Choisis un titre, invite tes amis : tout le monde lit au même moment, avec sa propre source.') + '</p>' +
  '<button type="button" class="btn btn-ghost hsr-btn" data-evening-new>' + t('Proposer une soirée') + '</button></article>';

export function tonightHTML(rooms: readonly Room[], evenings: readonly Evening[], friends: readonly FriendV3[]) {
  if (!rooms.length && !evenings.length) return '';
  return '<section class="row-section hsr-sec" id="ensemble-ce-soir" aria-labelledby="h-ensemble-ce-soir"><div class="hsr-head">' +
    '<h2 class="row-title" id="h-ensemble-ce-soir">' + t('Ensemble, ce soir') + '</h2><a class="row-link" href="#/ensemble" data-go>' + t('Tout voir dans Ensemble') + '</a></div>' +
    '<div class="hsr-tonight">' + rooms.map(roomCard).join('') + evenings.map((e) => eveningCard(e, friends)).join('') + proposeCard() + '</div></section>';
}

// ---------- Ce que regardent tes amis ----------
function watchCard(it: WatchItem | null | undefined) {
  const m = it && it.media;
  const href = ficheHref(m);
  if (!m || !m.title || !href || !it.friend) return '';
  const ep = epCode(m);
  const dur = Number(it.duration);
  const pct = it.finished ? 100 : dur > 0 ? Math.min(100, Math.round((it.pos / dur) * 100)) : 0;
  const meta = [ep, it.finished ? t('Terminé') : pct ? pct + ' %' : ''].filter(Boolean).join(' · ');
  const name = friendName(it.friend);
  // Affiche comme les autres rangées, l'ami en pastille par-dessus (variante V1 de la maquette), « En direct » s'il regarde maintenant.
  return '<a class="hsr-po hsr-wpo" href="' + href + '" data-go aria-label="' + esc(name + ' : ' + m.title + (ep ? ', ' + ep : '') + (it.live ? t(', en cours') : '')) + '">' +
    '<span class="hsr-pwrap">' + posterHTML(m.poster, m.title) + '<span class="hsr-fpill">' + avatar(it.friend) + '<span>' + esc(name) + '</span></span>' +
    (it.live ? '<span class="hsr-live hsr-livetag">' + t('En cours') + '</span>' : '') +
    (pct ? '<span class="hsr-pbar" aria-hidden="true"><i style="width:' + pct + '%"></i></span>' : '') + '</span>' +
    '<span class="hsr-pt">' + esc(m.title) + '</span><span class="hsr-pm">' + esc(meta) + '</span></a>';
}

/** « Ce que regardent tes amis » ; `skipLive` : les lectures en cours sont déjà dans « Avec tes amis, maintenant ». */
export function watchingHTML(items: readonly WatchItem[] | null | undefined, skipLive = false) {
  const cards = (items || []).filter((it) => !(skipLive && it && it.live)).map(watchCard).filter(Boolean).slice(0, WATCH_MAX);
  if (!cards.length) return '';
  return '<section class="row-section hsr-sec" id="amis-regardent" aria-labelledby="h-amis-regardent"><div class="hsr-head">' +
    '<h2 class="row-title" id="h-amis-regardent">' + t('Ce que regardent tes amis') + '</h2></div><div class="row">' + cards.join('') + '</div></section>';
}

// ---------- Coups de cœur ----------
function recoCard(it: RecoItem | null | undefined) {
  const m = it && it.media;
  const href = ficheHref(m);
  const word = String((it && it.word) || '').trim();
  if (!m || !m.title || !href || !word || !it.friend) return '';
  const name = friendName(it.friend);
  return '<div class="hsr-reco"><a class="hsr-po" href="' + href + '" data-go aria-label="' + esc(t('{title}, coup de cœur de {name}', { title: m.title, name })) + '">' + posterHTML(m.poster, m.title) +
    '<span class="hsr-pt">' + esc(m.title) + '</span><span class="hsr-pm">' + (m.type === 'series' ? t('Série') : t('Film')) + '</span></a>' +
    '<p class="hsr-quote"><b>' + esc(name) + '</b> — « ' + esc(word) + ' »</p></div>';
}

export function recommendationsHTML(items: readonly RecoItem[] | null | undefined) {
  const cards = (items || []).map(recoCard).filter(Boolean).slice(0, RECO_MAX);
  if (!cards.length) return '';
  return '<section class="row-section hsr-sec" id="coups-de-coeur" aria-labelledby="h-coups-de-coeur"><div class="hsr-head">' +
    '<h2 class="row-title" id="h-coups-de-coeur">' + t('Coups de cœur de tes amis') + '</h2></div><div class="row">' + cards.join('') + '</div></section>';
}

// ---------- Montage ----------
// Les soirées planifiées (LAST-199) alimentent la source et l'action « Je viens » dès le chargement du module.
connectHomeEvenings();
const quiet = <T>(p: Promise<T>) => p.then((r) => r, () => null); // échec réseau silencieux : la section n'apparaît pas
let seq = 0;
let model: { rooms: Room[]; watching: WatchItem[]; recos: RecoItem[] } = { rooms: [], watching: [], recos: [] };
let lastEl: HTMLElement | null = null;
let lastHtml = '';
let lastTop: HTMLElement | null = null;
let lastMobile = '';
let subscribed = false;

let nowEl: HTMLElement | null = null;
let nowHtml = '';
/** Écrit la rangée « maintenant » si elle a changé ; le focus télécommande reste sur le même bouton (présence qui bouge). */
function paintNow(el: HTMLElement | null, html: string) {
  if (!el || (el === nowEl && html === nowHtml)) return;
  const cur = document.activeElement;
  const key = cur instanceof HTMLElement && el.contains(cur) ? cur.outerHTML : '';
  nowEl = el;
  nowHtml = html;
  // eslint-disable-next-line laststream/no-html-sink -- données serveur échappées par esc (nowHTML)
  el.innerHTML = html;
  const same = key ? Array.from(el.querySelectorAll<HTMLElement>('a, button')).find((b) => b.outerHTML === key) : null;
  if (same) same.focus({ preventScroll: true });
}

/** Écrit les sections du bas et la carte mobile si elles ont changé. */
function paintSlots(el: HTMLElement | null, top: HTMLElement | null, html: string, mobile: string) {
  if (el === lastEl && top === lastTop && html === lastHtml && mobile === lastMobile) return;
  lastEl = el;
  lastTop = top;
  lastHtml = html;
  lastMobile = mobile;
  // eslint-disable-next-line laststream/no-html-sink -- données serveur échappées par esc (tonightHTML, watchingHTML, recommendationsHTML)
  if (el) el.innerHTML = html;
  // eslint-disable-next-line laststream/no-html-sink -- données serveur échappées par esc (mobileLiveHTML)
  if (top) top.innerHTML = mobile;
}

/** Écrit les sections à partir du modèle chargé et de l'état du store ; sans effet si rien n'a changé. */
export function renderSlot(s = getState(), at = Date.now()) {
  const el = document.getElementById('social-slot');
  const top = document.getElementById('social-mobile');
  const now = document.getElementById('social-now');
  if (!el && !top && !now) return;
  const friends = circleOf(s);
  const rooms = friendRooms(model.rooms, friends);
  if (!socialAvailable()) { paintNow(now, ''); paintSlots(el, top, '', ''); return; }
  paintNow(now, nowHTML(s, rooms));
  // Les salons passent dans « Avec tes amis, maintenant » quand elle est posée : « Ensemble, ce soir » ne les répète pas.
  paintSlots(el, top, tonightHTML(now ? [] : rooms, upcomingEvenings(at), friends) + watchingHTML(model.watching, !!now) + recommendationsHTML(model.recos), mobileLiveHTML(rooms));
}

/** Charge les trois sources en parallèle puis dessine ; les amis qui arrivent plus tard redessinent sans nouvelle requête. */
export async function paintHomeSocial() {
  if (!socialAvailable()) return;
  const mine = ++seq;
  if (!subscribed) { subscribed = true; subscribe((s) => renderSlot(s)); subscribeEvenings(() => renderSlot()); }
  // Rien du montage précédent (ni d'un autre profil) pendant le chargement : une émission du store ne peut pas le redessiner.
  model = { rooms: [], watching: [], recos: [] };
  renderSlot();
  const [, rooms, watching, recos] = await Promise.all([
    quiet(loadHomeEvenings()),
    quiet(listParties(userStore.currentProfile().id, { limit: 20 })),
    quiet(homeWatching(WATCH_MAX)),
    quiet(homeRecommendations({ limit: RECO_MAX })),
  ]);
  if (mine !== seq) return;
  model = { rooms: (rooms && rooms.rooms) || [], watching: (watching && watching.items) || [], recos: (recos && recos.items) || [] };
  renderSlot();
}

document.addEventListener('click', (e) => {
  const plan = e.target instanceof Element ? e.target.closest('[data-evening-new]') : null;
  if (plan) {
    e.preventDefault();
    // Hors compte ou profil enfant : la page Ensemble explique pourquoi les soirées ne sont pas disponibles.
    if (!openEveningForm({ opener: plan })) location.hash = '#/ensemble';
    return;
  }
  const join = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-hsn-join]') : null;
  if (join) {
    e.preventDefault();
    askJoin(join.dataset.hsnJoin as string);
    return;
  }
  const b = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-hsr-evening]') : null;
  if (!b) return;
  e.preventDefault();
  void joinEvening(b.dataset.hsrEvening as string).then((ok) => { if (!ok) toast(t('Cette soirée n’est plus disponible.')); });
});

/** « Rejoindre » un ami qui regarde seul : lui demande une watch party synchronisée (il accepte depuis sa notification). */
function askJoin(pid: string) {
  const f = circleOf(getState()).find((x) => x.pid === pid);
  const name = f ? friendName(f) : t('Ton ami');
  void requestJoin(pid).then(() => toast(t('Demande envoyée à {f}', { f: name })), () => toast(t('{name} ne peut pas t’accueillir pour le moment.', { name })));
}
