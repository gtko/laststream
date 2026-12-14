/* « Avec qui ? » (maquette « Refonte Amis », variante 5, 2026-12-12) : sur la fiche d'un titre, les amis classés pour CE titre,
 * avec la raison en clair. Sans DOM : les raisons viennent de la présence (il le regarde, il est dans un salon) et de l'activité
 * des amis (il l'a mis dans sa liste, commencé, noté, fini). */
import type { ActivityItem, FriendV3 } from '../data/socialV3Api';

/** Raison mise en avant, de la plus forte à la plus faible. `room` et `watching` se rejoignent ; les autres se cochent. */
type WhoReason = 'room' | 'watching' | 'listed' | 'started' | 'online' | 'loved' | 'seen' | 'offline';

export interface WhoRow {
  friend: FriendV3;
  reason: WhoReason;
  /** Salon de l'ami (raison `room`). */
  roomId?: string;
  /** Note sur 5 posée par l'ami (raisons `loved` et `seen`). */
  rating?: number;
}

/** Titre de la fiche. */
export interface WhoMedia { type: string; tmdbId: number }

const ORDER: WhoReason[] = ['room', 'watching', 'listed', 'started', 'online', 'loved', 'seen', 'offline'];
/** Note à partir de laquelle « il a adoré » (sur 5). */
const LOVED_RATING = 4;

const sameMedia = (m: { type: string; tmdbId: number }, t: WhoMedia) => m.type === t.type && Number(m.tmdbId) === Number(t.tmdbId);

interface Seen { listed: boolean; started: boolean; finished: boolean; rating?: number }

/** Ajoute un événement d'activité (de cet ami, pour ce titre) au relevé. */
function note(acc: Seen, a: ActivityItem): void {
  if (a.kind === 'listed' || a.kind === 'favorited') acc.listed = true;
  else if (a.kind === 'started') acc.started = true;
  else if (a.kind === 'finished') acc.finished = true;
  else if (a.kind === 'rated' && typeof a.rating === 'number') { acc.finished = true; acc.rating = Math.max(acc.rating ?? 0, a.rating); }
}

/** Fini ou noté : « a adoré » dès LOVED_RATING, sinon « déjà vu » (avec la note s'il y en a une). */
function seenReason(rating: number | undefined): Pick<WhoRow, 'reason' | 'rating'> {
  if (rating === undefined) return { reason: 'seen' };
  return { reason: rating >= LOVED_RATING ? 'loved' : 'seen', rating };
}

/** Ce que l'activité dit d'un ami pour ce titre : fini / noté, commencé, dans sa liste (l'événement le plus fort l'emporte). */
function activityReason(pid: string, activity: readonly ActivityItem[], media: WhoMedia): Pick<WhoRow, 'reason' | 'rating'> | null {
  const acc: Seen = { listed: false, started: false, finished: false };
  for (const a of activity) if (a.pid === pid && sameMedia(a.media, media)) note(acc, a);
  if (acc.finished) return seenReason(acc.rating);
  if (acc.started) return { reason: 'started' };
  return acc.listed ? { reason: 'listed' } : null;
}

/** Ligne d'un ami : salon, titre en cours, puis activité, puis présence. */
export function whoRow(f: FriendV3, activity: readonly ActivityItem[], media: WhoMedia, roomOf: ReadonlyMap<string, string>): WhoRow {
  const roomId = roomOf.get(f.pid);
  if (roomId) return { friend: f, reason: 'room', roomId };
  if (f.status !== 'offline' && f.watching && sameMedia(f.watching, media)) return { friend: f, reason: 'watching' };
  const act = f.hideActivity ? null : activityReason(f.pid, activity, media);
  if (act) return { friend: f, ...act };
  return { friend: f, reason: f.status === 'offline' ? 'offline' : 'online' };
}

/** Une ligne se coche (invitation) ; un ami dans un salon ou qui regarde déjà ce titre se rejoint. */
export const isPickable = (r: WhoRow): boolean => r.reason !== 'room' && r.reason !== 'watching';

const nameKey = (f: FriendV3) => (f.nickname || f.handle.name).toLocaleLowerCase();
const presence = (f: FriendV3) => (f.status === 'offline' ? 1 : 0);

/** Amis classés pour ce titre (jamais les amis en sourdine) : raison, puis présents d'abord, puis nom. */
export function whoRows(friends: readonly FriendV3[], activity: readonly ActivityItem[], media: WhoMedia, roomOf: ReadonlyMap<string, string>): WhoRow[] {
  return friends.filter((f) => !f.muted)
    .map((f) => whoRow(f, activity, media, roomOf))
    .sort((a, b) => ORDER.indexOf(a.reason) - ORDER.indexOf(b.reason) || presence(a.friend) - presence(b.friend) || nameKey(a.friend).localeCompare(nameKey(b.friend)));
}

/** Libellé du bouton de lancement : « Lancer avec Léa », « … Léa et Malo », « … Léa, Malo et 2 autres » ; sans choix, ouvrir un salon. */
export function launchLabel(names: readonly string[], t: (s: string, p?: Record<string, string | number>) => string): string {
  if (!names.length) return t('Ouvrir un salon pour ce titre');
  if (names.length === 1) return t('Lancer avec {a}', { a: names[0] as string });
  if (names.length === 2) return t('Lancer avec {a} et {b}', { a: names[0] as string, b: names[1] as string });
  return t('Lancer avec {a}, {b} et {n} autres', { a: names[0] as string, b: names[1] as string, n: names.length - 2 });
}
