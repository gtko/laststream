/* Rangée « Avec tes amis, maintenant » de l'accueil (concept 1 de la maquette amis, 2026-12-11) : ce que regardent les amis
 * en ce moment (présence en direct du store social, aucune requête en plus), leurs salons ouverts, puis une carte des amis en
 * ligne qui propose une soirée. Seule vue des amis en mode TV (le rail d'avatars y est masqué). Tout texte venant du serveur
 * passe par esc(). Les actions sont branchées par homeSocialRows (Rejoindre = demande de watch party synchronisée). */
import { circleOf, friendName } from '../data/homeSocial';
import { avatarHTML, episodeCode, progressPct } from './socialFmt';
import { safeTmdbImage } from './safeImg';
import { esc } from './util';
import { t } from '../i18n';
import type { SocialState } from '../data/socialStore';
import type { FriendV3 } from '../data/socialV3Api';
import '../styles/homeSocial.css';

/** Salon ouvert d'un ami (listParties, déjà filtré par friendRooms). */
export interface NowRoom {
  id: string;
  host: string;
  title: string;
  poster?: string | null;
  participants?: number;
  maxParticipants?: number;
}

/** Cartes « regarde » au plus (les salons passent avant). */
const NOW_MAX = 8;
/** Visages de la carte « en ligne ». */
const ONLINE_FACES = 3;

const norm = (s: unknown) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

/** Ami qui héberge le salon (même rapprochement par nom que friendRooms). */
export function roomHost(r: NowRoom, friends: readonly FriendV3[]): FriendV3 | undefined {
  const h = norm(r.host);
  return h ? friends.find((f) => norm(f.handle.name) === h || norm(f.handle.full) === h) : undefined;
}

/** Modèle de la rangée : salons, amis qui regardent seuls (pas déjà hôtes d'un salon), amis en ligne sans lecture. */
export function nowModel(s: Pick<SocialState, 'friends' | 'household'>, rooms: readonly NowRoom[]) {
  const circle = circleOf(s).filter((f) => !f.muted);
  const hosts = new Set(rooms.map((r) => roomHost(r, circle)?.pid).filter(Boolean));
  const watching = circle.filter((f) => f.watching && f.watching.title && !hosts.has(f.pid)).slice(0, NOW_MAX);
  const online = circle.filter((f) => !f.watching && f.status !== 'offline');
  return { rooms: rooms.slice(0, NOW_MAX), watching, online, watchers: watching.length + hosts.size };
}

/** Image de fond d'une carte : l'affiche recadrée, ou un aplat si aucune image TMDB valide. */
function artHTML(poster: unknown) {
  const url = safeTmdbImage(poster, 'w500');
  return '<span class="hsn-art' + (url ? '' : ' no-img') + '" aria-hidden="true">' + (url ? '<img src="' + esc(url) + '" alt="" loading="lazy" decoding="async">' : '') + '</span>';
}

const fiche = (w: { type: string; tmdbId: number }) => (Number.isInteger(w.tmdbId) && w.tmdbId > 0 ? '#/' + (w.type === 'series' ? 'tv' : 'movie') + '/' + w.tmdbId : '');

/** Carte 16:9 d'un ami qui regarde seul : Rejoindre (demande de watch party) et Regarder seul. Partagée avec la page Ensemble. */
export function watchCard(f: FriendV3) {
  const w = f.watching!;
  const name = friendName(f);
  const ep = episodeCode(w);
  const pct = progressPct(w);
  const href = fiche(w);
  return '<article class="hsn-card"><div class="hsn-media">' + artHTML(w.poster) +
    '<span class="hsn-badge">' + (w.paused ? t('En pause') : t('En train de regarder')) + '</span>' +
    '<span class="hsn-who">' + avatarHTML(f, 'hsn-av') + '<span class="hsn-txt"><b>' + esc(name) + '</b><span>' + esc(w.title + (ep ? ' · ' + ep : '')) + '</span></span></span>' +
    '<span class="hsn-bar" aria-hidden="true"><i style="width:' + pct + '%"></i></span></div>' +
    '<div class="hsn-acts"><button type="button" class="btn btn-primary hsn-btn" data-hsn-join="' + esc(f.pid) + '">' + t('Rejoindre {name}', { name: esc(name) }) + '</button>' +
    (href ? '<a class="btn btn-ghost hsn-btn" href="' + href + '" data-go aria-label="' + esc(t('Regarder seul : {title}', { title: w.title })) + '">' + t('Regarder seul') + '</a>' : '') + '</div></article>';
}

