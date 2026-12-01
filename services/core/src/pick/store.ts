import type { SqlDb, SqlRow } from '../user/sql.js';

/**
 * Séances de choix à plusieurs (LAST-1693) : une pile de titres partagée entre les profils d'un même compte (les
 * téléphones du foyer). Chacun garde ou passe ; un titre gardé par tous les participants est un « match ».
 * Une seule séance ouverte par compte : en ouvrir une nouvelle ferme la précédente. Appelé par UserStore.
 */

/** Durée de vie d'une séance : une soirée. */
const PICK_TTL_MS = 3 * 3_600_000;
/** Taille maximale d'une pile. */
export const PICK_MAX_DECK = 60;
/** Participants au plus (profils d'un compte). */
const MAX_MEMBERS = 12;

/** Carte de la pile : clé `movie:123` / `tv:456` et ce qu'il faut pour l'afficher sans redemander TMDB. */
export interface PickCard {
  k: string;
  n: string;
  p?: string;
  b?: string;
  y?: string;
}

/** Filtres choisis à l'ouverture (affichés aux autres participants). */
export interface PickFilters {
  media: 'movie' | 'tv';
  mood?: string;
  length?: string;
}

export interface PickSessionRow {
  id: string;
  accountId: string;
  createdBy: string;
  filters: PickFilters;
  deck: PickCard[];
  createdAt: number;
  expiresAt: number;
}

interface PickVote {
  profileId: string;
  item: string;
  vote: 0 | 1;
}

export interface PickState {
  session: PickSessionRow;
  members: string[];
  votes: PickVote[];
}

function parse<T>(raw: unknown, fallback: T): T {
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return fallback;
  }
}

function toSession(row: SqlRow): PickSessionRow {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    createdBy: String(row.created_by),
    filters: parse<PickFilters>(row.filters, { media: 'movie' }),
    deck: parse<PickCard[]>(row.deck, []),
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
  };
}

/** Ouvre une séance (ferme celle encore ouverte du compte, purge les séances expirées) ; le créateur y participe. */
export function openPickSession(
  db: SqlDb,
  input: { id: string; accountId: string; profileId: string; filters: PickFilters; deck: readonly PickCard[]; now: number },
): void {
  db.transaction(() => {
    db.prepare('DELETE FROM pick_sessions WHERE expires_at < ? OR ended_at IS NOT NULL').run(input.now);
    db.prepare('UPDATE pick_sessions SET ended_at = ? WHERE account_id = ? AND ended_at IS NULL').run(input.now, input.accountId);
    db.prepare(
      'INSERT INTO pick_sessions (id, account_id, created_by, filters, deck, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      input.id,
      input.accountId,
      input.profileId,
      JSON.stringify(input.filters),
      JSON.stringify(input.deck.slice(0, PICK_MAX_DECK)),
      input.now,
      input.now + PICK_TTL_MS,
    );
    db.prepare('INSERT INTO pick_members (session_id, profile_id, joined_at) VALUES (?, ?, ?)').run(input.id, input.profileId, input.now);
  });
}

/** Séance ouverte du compte (ou celle demandée, si elle est au compte et ouverte), avec participants et votes. */
export function pickState(db: SqlDb, accountId: string, now: number, sessionId?: string): PickState | undefined {
  const row =
    sessionId === undefined
      ? db
          .prepare('SELECT * FROM pick_sessions WHERE account_id = ? AND ended_at IS NULL AND expires_at >= ? ORDER BY created_at DESC LIMIT 1')
          .get(accountId, now)
      : db
          .prepare('SELECT * FROM pick_sessions WHERE id = ? AND account_id = ? AND ended_at IS NULL AND expires_at >= ?')
          .get(sessionId, accountId, now);
  if (row === undefined) return undefined;
  const session = toSession(row);
  const members = db
    .prepare('SELECT profile_id FROM pick_members WHERE session_id = ? ORDER BY joined_at')
    .all(session.id)
    .map((r) => String(r.profile_id));
  const votes = db
    .prepare('SELECT profile_id, item, vote FROM pick_votes WHERE session_id = ?')
    .all(session.id)
    .map((r) => ({ profileId: String(r.profile_id), item: String(r.item), vote: (Number(r.vote) === 1 ? 1 : 0) as 0 | 1 }));
  return { session, members, votes };
}

/** Ajoute un participant ; false si la séance est pleine. */
export function joinPickSession(db: SqlDb, sessionId: string, profileId: string, now: number): boolean {
  const count = Number(db.prepare('SELECT COUNT(*) AS n FROM pick_members WHERE session_id = ?').get(sessionId)?.n ?? 0);
  const already = db.prepare('SELECT 1 AS found FROM pick_members WHERE session_id = ? AND profile_id = ?').get(sessionId, profileId);
  if (already !== undefined) return true;
  if (count >= MAX_MEMBERS) return false;
  db.prepare('INSERT INTO pick_members (session_id, profile_id, joined_at) VALUES (?, ?, ?)').run(sessionId, profileId, now);
  return true;
}

/** Enregistre des votes (le dernier vote d'un titre remplace le précédent). Seuls les titres de la pile comptent. */
export function recordPickVotes(db: SqlDb, session: PickSessionRow, profileId: string, votes: readonly { k: string; v: 0 | 1 }[], now: number): void {
  const deck = new Set(session.deck.map((c) => c.k));
  db.transaction(() => {
    const stmt = db.prepare(
      `INSERT INTO pick_votes (session_id, profile_id, item, vote, voted_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (session_id, profile_id, item) DO UPDATE SET vote = excluded.vote, voted_at = excluded.voted_at`,
    );
    for (const { k, v } of votes) if (deck.has(k)) stmt.run(session.id, profileId, k, v, now);
  });
}

/** Ferme une séance du compte ; false si elle n'existe pas ou est déjà fermée. */
export function endPickSession(db: SqlDb, accountId: string, sessionId: string, now: number): boolean {
  const res = db.prepare('UPDATE pick_sessions SET ended_at = ? WHERE id = ? AND account_id = ? AND ended_at IS NULL').run(now, sessionId, accountId);
  return Number(res.changes) > 0;
}

/**
 * Matchs : titres gardés par tous les participants (au moins deux), dans l'ordre de la pile. `near` : titres gardés par
 * tous sauf un (à partir de trois participants), pour proposer un « presque » quand rien ne fait l'unanimité.
 */
export function pickMatches(state: PickState): { matches: string[]; near: string[] } {
  const n = state.members.length;
  const likes = new Map<string, number>();
  for (const v of state.votes) if (v.vote === 1 && state.members.includes(v.profileId)) likes.set(v.item, (likes.get(v.item) ?? 0) + 1);
  const order = state.session.deck.map((c) => c.k);
  const matches = n >= 2 ? order.filter((k) => likes.get(k) === n) : [];
  const near = n >= 3 ? order.filter((k) => likes.get(k) === n - 1) : [];
  return { matches, near };
}
