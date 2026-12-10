import type { SqlDb, SqlRow } from '../sql.js';
import type { RankSignals } from './rank-core.js';
import {
  accumulate,
  blend,
  contextVector,
  decay,
  featureVector,
  norm,
  POSITIVE_KINDS,
  type RecoKind,
  REJECT_KINDS,
  scale,
  signalWeight,
  type TitleFeatures,
  topFeatures,
  type TopFeature,
  type Vec,
} from './taste-core.js';

/**
 * Recommandations : signaux récoltés par l'app (reco_events) et goût de chaque profil (reco_taste), mis à jour à chaque
 * signal. Lectures pour le classement (collaboratif, popularité, lassitude, vus, rejetés) et pour l'administration.
 */

const DAY_MS = 86_400_000;
/** Durée de conservation des signaux. */
export const RETENTION_DAYS = 180;
/** Fenêtre de la lassitude et de la popularité. */
const RECENT_MS = 14 * DAY_MS;
/** Un épisode fini dans les 24 h d'un autre de la même série compte moins (une série ne doit pas tout emporter). */
const BINGE_FACTOR = 0.3;
/** Titres aimés du profil retenus pour le collaboratif. */
const CF_SEEDS = 30;

/** Signal reçu de l'app (validé par la route). */
export interface RecoEventInput {
  kind: RecoKind;
  item: string;
  surface?: string | undefined;
  device?: string | undefined;
  hour?: number | undefined;
  value?: number | undefined;
  explore?: boolean | undefined;
  features?: TitleFeatures | undefined;
}

/** Goût enregistré d'un profil. */
export interface RecoTaste {
  vector: Vec;
  signals: number;
  updatedAt: number;
}

const ENGAGED = ['open', 'trailer', 'play', 'finish', 'rewatch', 'list', 'later', 'like', 'swipe_yes', 'search'];
const inList = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ');
const POS_SQL = inList(POSITIVE_KINDS);
const json = (values: readonly string[]): string => JSON.stringify(values);

function parseVec(raw: unknown): Vec {
  try {
    const parsed = JSON.parse(String(raw)) as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as Vec) : {};
  } catch {
    return {};
  }
}

const countMap = (rows: SqlRow[], key = 'n'): Record<string, number> =>
  Object.fromEntries(rows.map((r) => [String(r.item), Number(r[key])]));

/** Vue d'un signal pour l'administration. */
export interface RecoEventView {
  at: number;
  profileId: string;
  profile: string;
  kind: string;
  item: string;
  surface: string | null;
  device: string | null;
  value: number | null;
  explore: boolean;
}

const toEventView = (r: SqlRow): RecoEventView => ({
  at: Number(r.at),
  profileId: String(r.profile_id),
  profile: String(r.name ?? '?'),
  kind: String(r.kind),
  item: String(r.item),
  surface: r.surface === null ? null : String(r.surface),
  device: r.device === null ? null : String(r.device),
  value: r.value === null ? null : Number(r.value),
  explore: Number(r.explore) === 1,
});

/** Tableau de bord de l'administration. */
export interface RecoOverview {
  /** Signaux par jour (UTC, AAAA-MM-JJ) et par type, 14 derniers jours. */
  byDay: { day: string; kind: string; n: number }[];
  /** Totaux par type sur 7 jours. */
  kinds7d: Record<string, number>;
  /** Exploitation (0) contre exploration (1) sur 7 jours : affichages, fiches ouvertes, lectures. */
  arms: { explore: boolean; impressions: number; opens: number; plays: number }[];
  bySurface: Record<string, number>;
  byDevice: Record<string, number>;
  profiles: { withTaste: number; active7d: number; avgSignals: number };
  /** Abandons (arrêt avant ABANDON_RATIO) et arrêts sur 7 jours. */
  stops: { total: number; abandons: number };
  topLiked: TopFeature[];
  topDisliked: TopFeature[];
  total: number;
}

/** Profil vu par l'administration. */
export interface RecoProfileRow {
  profileId: string;
  name: string;
  account: string;
  isKid: boolean;
  signals: number;
  updatedAt: number;
  events7d: number;
}

export class RecoStore {
  private purgedOn = -1;

  constructor(private readonly db: SqlDb) {}

