import { randomUUID } from 'node:crypto';
import { nextOccurrences, type SeriesRule } from './evening-recurrence.js';
import type { SqlDb, SqlParam } from './sql.js';

const WINDOW_SIZE = 4;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MIN_LEAD_MS = MINUTE_MS;
const MAX_AHEAD_MS = 90 * DAY_MS;
const MAX_UNTIL_AHEAD_MS = 365 * DAY_MS;
const TITLE_MAX = 80;
const MAX_GUESTS = 19;
const MAX_ONE_OFF = 10;
const MAX_SERIES = 5;
const REMINDER_LEAD_MS = 15 * MINUTE_MS;
const PURGE_AFTER_MS = 30 * DAY_MS;
const TICK_BATCH = 200;
const LIVE_GRACE_MS = 2 * 60 * MINUTE_MS;
export const MAX_EVENING_PAGE = 50;

type EveningResponse = 'pending' | 'yes' | 'maybe' | 'no';
type Answer = 'yes' | 'maybe' | 'no';
type EveningStatus = 'scheduled' | 'cancelled';
type SeriesStatus = 'active' | 'stopped';
export type EveningScope = 'occurrence' | 'series';
type EveningListScope = 'upcoming' | 'past' | 'invites';

export interface SeriesRuleInput {
  tz: string;
  weekday: number;
  localTime: string;
  interval: 1 | 2;
  untilAt: number | null;
}

export interface EveningCreateInput {
  title: string;
  startsAt: number;
  tz: string;
  guests: readonly string[];
  series?: SeriesRuleInput;
}

export type EveningChange =
  | { scope: 'occurrence'; title?: string; startsAt?: number }
  | ({ scope: 'series'; title?: string } & Partial<SeriesRuleInput>);

export interface EveningListOptions {
  scope: EveningListScope;
  cursor?: string;
  limit: number;
}

interface EveningGuest {
  pid: string;
  response: EveningResponse;
  respondedAt: number | null;
}

interface EveningSeriesView {
  id: string;
  status: SeriesStatus;
  tz: string;
  weekday: number;
  localTime: string;
  interval: 1 | 2;
  untilAt: number | null;
}

export interface EveningView {
  id: string;
  title: string;
  startsAt: number;
  tz: string;
  status: EveningStatus;
  overridden: boolean;
  hostPid: string;
  role: 'host' | 'guest';
  myResponse: EveningResponse;
  partyId: string | null;
  series: EveningSeriesView | null;
  guests: EveningGuest[];
}

export type EveningFailure =
  | { result: 'evening_not_found' }
  | { result: 'not_host' }
  | { result: 'not_friend' }
  | { result: 'evening_closed' }
  | { result: 'too_many_evenings' }
  | { result: 'invalid_body' };

export type EveningCreateOutcome = EveningFailure | { result: 'ok'; evening: EveningView };
export type EveningGetOutcome = { result: 'evening_not_found' } | { result: 'ok'; evening: EveningView };
export type EveningListOutcome = { result: 'invalid_body' } | { result: 'ok'; items: EveningView[]; nextCursor: string | null };
export type EveningUpdateOutcome = EveningFailure | { result: 'ok'; evening: EveningView | null; removed?: RemovedEvening[] };

interface RemovedEvening {
  eveningId: string;
  hostPid: string;
  pids: string[];
}
export type EveningOutcome = EveningFailure | { result: 'ok' };

interface EveningReminder {
  type: 'reminder';
  eveningId: string;
  title: string;
  startsAt: number;
  tz: string;
  hostPid: string;
}

interface EveningEffect {
  pids: string[];
  event: EveningReminder;
}

export interface TickOutcome {
  effects: EveningEffect[];
  nextWake: number | null;
}

interface EveningRow {
  id: string;
  series_id: string | null;
  host_pid: string;
  title: string;
  tz: string;
  starts_at: number;
  status: string;
  overridden: number;
  party_id: string | null;
  reminded_at: number | null;
  s_status: string | null;
  s_tz: string | null;
  s_weekday: number | null;
  s_local_time: string | null;
  s_interval: number | null;
  s_until_at: number | null;
}

interface SeriesRow {
  id: string;
  host_pid: string;
  title: string;
  tz: string;
  weekday: number;
  local_time: string;
  interval: number;
  until_at: number | null;
  status: string;
  anchor_at: number;
}