/** Carte 16:9 d'un salon ouvert ; `label` : pastille (« Salon ouvert » par défaut, « Salon public » sur la page Ensemble). */
export function roomCard(r: NowRoom, friends: readonly FriendV3[], label = t('Salon ouvert')) {
  const host = roomHost(r, friends);
  const nb = Number(r.participants) || 0;
  const left = Math.max(0, (Number(r.maxParticipants) || 0) - nb);
  const face = host ? avatarHTML(host, 'hsn-av') : '<span class="ss-av hsn-av"><span class="ss-ini" aria-hidden="true">' + esc(Array.from(r.host || '?')[0] || '?') + '</span></span>';
  const sub = [r.title, t('soirée à {nb}', { nb }), left === 1 ? t('1 place') : t('{n} places', { n: left })].join(' · ');
  return '<article class="hsn-card is-room"><div class="hsn-media">' + artHTML(r.poster) +
    '<span class="hsn-badge is-live">' + esc(label) + '</span>' +
    '<span class="hsn-who">' + face + '<span class="hsn-txt"><b>' + esc(r.host) + '</b><span>' + esc(sub) + '</span></span></span></div>' +
    '<div class="hsn-acts"><a class="btn btn-primary hsn-btn" href="#/party/' + encodeURIComponent(r.id) + '" data-go aria-label="' +
    esc(t('Rejoindre le salon de {host} : {title}', { host: r.host, title: r.title })) + '">' + t('Rejoindre le salon') + '</a></div></article>';
}

/** « Inès, Sam et Malo » (au-delà de trois : « Inès, Sam et 4 autres »). */
export function namesList(list: readonly FriendV3[]) {
  const names = list.map(friendName);
  if (names.length <= 1) return names[0] || '';
  if (names.length <= ONLINE_FACES) return t('{a} et {b}', { a: names.slice(0, -1).join(', '), b: names[names.length - 1] });
  return t('{a} et {n} autres', { a: names.slice(0, 2).join(', '), n: names.length - 2 });
}

function onlineCard(online: readonly FriendV3[], nobody: boolean) {
  const who = namesList(online);
  return '<article class="hsn-card hsn-online"><span class="hsn-stack" aria-hidden="true">' + online.slice(0, ONLINE_FACES).map((f) => avatarHTML(f, 'hsn-av')).join('') + '</span>' +
    '<p class="hsn-ot">' + esc(online.length > 1 ? t('{who} sont en ligne', { who }) : t('{who} est en ligne', { who })) + '</p>' +
    '<p class="hsn-os">' + (nobody ? t('Personne ne regarde encore') : t('Libres pour regarder avec toi')) + '</p>' +
    '<div class="hsn-acts"><button type="button" class="btn btn-ghost hsn-btn" data-evening-new>' + t('Lancer une soirée') + '</button></div></article>';
}

/** HTML de la rangée ; chaîne vide quand aucun ami ne regarde, n'héberge de salon ni n'est en ligne. */
export function nowHTML(s: Pick<SocialState, 'friends' | 'household'>, rooms: readonly NowRoom[]) {
  const m = nowModel(s, rooms);
  if (!m.rooms.length && !m.watching.length && !m.online.length) return '';
  const circle = circleOf(s);
  const count = [m.watchers ? (m.watchers > 1 ? t('{n} regardent', { n: m.watchers }) : t('1 regarde')) : '', m.online.length ? t('{n} en ligne', { n: m.online.length }) : ''].filter(Boolean).join(' · ');
  return '<section class="row-section hsn-sec" id="amis-maintenant" aria-labelledby="h-amis-maintenant"><div class="hsn-head">' +
    '<h2 class="row-title" id="h-amis-maintenant">' + t('Avec tes amis, maintenant') + '</h2><span class="hsn-count">' + esc(count) + '</span></div>' +
    '<div class="hsn-row">' + m.rooms.map((r) => roomCard(r, circle)).join('') + m.watching.map(watchCard).join('') +
    (m.online.length ? onlineCard(m.online, !m.watchers) : '') + '</div></section>';
}
