import type { ActivityItem, FriendV3 } from '../data/socialV3Api';

export type WallState = 'live' | 'online' | 'away' | 'dnd' | 'offline';

export interface WallTile {
  friend: FriendV3;
  state: WallState;
  poster: string | null;
  mediaTitle: string;
}

export interface WallSections {
  here: WallTile[];
  away: WallTile[];
  household: FriendV3[];
}

const RANK: Record<WallState, number> = { live: 0, online: 1, away: 2, dnd: 3, offline: 4 };

export function wallState(f: FriendV3): WallState {
  if (f.status === 'offline') return 'offline';
  if (f.watching && f.watching.title) return 'live';
  return f.status === 'away' || f.status === 'dnd' ? f.status : 'online';
}

export function lastMediaOf(pid: string, activity: readonly ActivityItem[]): ActivityItem['media'] | null {
  let best: ActivityItem | null = null;
  for (const a of activity) if (a.pid === pid && (!best || a.at > best.at)) best = a;
  return best ? best.media : null;
}

export function wallTile(f: FriendV3, activity: readonly ActivityItem[]): WallTile {
  const state = wallState(f);
  if (state === 'live' && f.watching) return { friend: f, state, poster: f.watching.poster || null, mediaTitle: f.watching.title };
  const last = f.hideActivity ? null : lastMediaOf(f.pid, activity);
  return { friend: f, state, poster: last && last.poster ? last.poster : null, mediaTitle: last ? last.title : '' };
}

const nameKey = (f: FriendV3) => (f.nickname || f.handle.name).toLocaleLowerCase();

export function byWall(a: WallTile, b: WallTile): number {
  const r = RANK[a.state] - RANK[b.state];
  if (r) return r;
  const fav = Number(!!b.friend.favorite) - Number(!!a.friend.favorite);
  if (fav) return fav;
  if (a.state === 'offline') {
    const seen = (b.friend.lastSeen || 0) - (a.friend.lastSeen || 0);
    if (seen) return seen;
  }
  return nameKey(a.friend).localeCompare(nameKey(b.friend));
}

export function wallSections(s: { friends: readonly FriendV3[]; household: readonly FriendV3[]; activity?: readonly ActivityItem[] }): WallSections {
  const activity = s.activity || [];
  const tiles = s.friends.map((f) => wallTile(f, activity)).sort(byWall);
  return {
    here: tiles.filter((t) => t.state !== 'offline'),
    away: tiles.filter((t) => t.state === 'offline'),
    household: [...s.household].sort((a, b) => nameKey(a).localeCompare(nameKey(b))),
  };
}
