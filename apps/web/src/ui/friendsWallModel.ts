/* Page Amis en mur de tuiles (maquette « Refonte Amis », variante 3, 2026-12-12) : règles de tri et de contenu des tuiles, sans DOM.
 * Une tuile par ami : ce qu'il regarde en fond (sinon le dernier titre de son activité), son état, une ligne de texte.
 * Les profils du foyer ne sont pas des amis : ils sont rangés à part (« Sur ce compte »). */
import type { ActivityItem, FriendV3 } from '../data/socialV3Api';

/** État affiché d'un ami : en direct (il regarde), en ligne, absent, occupé, hors ligne. */
export type WallState = 'live' | 'online' | 'away' | 'dnd' | 'offline';

/** Contenu d'une tuile : l'ami, son état, l'affiche à montrer en fond et le titre correspondant (vide sans titre). */
export interface WallTile {
  friend: FriendV3;
  state: WallState;
  poster: string | null;
  mediaTitle: string;
}

/** Sections de la page : amis présents (du plus joignable au moins), amis hors ligne, profils du foyer. */
export interface WallSections {
  here: WallTile[];
  away: WallTile[];
  household: FriendV3[];
}

const RANK: Record<WallState, number> = { live: 0, online: 1, away: 2, dnd: 3, offline: 4 };

/** État d'un ami : il regarde un titre (et n'est pas hors ligne) = en direct ; sinon son statut. */
export function wallState(f: FriendV3): WallState {
  if (f.status === 'offline') return 'offline';
  if (f.watching && f.watching.title) return 'live';
  return f.status === 'away' || f.status === 'dnd' ? f.status : 'online';
}

/** Dernier titre de l'activité de `pid` (le plus récent), ou null. */
export function lastMediaOf(pid: string, activity: readonly ActivityItem[]): ActivityItem['media'] | null {
  let best: ActivityItem | null = null;
  for (const a of activity) if (a.pid === pid && (!best || a.at > best.at)) best = a;
  return best ? best.media : null;
}

/** Tuile d'un ami : le titre en cours s'il regarde, sinon le dernier titre de son activité (sauf activité masquée). */
export function wallTile(f: FriendV3, activity: readonly ActivityItem[]): WallTile {
  const state = wallState(f);
  if (state === 'live' && f.watching) return { friend: f, state, poster: f.watching.poster || null, mediaTitle: f.watching.title };
  const last = f.hideActivity ? null : lastMediaOf(f.pid, activity);
  return { friend: f, state, poster: last && last.poster ? last.poster : null, mediaTitle: last ? last.title : '' };
}

/** Nom d'affichage pour le tri : surnom, sinon nom du pseudo. */
const nameKey = (f: FriendV3) => (f.nickname || f.handle.name).toLocaleLowerCase();

/** Ordre des tuiles : état (en direct d'abord), favoris, puis nom ; hors ligne : vu le plus récemment d'abord. */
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

/** Sections du mur à partir de l'état social ; les amis en sourdine restent visibles (leur fiche permet de lever la sourdine). */
export function wallSections(s: { friends: readonly FriendV3[]; household: readonly FriendV3[]; activity?: readonly ActivityItem[] }): WallSections {
  const activity = s.activity || [];
  const tiles = s.friends.map((f) => wallTile(f, activity)).sort(byWall);
  return {
    here: tiles.filter((t) => t.state !== 'offline'),
    away: tiles.filter((t) => t.state === 'offline'),
    household: [...s.household].sort((a, b) => nameKey(a).localeCompare(nameKey(b))),
  };
}