  /** Enregistre des signaux et met à jour le goût du profil dans la même transaction. Renvoie le nombre de signaux. */
  recordRecoEvents(profileId: string, events: readonly RecoEventInput[], now: number): number {
    return this.db.transaction(() => {
      this.purgeOld(now);
      const insert = this.db.prepare(
        'INSERT INTO reco_events (profile_id, at, kind, item, surface, device, hour, value, explore) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      const taste = this.getRecoTaste(profileId);
      let vector = taste === undefined ? {} : decay(taste.vector, now - taste.updatedAt);
      let signals = taste?.signals ?? 0;
      for (const e of events) {
        const weight = this.effectiveWeight(profileId, e, now);
        insert.run(profileId, now, e.kind, e.item, e.surface ?? null, e.device ?? null, e.hour ?? null, e.value ?? null, e.explore === true ? 1 : 0);
        if (weight === 0) continue;
        signals += 1;
        if (e.features !== undefined) vector = accumulate(vector, { ...featureVector(e.item, e.features), ...contextVector(e.item, e) }, weight);
      }
      this.db
        .prepare(
          `INSERT INTO reco_taste (profile_id, vector, signals, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (profile_id) DO UPDATE SET vector = excluded.vector, signals = excluded.signals, updated_at = excluded.updated_at`,
        )
        .run(profileId, JSON.stringify(vector), signals, now);
      return events.length;
    });
  }

  /** Poids d'un signal : un épisode fini peu après un autre de la même série pèse moins (lu avant l'insertion). */
  private effectiveWeight(profileId: string, e: RecoEventInput, now: number): number {
    const weight = signalWeight(e.kind, e.value ?? null);
    if (e.kind !== 'finish' || !e.item.startsWith('tv:')) return weight;
    const recent = this.db
      .prepare("SELECT 1 AS found FROM reco_events WHERE profile_id = ? AND item = ? AND kind = 'finish' AND at >= ? LIMIT 1")
      .get(profileId, e.item, now - DAY_MS);
    return recent === undefined ? weight : weight * BINGE_FACTOR;
  }

  /** Efface les signaux au-delà de la durée de conservation (une fois par jour UTC et par instance). */
  private purgeOld(now: number): void {
    const day = Math.floor(now / DAY_MS);
    if (day === this.purgedOn) return;
    this.db.prepare('DELETE FROM reco_events WHERE at < ?').run(now - RETENTION_DAYS * DAY_MS);
    this.purgedOn = day;
  }

  /** Goût d'un profil, ou undefined s'il n'a encore aucun signal. */
  getRecoTaste(profileId: string): RecoTaste | undefined {
    const row = this.db.prepare('SELECT vector, signals, updated_at FROM reco_taste WHERE profile_id = ?').get(profileId);
    if (row === undefined) return undefined;
    return { vector: parseVec(row.vector), signals: Number(row.signals), updatedAt: Number(row.updated_at) };
  }

  /**
   * Entrées du classement pour un profil, ou un groupe de profils (soirée à plusieurs : goûts mélangés, vus et rejetés de
   * chacun). Le contexte (heure, appareil) est ajouté par la route.
   */
  getRankingInputs(profileIds: readonly string[], items: readonly string[], now: number): Omit<RankSignals, 'ctx'> {
    const tastes = profileIds.map((id) => this.getRecoTaste(id));
    const known = tastes.filter((t): t is RecoTaste => t !== undefined);
    const vectors = known.map((t) => decay(t.vector, now - t.updatedAt));
    const taste = vectors.length === 1 ? (vectors[0] as Vec) : blend(vectors);
    const signals = known.length === profileIds.length ? Math.min(...known.map((t) => t.signals)) : 0;
    return {
      taste,
      signals,
      cf: this.getCollaborative(profileIds, items, now),
      pop: this.getPopularity(items, now),
      fatigue: this.getFatigue(profileIds, items, now),
      seen: this.getItemsWith(profileIds, items, ['finish']),
      rejected: this.getRejected(profileIds, items),
    };
  }

  /** « Les gens comme toi » : profils qui ont aimé les mêmes titres que toi, et ce qu'ils ont aimé parmi les candidats. */
  private getCollaborative(profileIds: readonly string[], items: readonly string[], now: number): Record<string, number> {
    const seeds = this.db
      .prepare(
        `SELECT item FROM reco_events WHERE profile_id IN (SELECT value FROM json_each(?)) AND kind IN (${POS_SQL}) AND at >= ?
         GROUP BY item ORDER BY MAX(at) DESC LIMIT ?`,
      )
      .all(json(profileIds), now - RETENTION_DAYS * DAY_MS, CF_SEEDS)
      .map((r) => String(r.item));
    if (seeds.length === 0) return {};
    const rows = this.db
      .prepare(
        `SELECT b.item AS item, COUNT(DISTINCT b.profile_id) AS n FROM reco_events a
         JOIN reco_events b ON b.profile_id = a.profile_id AND b.kind IN (${POS_SQL})
         WHERE a.kind IN (${POS_SQL}) AND a.item IN (SELECT value FROM json_each(?))
           AND a.profile_id NOT IN (SELECT value FROM json_each(?))
           AND b.item IN (SELECT value FROM json_each(?))
         GROUP BY b.item`,
      )
      .all(json(seeds), json(profileIds), json(items));
    const counts = countMap(rows);
    const max = Math.max(0, ...Object.values(counts));
    return max === 0 ? {} : Object.fromEntries(Object.entries(counts).map(([k, n]) => [k, n / max]));
  }

  /** Profils qui ont aimé chaque candidat ces 14 derniers jours (tous profils). */
  private getPopularity(items: readonly string[], now: number): Record<string, number> {
    const rows = this.db
      .prepare(
        `SELECT item, COUNT(DISTINCT profile_id) AS n FROM reco_events
         WHERE at >= ? AND kind IN (${POS_SQL}, 'play') AND item IN (SELECT value FROM json_each(?)) GROUP BY item`,
      )
      .all(now - RECENT_MS, json(items));
    return countMap(rows);
  }

  /** Affichages sans aucun clic ni lecture ces 14 derniers jours, par candidat. */
  private getFatigue(profileIds: readonly string[], items: readonly string[], now: number): Record<string, number> {
    const rows = this.db
      .prepare(
        `SELECT item, SUM(kind = 'impression') AS imp, SUM(kind IN (${inList(ENGAGED)})) AS eng FROM reco_events
         WHERE profile_id IN (SELECT value FROM json_each(?)) AND at >= ? AND item IN (SELECT value FROM json_each(?)) GROUP BY item`,
      )
      .all(json(profileIds), now - RECENT_MS, json(items));
    return Object.fromEntries(rows.filter((r) => Number(r.eng) === 0 && Number(r.imp) > 0).map((r) => [String(r.item), Number(r.imp)]));
  }

  private getItemsWith(profileIds: readonly string[], items: readonly string[], kinds: readonly string[]): Set<string> {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT item FROM reco_events WHERE profile_id IN (SELECT value FROM json_each(?))
         AND kind IN (${inList(kinds)}) AND item IN (SELECT value FROM json_each(?))`,
      )
      .all(json(profileIds), json(items));
    return new Set(rows.map((r) => String(r.item)));
  }

  /** Titres dont le dernier avis explicite est un rejet (« Pas pour moi », mauvaise note), pour l'un des profils. */
  private getRejected(profileIds: readonly string[], items: readonly string[]): Set<string> {
    const kinds = [...REJECT_KINDS, 'like', 'list', 'rewatch'];
    const rows = this.db
      .prepare(
        `SELECT profile_id, item, kind FROM reco_events e WHERE profile_id IN (SELECT value FROM json_each(?))
         AND item IN (SELECT value FROM json_each(?)) AND kind IN (${inList(kinds)})
         AND at = (SELECT MAX(at) FROM reco_events f WHERE f.profile_id = e.profile_id AND f.item = e.item AND f.kind IN (${inList(kinds)}))`,
      )
      .all(json(profileIds), json(items));
    return new Set(rows.filter((r) => (REJECT_KINDS as readonly string[]).includes(String(r.kind))).map((r) => String(r.item)));
  }

  // Administration

  /** Tableau de bord : volumes, entonnoir, exploration, profils et traits les plus aimés. */
  getRecoOverview(now: number): RecoOverview {
    const since14 = now - 14 * DAY_MS;
    const since7 = now - 7 * DAY_MS;
    const byDay = this.db
      .prepare('SELECT CAST(at / 86400000 AS INTEGER) AS d, kind, COUNT(*) AS n FROM reco_events WHERE at >= ? GROUP BY d, kind ORDER BY d, kind')
      .all(since14)
      .map((r) => ({ day: new Date(Number(r.d) * DAY_MS).toISOString().slice(0, 10), kind: String(r.kind), n: Number(r.n) }));
    const group = (column: string): Record<string, number> =>
      Object.fromEntries(
        this.db
          .prepare(`SELECT COALESCE(${column}, '?') AS k, COUNT(*) AS n FROM reco_events WHERE at >= ? GROUP BY k`)
          .all(since7)
          .map((r) => [String(r.k), Number(r.n)]),
      );
    const arms = this.db
      .prepare(
        `SELECT explore, SUM(kind = 'impression') AS imp, SUM(kind = 'open') AS opens, SUM(kind IN ('play', 'rewatch')) AS plays
         FROM reco_events WHERE at >= ? GROUP BY explore ORDER BY explore`,
      )
      .all(since7)
      .map((r) => ({ explore: Number(r.explore) === 1, impressions: Number(r.imp), opens: Number(r.opens), plays: Number(r.plays) }));
    const stops = this.db
      .prepare("SELECT COUNT(*) AS total, COALESCE(SUM(value < 0.15), 0) AS abandons FROM reco_events WHERE at >= ? AND kind = 'stop'")
      .get(since7) as SqlRow;
    const total = Number(this.db.prepare('SELECT COUNT(*) AS n FROM reco_events').get()?.n ?? 0);
    const { liked, disliked } = topFeatures(this.getGlobalTaste(), 40);
    return {
      byDay,
      kinds7d: group('kind'),
      arms,
      bySurface: group('surface'),
      byDevice: group('device'),
      profiles: this.getProfileCounts(since7),
      stops: { total: Number(stops.total), abandons: Number(stops.abandons) },
      topLiked: liked,
      topDisliked: disliked,
      total,
    };
  }

  private getProfileCounts(since: number): RecoOverview['profiles'] {
    const taste = this.db.prepare('SELECT COUNT(*) AS n, COALESCE(AVG(signals), 0) AS avg FROM reco_taste').get() as SqlRow;
    const active = this.db.prepare('SELECT COUNT(DISTINCT profile_id) AS n FROM reco_events WHERE at >= ?').get(since) as SqlRow;
    return { withTaste: Number(taste.n), active7d: Number(active.n), avgSignals: Math.round(Number(taste.avg)) };
  }

  /** Somme des goûts normés de tous les profils (chacun compte autant). */
  private getGlobalTaste(): Vec {
    const out: Vec = {};
    for (const row of this.db.prepare('SELECT vector FROM reco_taste ORDER BY updated_at DESC LIMIT 2000').all()) {
      const v = parseVec(row.vector);
      const n = norm(v);
      if (n === 0) continue;
      for (const [k, w] of Object.entries(scale(v, 1 / n))) out[k] = (out[k] ?? 0) + w;
    }
    return out;
  }

  /** Profils qui ont un goût, du plus récemment mis à jour au plus ancien. */
  listRecoProfiles(now: number, limit: number): RecoProfileRow[] {
    return this.db
      .prepare(
        `SELECT t.profile_id, p.name, p.is_kid, a.username, t.signals, t.updated_at,
           (SELECT COUNT(*) FROM reco_events e WHERE e.profile_id = t.profile_id AND e.at >= ?) AS ev
         FROM reco_taste t JOIN profiles p ON p.id = t.profile_id JOIN accounts a ON a.id = p.account_id
         ORDER BY t.updated_at DESC LIMIT ?`,
      )
      .all(now - 7 * DAY_MS, limit)
      .map((r) => ({
        profileId: String(r.profile_id),
        name: String(r.name),
        account: String(r.username),
        isKid: Number(r.is_kid) === 1,
        signals: Number(r.signals),
        updatedAt: Number(r.updated_at),
        events7d: Number(r.ev),
      }));
  }

  /** Derniers signaux, de tous les profils ou d'un seul. */
  listRecoEvents(limit: number, profileId?: string): RecoEventView[] {
    const where = profileId === undefined ? '' : 'WHERE e.profile_id = ?';
    const params = profileId === undefined ? [limit] : [profileId, limit];
    return this.db
      .prepare(`SELECT e.*, p.name FROM reco_events e LEFT JOIN profiles p ON p.id = e.profile_id ${where} ORDER BY e.id DESC LIMIT ?`)
      .all(...params)
      .map(toEventView);
  }
}