interface GuestRow {
  pid: string;
  response: string;
  responded_at: number | null;
}

interface DueRow {
  id: string;
  title: string;
  starts_at: number;
  tz: string;
  host_pid: string;
}

export interface DetachedGuest {
  eveningId: string;
  hostPid: string;
  guestPid: string;
}

const EVENING_SELECT = `SELECT e.id, e.series_id, e.host_pid, e.title, e.tz, e.starts_at, e.status, e.overridden, e.party_id, e.reminded_at,
  s.status AS s_status, s.tz AS s_tz, s.weekday AS s_weekday, s.local_time AS s_local_time, s.interval AS s_interval, s.until_at AS s_until_at
  FROM evenings e LEFT JOIN evening_series s ON s.id = e.series_id`;

const SERIES_SELECT = 'SELECT id, host_pid, title, tz, weekday, local_time, interval, until_at, status, anchor_at FROM evening_series';

const INVALID = { result: 'invalid_body' } as const;

function normalizeTitle(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const title = raw.trim();
  const length = Array.from(title).length;
  return length >= 1 && length <= TITLE_MAX ? title : undefined;
}

function isValidStart(startsAt: number, now: number): boolean {
  return Number.isSafeInteger(startsAt) && startsAt >= now + MIN_LEAD_MS && startsAt <= now + MAX_AHEAD_MS;
}

function isValidTimezone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length === 0 || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function isValidRule(rule: SeriesRuleInput, now: number): boolean {
  if (!isValidTimezone(rule.tz)) return false;
  if (!Number.isInteger(rule.weekday) || rule.weekday < 0 || rule.weekday > 6) return false;
  if (typeof rule.localTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(rule.localTime)) return false;
  if (rule.interval !== 1 && rule.interval !== 2) return false;
  if (rule.untilAt !== null && !(Number.isSafeInteger(rule.untilAt) && rule.untilAt > now && rule.untilAt <= now + MAX_UNTIL_AHEAD_MS)) return false;
  return true;
}

function normalizeGuests(input: unknown, hostPid: string): string[] | undefined {
  if (!Array.isArray(input) || input.length > MAX_GUESTS) return undefined;
  const pids = [...new Set<unknown>(input)];
  if (!pids.every((pid): pid is string => typeof pid === 'string' && pid !== hostPid)) return undefined;
  return pids;
}

function isAnswer(value: unknown): value is Answer {
  return value === 'yes' || value === 'maybe' || value === 'no';
}

function parseCursor(raw: string): { startsAt: number; id: string } | undefined {
  const match = /^(\d{1,15}):([\w-]{1,64})$/.exec(raw);
  if (match === null) return undefined;
  return { startsAt: Number(match[1]), id: match[2] ?? '' };
}

function isOpen(row: EveningRow, now: number): boolean {
  return row.status === 'scheduled' && row.starts_at > now;
}

function ruleOf(series: SeriesRow): SeriesRule {
  return {
    tz: series.tz,
    weekday: series.weekday,
    localTime: series.local_time,
    interval: series.interval === 2 ? 2 : 1,
    untilAt: series.until_at,
    anchorStartsAt: series.anchor_at,
  };
}

function pairOf(a: string, b: string): { low: string; high: string } {
  return a < b ? { low: a, high: b } : { low: b, high: a };
}

export function purgeEveningRows(db: SqlDb, pid: string): void {
  db.prepare('DELETE FROM evening_series WHERE host_pid = ?').run(pid);
  db.prepare('DELETE FROM evenings WHERE host_pid = ?').run(pid);
  db.prepare('DELETE FROM evening_guests WHERE pid = ?').run(pid);
  db.prepare('DELETE FROM evening_series_guests WHERE pid = ?').run(pid);
}

export class EveningStore {
  constructor(private readonly db: SqlDb) {}

