import type { ActivityItem, FriendV3 } from '../data/socialV3Api';

type WhoReason = 'room' | 'watching' | 'listed' | 'started' | 'online' | 'loved' | 'seen' | 'offline';

export interface WhoRow {
  friend: FriendV3;
  reason: WhoReason;
  roomId?: string;
  rating?: number;
}

export interface WhoMedia { type: string; tmdbId: number }

const ORDER: WhoReason[] = ['room', 'watching', 'listed', 'started', 'online', 'loved', 'seen', 'offline'];
const LOVED_RATING = 4;

const sameMedia = (m: { type: string; tmdbId: number }, t: WhoMedia) => m.type === t.type && Number(m.tmdbId) === Number(t.tmdbId);

interface Seen { listed: boolean; started: boolean; finished: boolean; rating?: number }

function note(acc: Seen, a: ActivityItem): void {
  if (a.kind === 'listed' || a.kind === 'favorited') acc.listed = true;
  else if (a.kind === 'started') acc.started = true;
  else if (a.kind === 'finished') acc.finished = true;
  else if (a.kind === 'rated' && typeof a.rating === 'number') { acc.finished = true; acc.rating = Math.max(acc.rating ?? 0, a.rating); }
}

function seenReason(rating: number | undefined): Pick<WhoRow, 'reason' | 'rating'> {
  if (rating === undefined) return { reason: 'seen' };
  return { reason: rating >= LOVED_RATING ? 'loved' : 'seen', rating };
}

function activityReason(pid: string, activity: readonly ActivityItem[], media: WhoMedia): Pick<WhoRow, 'reason' | 'rating'> | null {
  const acc: Seen = { listed: false, started: false, finished: false };
  for (const a of activity) if (a.pid === pid && sameMedia(a.media, media)) note(acc, a);
  if (acc.finished) return seenReason(acc.rating);
  if (acc.started) return { reason: 'started' };
  return acc.listed ? { reason: 'listed' } : null;
}

export function whoRow(f: FriendV3, activity: readonly ActivityItem[], media: WhoMedia, roomOf: ReadonlyMap<string, string>): WhoRow {
  const roomId = roomOf.get(f.pid);
  if (roomId) return { friend: f, reason: 'room', roomId };
  if (f.status !== 'offline' && f.watching && sameMedia(f.watching, media)) return { friend: f, reason: 'watching' };
  const act = f.hideActivity ? null : activityReason(f.pid, activity, media);
  if (act) return { friend: f, ...act };
  return { friend: f, reason: f.status === 'offline' ? 'offline' : 'online' };
}

export const isPickable = (r: WhoRow): boolean => r.reason !== 'room' && r.reason !== 'watching';

const nameKey = (f: FriendV3) => (f.nickname || f.handle.name).toLocaleLowerCase();
const presence = (f: FriendV3) => (f.status === 'offline' ? 1 : 0);

export function whoRows(friends: readonly FriendV3[], activity: readonly ActivityItem[], media: WhoMedia, roomOf: ReadonlyMap<string, string>): WhoRow[] {
  return friends.filter((f) => !f.muted)
    .map((f) => whoRow(f, activity, media, roomOf))
    .sort((a, b) => ORDER.indexOf(a.reason) - ORDER.indexOf(b.reason) || presence(a.friend) - presence(b.friend) || nameKey(a.friend).localeCompare(nameKey(b.friend)));
}

export function launchLabel(names: readonly string[], t: (s: string, p?: Record<string, string | number>) => string): string {
  if (!names.length) return t('Ouvrir un salon pour ce titre');
  if (names.length === 1) return t('Lancer avec {a}', { a: names[0] as string });
  if (names.length === 2) return t('Lancer avec {a} et {b}', { a: names[0] as string, b: names[1] as string });
  return t('Lancer avec {a}, {b} et {n} autres', { a: names[0] as string, b: names[1] as string, n: names.length - 2 });
}