  create(hostPid: string, input: EveningCreateInput, now: number): EveningCreateOutcome {
    return this.db.transaction((): EveningCreateOutcome => {
      if (!this.isAdult(hostPid)) return { result: 'not_host' };
      const title = normalizeTitle(input.title);
      if (title === undefined || !isValidStart(input.startsAt, now) || !isValidTimezone(input.tz)) return INVALID;
      const guests = normalizeGuests(input.guests, hostPid);
      if (guests === undefined) return INVALID;
      const rule = input.series;
      if (rule !== undefined) {
        if (!isValidRule(rule, now) || rule.tz !== input.tz) return INVALID;
        const first = nextOccurrences({ ...rule, anchorStartsAt: input.startsAt }, input.startsAt - 1, 1)[0];
        if (first !== input.startsAt) return INVALID;
      }
      for (const pid of guests) {
        if (!this.canInvite(hostPid, pid)) return { result: 'not_friend' };
      }

      if (rule === undefined) {
        if (this.countOneOff(hostPid, now) >= MAX_ONE_OFF) return { result: 'too_many_evenings' };
        const id = randomUUID();
        this.db
          .prepare(
            "INSERT INTO evenings (id, series_id, host_pid, title, tz, starts_at, status, overridden, party_id, reminded_at, slot_at, created_at, updated_at) VALUES (?, NULL, ?, ?, ?, ?, 'scheduled', 0, NULL, NULL, NULL, ?, ?)",
          )
          .run(id, hostPid, title, input.tz, input.startsAt, now, now);
        this.insertGuests(id, hostPid, guests, now);
        return { result: 'ok', evening: this.mustView(id, hostPid) };
      }

      if (this.countActiveSeries(hostPid) >= MAX_SERIES) return { result: 'too_many_evenings' };
      const seriesId = randomUUID();
      this.db
        .prepare(
          "INSERT INTO evening_series (id, host_pid, title, tz, weekday, local_time, interval, until_at, status, anchor_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)",
        )
        .run(seriesId, hostPid, title, rule.tz, rule.weekday, rule.localTime, rule.interval, rule.untilAt, input.startsAt, now);
      for (const pid of guests) {
        this.db.prepare('INSERT INTO evening_series_guests (series_id, pid, left_at) VALUES (?, ?, NULL)').run(seriesId, pid);
      }
      const series = this.seriesOf(seriesId);
      if (series === undefined) throw new Error('série introuvable après écriture');
      this.materialize(series, now);
      const first = this.db.prepare('SELECT id FROM evenings WHERE series_id = ? AND starts_at = ?').get(seriesId, input.startsAt) as unknown as
        | { id: string }
        | undefined;
      if (first === undefined) throw new Error('première occurrence absente après écriture');
      return { result: 'ok', evening: this.mustView(first.id, hostPid) };
    });
  }

  get(viewer: string, id: string): EveningGetOutcome {
    const row = this.participantRow(id, viewer);
    if (row === undefined) return { result: 'evening_not_found' };
    return { result: 'ok', evening: this.viewOf(row, viewer) };
  }

  list(viewer: string, options: EveningListOptions, now: number): EveningListOutcome {
    const { scope, limit } = options;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_EVENING_PAGE) return INVALID;
    const cursor = options.cursor === undefined ? undefined : parseCursor(options.cursor);
    if (options.cursor !== undefined && cursor === undefined) return INVALID;

    const clauses = [
      '(e.host_pid = ? OR (EXISTS (SELECT 1 FROM evening_guests g WHERE g.evening_id = e.id AND g.pid = ?) AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_pid = ? AND b.blocked_pid = e.host_pid) OR (b.blocker_pid = e.host_pid AND b.blocked_pid = ?))))',
    ];
    const params: SqlParam[] = [viewer, viewer, viewer, viewer];
    if (scope === 'past') {
      clauses.push('e.starts_at < ?');
    } else {
      clauses.push('e.starts_at >= ?');
    }
    params.push(now);
    if (scope === 'invites') {
      clauses.push(
        "e.status = 'scheduled' AND e.host_pid <> ? AND EXISTS (SELECT 1 FROM evening_guests g WHERE g.evening_id = e.id AND g.pid = ? AND g.response = 'pending')",
      );
      params.push(viewer, viewer);
    }
    const dir = scope === 'past' ? 'DESC' : 'ASC';
    if (cursor !== undefined) {
      clauses.push(scope === 'past' ? '(e.starts_at, e.id) < (?, ?)' : '(e.starts_at, e.id) > (?, ?)');
      params.push(cursor.startsAt, cursor.id);
    }
    params.push(limit + 1);
    const rows = this.db
      .prepare(`${EVENING_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY e.starts_at ${dir}, e.id ${dir} LIMIT ?`)
      .all(...params) as unknown as EveningRow[];
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor = rows.length > limit && last !== undefined ? `${last.starts_at}:${last.id}` : null;
    return { result: 'ok', items: page.map((row) => this.viewOf(row, viewer)), nextCursor };
  }

  update(viewer: string, id: string, change: EveningChange, now: number): EveningUpdateOutcome {
    return this.db.transaction((): EveningUpdateOutcome => {
      const row = this.participantRow(id, viewer);
      if (row === undefined) return { result: 'evening_not_found' };
      if (row.host_pid !== viewer) return { result: 'not_host' };
      if (change.scope === 'occurrence') return this.updateOccurrence(row, viewer, change, now);
      return this.updateSeries(row, viewer, change, now);
    });
  }

  cancel(viewer: string, id: string, scope: EveningScope, now: number): EveningOutcome {
    if (scope === 'series') return this.stop(viewer, id, now);
    return this.db.transaction((): EveningOutcome => {
      const row = this.participantRow(id, viewer);
      if (row === undefined) return { result: 'evening_not_found' };
      if (row.host_pid !== viewer) return { result: 'not_host' };
      if (!isOpen(row, now)) return { result: 'evening_closed' };
      this.db.prepare("UPDATE evenings SET status = 'cancelled', updated_at = ? WHERE id = ?").run(now, id);
      return { result: 'ok' };
    });
  }

  stop(viewer: string, id: string, now: number): EveningOutcome {
    return this.db.transaction((): EveningOutcome => {
      const row = this.participantRow(id, viewer);
      if (row === undefined) return { result: 'evening_not_found' };
      if (row.host_pid !== viewer) return { result: 'not_host' };
      if (row.series_id === null) return INVALID;
      const series = this.seriesOf(row.series_id);
      if (series === undefined) return { result: 'evening_not_found' };
      if (series.status !== 'active') return { result: 'evening_closed' };
      this.db.prepare("UPDATE evening_series SET status = 'stopped', until_at = ? WHERE id = ?").run(now, series.id);
      this.db
        .prepare("UPDATE evenings SET status = 'cancelled', updated_at = ? WHERE series_id = ? AND status = 'scheduled' AND starts_at > ?")
        .run(now, series.id, now);
      return { result: 'ok' };
    });
  }

  addGuests(viewer: string, id: string, pids: readonly string[], now: number): EveningOutcome {
    return this.db.transaction((): EveningOutcome => {
      const row = this.participantRow(id, viewer);
      if (row === undefined) return { result: 'evening_not_found' };
      if (row.host_pid !== viewer) return { result: 'not_host' };
      if (!isOpen(row, now)) return { result: 'evening_closed' };
      const guests = normalizeGuests(pids, viewer);
      if (guests === undefined || guests.length === 0) return INVALID;
      for (const pid of guests) {
        if (!this.canInvite(viewer, pid)) return { result: 'not_friend' };
      }
      const present = (this.db.prepare('SELECT COUNT(*) AS n FROM evening_guests WHERE evening_id = ?').get(id) as unknown as { n: number }).n;
      const fresh = guests.filter((pid) => !this.isGuestRow(id, pid)).length;
      if (present + fresh > MAX_GUESTS + 1) return INVALID;
      for (const pid of guests) {
        this.db
          .prepare("INSERT OR IGNORE INTO evening_guests (evening_id, pid, response, responded_at) VALUES (?, ?, 'pending', NULL)")
          .run(id, pid);
      }
      return { result: 'ok' };
    });
  }

  removeGuest(viewer: string, id: string, pid: string, now: number): EveningOutcome {
    return this.db.transaction((): EveningOutcome => {
      const row = this.participantRow(id, viewer);
      if (row === undefined) return { result: 'evening_not_found' };
      if (row.host_pid !== viewer) return { result: 'not_host' };
      if (!isOpen(row, now)) return { result: 'evening_closed' };
      if (pid === viewer) return INVALID;
      this.db.prepare('DELETE FROM evening_guests WHERE evening_id = ? AND pid = ?').run(id, pid);
      return { result: 'ok' };
    });
  }

  respond(viewer: string, id: string, answer: Answer, now: number): EveningOutcome {
    if (!isAnswer(answer)) return INVALID;
    return this.db.transaction((): EveningOutcome => {
      const row = this.participantRow(id, viewer);
      if (row === undefined) return { result: 'evening_not_found' };
      if (row.host_pid === viewer) return { result: 'not_host' };
      if (!isOpen(row, now)) return { result: 'evening_closed' };
      this.db.prepare('UPDATE evening_guests SET response = ?, responded_at = ? WHERE evening_id = ? AND pid = ?').run(answer, now, id, viewer);
      return { result: 'ok' };
    });
  }

  leave(viewer: string, id: string, scope: EveningScope, now: number): EveningOutcome {
    return this.db.transaction((): EveningOutcome => {
      const row = this.participantRow(id, viewer);
      if (row === undefined) return { result: 'evening_not_found' };
      if (row.host_pid === viewer) return { result: 'not_host' };
      if (scope === 'occurrence') {
        if (!isOpen(row, now)) return { result: 'evening_closed' };
        this.db.prepare("UPDATE evening_guests SET response = 'no', responded_at = ? WHERE evening_id = ? AND pid = ?").run(now, id, viewer);
        return { result: 'ok' };
      }
      if (row.series_id === null) return INVALID;
      const series = this.seriesOf(row.series_id);
      if (series === undefined) return { result: 'evening_not_found' };
      if (series.status !== 'active') return { result: 'evening_closed' };
      this.db
        .prepare(
          'INSERT INTO evening_series_guests (series_id, pid, left_at) VALUES (?, ?, ?) ON CONFLICT (series_id, pid) DO UPDATE SET left_at = excluded.left_at',
        )
        .run(series.id, viewer, now);
      this.db
        .prepare('DELETE FROM evening_guests WHERE pid = ? AND evening_id IN (SELECT id FROM evenings WHERE series_id = ? AND starts_at > ?)')
        .run(viewer, series.id, now);
      return { result: 'ok' };
    });
  }

  attachParty(id: string, partyId: string): string | undefined {
    this.db.prepare('UPDATE evenings SET party_id = ? WHERE id = ? AND party_id IS NULL').run(partyId, id);
    const row = this.db.prepare('SELECT party_id FROM evenings WHERE id = ?').get(id) as unknown as { party_id: string | null } | undefined;
    return row?.party_id ?? undefined;
  }

  detach(a: string, b: string, now: number): DetachedGuest[] {
    return this.db.transaction((): DetachedGuest[] => {
      const removed: DetachedGuest[] = [];
      for (const [guest, host] of [
        [a, b],
        [b, a],
      ] as const) {
        const rows = this.db
          .prepare(
            'SELECT g.evening_id AS id, e.starts_at AS starts_at FROM evening_guests g JOIN evenings e ON e.id = g.evening_id WHERE g.pid = ? AND e.host_pid = ? ORDER BY e.starts_at, e.id',
          )
          .all(guest, host) as unknown as { id: string; starts_at: number }[];
        for (const row of rows) {
          this.db.prepare('DELETE FROM evening_guests WHERE evening_id = ? AND pid = ?').run(row.id, guest);
          if (row.starts_at > now - LIVE_GRACE_MS) removed.push({ eveningId: row.id, hostPid: host, guestPid: guest });
        }
        this.db.prepare('DELETE FROM evening_series_guests WHERE pid = ? AND series_id IN (SELECT id FROM evening_series WHERE host_pid = ?)').run(guest, host);
      }
      return removed;
    });
  }

  tick(now: number): TickOutcome {
    return this.db.transaction((): TickOutcome => {
      this.db.prepare("UPDATE evening_series SET status = 'stopped' WHERE status = 'active' AND until_at IS NOT NULL AND until_at <= ?").run(now);
      const active = this.db.prepare(`${SERIES_SELECT} WHERE status = 'active'`).all() as unknown as SeriesRow[];
      for (const series of active) this.materialize(series, now);

      this.db.prepare('DELETE FROM evenings WHERE starts_at < ?').run(now - PURGE_AFTER_MS);

      const due = this.db
        .prepare(
          "SELECT id, title, starts_at, tz, host_pid FROM evenings WHERE status = 'scheduled' AND reminded_at IS NULL AND starts_at > ? AND starts_at <= ? ORDER BY starts_at, id LIMIT ?",
        )
        .all(now, now + REMINDER_LEAD_MS, TICK_BATCH) as unknown as DueRow[];
      const effects: EveningEffect[] = [];
      for (const row of due) {
        const claimed = Number(this.db.prepare('UPDATE evenings SET reminded_at = ? WHERE id = ? AND reminded_at IS NULL').run(now, row.id).changes);
        if (claimed !== 1) continue;
        const guests = this.db
          .prepare("SELECT pid FROM evening_guests WHERE evening_id = ? AND response <> 'no' ORDER BY pid")
          .all(row.id) as unknown as { pid: string }[];
        effects.push({
          pids: guests.map((guest) => guest.pid),
          event: { type: 'reminder', eveningId: row.id, title: row.title, startsAt: row.starts_at, tz: row.tz, hostPid: row.host_pid },
        });
      }

      return { effects, nextWake: this.nextWake(now, due.length === TICK_BATCH) };
    });
  }

  purgeProfile(pid: string): void {
    this.db.transaction((): void => {
      purgeEveningRows(this.db, pid);
    });
  }

  wakeAt(now: number): number | null {
    return this.nextWake(now, false);
  }

  private updateOccurrence(
    row: EveningRow,
    viewer: string,
    change: { title?: string; startsAt?: number },
    now: number,
  ): EveningUpdateOutcome {
    if (!isOpen(row, now)) return { result: 'evening_closed' };
    const title = change.title === undefined ? row.title : normalizeTitle(change.title);
    if (title === undefined) return INVALID;
    const startsAt = change.startsAt ?? row.starts_at;
    if (change.startsAt !== undefined && !isValidStart(startsAt, now)) return INVALID;
    const moved = startsAt !== row.starts_at;
    if (moved && row.series_id !== null && this.occupied(row.series_id, startsAt, row.id)) return INVALID;
    const overridden = row.series_id === null ? row.overridden : 1;
    this.db
      .prepare('UPDATE evenings SET title = ?, starts_at = ?, overridden = ?, reminded_at = ?, updated_at = ? WHERE id = ?')
      .run(title, startsAt, overridden, moved ? null : row.reminded_at, now, row.id);
    if (moved) {
      this.db.prepare("UPDATE evening_guests SET response = 'pending', responded_at = NULL WHERE evening_id = ? AND pid <> ?").run(row.id, viewer);
    }
    return { result: 'ok', evening: this.mustView(row.id, viewer) };
  }

  private updateSeries(
    row: EveningRow,
    viewer: string,
    change: { title?: string } & Partial<SeriesRuleInput>,
    now: number,
  ): EveningUpdateOutcome {
    if (row.series_id === null) return INVALID;
    const series = this.seriesOf(row.series_id);
    if (series === undefined) return { result: 'evening_not_found' };
    if (series.status !== 'active') return { result: 'evening_closed' };
    const title = change.title === undefined ? series.title : normalizeTitle(change.title);
    if (title === undefined) return INVALID;
    const rule: SeriesRuleInput = {
      tz: change.tz ?? series.tz,
      weekday: change.weekday ?? series.weekday,
      localTime: change.localTime ?? series.local_time,
      interval: change.interval ?? (series.interval === 2 ? 2 : 1),
      untilAt: change.untilAt !== undefined ? change.untilAt : series.until_at,
    };
    if (!isValidRule(rule, now)) return INVALID;

    const updated: SeriesRow = {
      ...series,
      title,
      tz: rule.tz,
      weekday: rule.weekday,
      local_time: rule.localTime,
      interval: rule.interval,
      until_at: rule.untilAt,
    };
    this.db
      .prepare('UPDATE evening_series SET title = ?, tz = ?, weekday = ?, local_time = ?, interval = ?, until_at = ? WHERE id = ?')
      .run(title, rule.tz, rule.weekday, rule.localTime, rule.interval, rule.untilAt, series.id);
    const keep = nextOccurrences(ruleOf(updated), now, WINDOW_SIZE);
    const futureUnlocked = "series_id = ? AND overridden = 0 AND status = 'scheduled' AND starts_at > ?";
    const droppable = `${futureUnlocked} AND party_id IS NULL${keep.length === 0 ? '' : ` AND slot_at NOT IN (${keep.map(() => '?').join(', ')})`}`;
    const dropped = this.db.prepare(`SELECT id, host_pid FROM evenings WHERE ${droppable}`).all(series.id, now, ...keep) as unknown as {
      id: string;
      host_pid: string;
    }[];
    const removed: RemovedEvening[] = dropped.map((gone) => ({
      eveningId: gone.id,
      hostPid: gone.host_pid,
      pids: (
        this.db.prepare("SELECT pid FROM evening_guests WHERE evening_id = ? AND response <> 'no' ORDER BY pid").all(gone.id) as unknown as { pid: string }[]
      ).map((guest) => guest.pid),
    }));
    this.db.prepare(`DELETE FROM evenings WHERE ${droppable}`).run(series.id, now, ...keep);
    this.db.prepare(`UPDATE evenings SET title = ?, tz = ?, updated_at = ? WHERE ${futureUnlocked}`).run(title, rule.tz, now, series.id, now);
    this.materialize(updated, now);

    const kept = this.participantRow(row.id, viewer);
    return { result: 'ok', evening: kept === undefined ? null : this.viewOf(kept, viewer), removed };
  }

  private materialize(series: SeriesRow, now: number): void {
    const starts = nextOccurrences(ruleOf(series), now, WINDOW_SIZE);
    const guests = (
      this.db.prepare('SELECT pid FROM evening_series_guests WHERE series_id = ? AND left_at IS NULL ORDER BY pid').all(series.id) as unknown as {
        pid: string;
      }[]
    ).map((guest) => guest.pid);
    for (const startsAt of starts) {
      if (this.startTaken(series.id, startsAt)) continue;
      const id = randomUUID();
      const inserted = Number(
        this.db
          .prepare(
            "INSERT OR IGNORE INTO evenings (id, series_id, host_pid, title, tz, starts_at, status, overridden, party_id, reminded_at, slot_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'scheduled', 0, NULL, NULL, ?, ?, ?)",
          )
          .run(id, series.id, series.host_pid, series.title, series.tz, startsAt, startsAt, now, now).changes,
      );
      if (inserted === 1) this.insertGuests(id, series.host_pid, guests, now);
    }
  }

  private nextWake(now: number, batchFull: boolean): number | null {
    if (batchFull) return now;
    const wakes: number[] = [];
    const reminder = this.db
      .prepare("SELECT MIN(starts_at) AS t FROM evenings WHERE status = 'scheduled' AND reminded_at IS NULL AND starts_at > ?")
      .get(now) as unknown as { t: number | null };
    if (reminder.t !== null) wakes.push(Math.max(now, reminder.t - REMINDER_LEAD_MS));
    const start = this.db
      .prepare(
        "SELECT MIN(starts_at) AS t FROM evenings WHERE starts_at > ? AND (status = 'scheduled' OR series_id IN (SELECT id FROM evening_series WHERE status = 'active'))",
      )
      .get(now) as unknown as {
      t: number | null;
    };
    if (start.t !== null) wakes.push(start.t);
    return wakes.length === 0 ? null : Math.min(...wakes);
  }

  private participantRow(id: string, viewer: string): EveningRow | undefined {
    const row = this.rowOf(id);
    if (row === undefined) return undefined;
    if (row.host_pid === viewer) return row;
    return this.isGuestRow(id, viewer) && !this.isBlockedEither(viewer, row.host_pid) ? row : undefined;
  }

  private isBlockedEither(a: string, b: string): boolean {
    return (
      this.db
        .prepare('SELECT 1 AS x FROM blocks WHERE (blocker_pid = ? AND blocked_pid = ?) OR (blocker_pid = ? AND blocked_pid = ?) LIMIT 1')
        .get(a, b, b, a) !== undefined
    );
  }

  private rowOf(id: string): EveningRow | undefined {
    return this.db.prepare(`${EVENING_SELECT} WHERE e.id = ?`).get(id) as unknown as EveningRow | undefined;
  }

  private seriesOf(id: string): SeriesRow | undefined {
    return this.db.prepare(`${SERIES_SELECT} WHERE id = ?`).get(id) as unknown as SeriesRow | undefined;
  }

  private mustView(id: string, viewer: string): EveningView {
    const row = this.rowOf(id);
    if (row === undefined) throw new Error('soirée introuvable après écriture');
    return this.viewOf(row, viewer);
  }

  private viewOf(row: EveningRow, viewer: string): EveningView {
    const guests = (
      this.db
        .prepare(
          `SELECT g.pid, g.response, g.responded_at FROM evening_guests g
           WHERE g.evening_id = ? AND (g.pid = ? OR NOT EXISTS (
             SELECT 1 FROM blocks b WHERE (b.blocker_pid = ? AND b.blocked_pid = g.pid) OR (b.blocker_pid = g.pid AND b.blocked_pid = ?)))
           ORDER BY g.pid`,
        )
        .all(row.id, viewer, viewer, viewer) as unknown as GuestRow[]
    ).map((guest) => ({ pid: guest.pid, response: guest.response as EveningResponse, respondedAt: guest.responded_at }));
    const mine = guests.find((guest) => guest.pid === viewer);
    const series: EveningSeriesView | null =
      row.series_id === null || row.s_status === null
        ? null
        : {
            id: row.series_id,
            status: row.s_status === 'active' ? 'active' : 'stopped',
            tz: row.s_tz ?? '',
            weekday: row.s_weekday ?? 0,
            localTime: row.s_local_time ?? '00:00',
            interval: row.s_interval === 2 ? 2 : 1,
            untilAt: row.s_until_at,
          };
    return {
      id: row.id,
      title: row.title,
      startsAt: row.starts_at,
      tz: row.tz,
      status: row.status === 'cancelled' ? 'cancelled' : 'scheduled',
      overridden: row.overridden === 1,
      hostPid: row.host_pid,
      role: row.host_pid === viewer ? 'host' : 'guest',
      myResponse: mine?.response ?? 'pending',
      partyId: row.party_id,
      series,
      guests,
    };
  }

  private insertGuests(eveningId: string, hostPid: string, guests: readonly string[], now: number): void {
    this.db.prepare("INSERT INTO evening_guests (evening_id, pid, response, responded_at) VALUES (?, ?, 'yes', ?)").run(eveningId, hostPid, now);
    for (const pid of guests) {
      if (pid === hostPid) continue;
      this.db.prepare("INSERT INTO evening_guests (evening_id, pid, response, responded_at) VALUES (?, ?, 'pending', NULL)").run(eveningId, pid);
    }
  }

  private isGuestRow(eveningId: string, pid: string): boolean {
    return this.db.prepare('SELECT 1 AS x FROM evening_guests WHERE evening_id = ? AND pid = ?').get(eveningId, pid) !== undefined;
  }

  private startTaken(seriesId: string, startsAt: number): boolean {
    return this.db.prepare('SELECT 1 AS x FROM evenings WHERE series_id = ? AND starts_at = ?').get(seriesId, startsAt) !== undefined;
  }

  private occupied(seriesId: string, startsAt: number, exceptId: string): boolean {
    return this.db.prepare('SELECT 1 AS x FROM evenings WHERE series_id = ? AND starts_at = ? AND id <> ?').get(seriesId, startsAt, exceptId) !== undefined;
  }

  private countOneOff(hostPid: string, now: number): number {
    return (
      this.db
        .prepare("SELECT COUNT(*) AS n FROM evenings WHERE host_pid = ? AND series_id IS NULL AND status = 'scheduled' AND starts_at > ?")
        .get(hostPid, now) as unknown as { n: number }
    ).n;
  }

  private countActiveSeries(hostPid: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM evening_series WHERE host_pid = ? AND status = 'active'").get(hostPid) as unknown as { n: number }).n;
  }

  private isAdult(pid: string): boolean {
    return this.db.prepare('SELECT 1 AS x FROM profiles WHERE pid = ? AND is_kid = 0').get(pid) !== undefined;
  }

  private canInvite(viewer: string, target: string): boolean {
    if (viewer === target) return false;
    const targetRow = this.db.prepare('SELECT account_id FROM profiles WHERE pid = ? AND is_kid = 0').get(target) as unknown as
      | { account_id: string }
      | undefined;
    if (targetRow === undefined) return false;
    const viewerRow = this.db.prepare('SELECT account_id FROM profiles WHERE pid = ?').get(viewer) as unknown as { account_id: string } | undefined;
    if (viewerRow === undefined) return false;
    if (viewerRow.account_id === targetRow.account_id) return true;
    const blocked = this.db
      .prepare('SELECT 1 AS x FROM blocks WHERE (blocker_pid = ? AND blocked_pid = ?) OR (blocker_pid = ? AND blocked_pid = ?) LIMIT 1')
      .get(viewer, target, target, viewer);
    if (blocked !== undefined) return false;
    const { low, high } = pairOf(viewer, target);
    return (
      this.db.prepare("SELECT 1 AS x FROM profile_friendships WHERE low_pid = ? AND high_pid = ? AND status = 'accepted'").get(low, high) !== undefined
    );
  }

}
