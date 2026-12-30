import type { Note } from '../data/socialV2Api';

export const MAX_JUMP = 3;
export const LIVE_WINDOW_SEC = 30;
const LIVE_MAX_AGE_MS = 30_000;
const REWIND_MIN = 0.5;
const CLUSTER_GAP_PCT = 1;
export const NOTE_MAX = 140;
export const QUICK_EMOJIS: readonly string[] = ['😂', '🔥', '😱', '❤️', '🤯', '😭', '👏'];
export const FALLBACK_COLOR = '#94a3b8';

export type NoteKind = Note['kind'];

export interface CrossingOptions {
  maxJump?: number;
  fired?: ReadonlySet<string>;
}

export interface NoteCluster {
  pct: number;
  notes: Note[];
}

export function mediaKey(m: { type: string; tmdbId: number | string; season?: number | null; episode?: number | null }): string {
  if (m.type === 'series') return `${m.type}:${Number(m.tmdbId)}:${Number(m.season ?? 0)}:${Number(m.episode ?? 0)}`;
  return `${m.type}:${Number(m.tmdbId)}::`;
}

export function uniqueNotes(notes: readonly Note[]): Note[] {
  const seen = new Map<string, Note>();
  for (const n of notes) if (!seen.has(n.id)) seen.set(n.id, n);
  return [...seen.values()].sort((a, b) => a.pos - b.pos);
}

export function upsertNotes(list: readonly Note[], incoming: readonly Note[]): Note[] {
  const byId = new Map<string, Note>();
  for (const n of list) byId.set(n.id, n);
  for (const n of incoming) byId.set(n.id, n);
  return [...byId.values()].sort((a, b) => a.pos - b.pos);
}

export function crossing(prevPos: number, curPos: number, notes: readonly Note[], opts: CrossingOptions = {}): Note[] {
  if (!Number.isFinite(prevPos) || !Number.isFinite(curPos)) return [];
  const step = curPos - prevPos;
  if (step <= 0 || step > (opts.maxJump ?? MAX_JUMP)) return [];
  const fired = opts.fired;
  return uniqueNotes(notes).filter((n) => n.pos > prevPos && n.pos <= curPos && !(fired && fired.has(n.id)));
}

export function liveFlashDue(note: Pick<Note, 'id' | 'pos' | 'createdAt' | 'author'>, time: number, ctx: { now: number; mePid?: string | null; known: readonly Pick<Note, 'id'>[] }): boolean {
  if (!Number.isFinite(time) || !Number.isFinite(note.pos)) return false;
  if (ctx.mePid && note.author.pid === ctx.mePid) return false;
  if (ctx.known.some((n) => n.id === note.id)) return false;
  if (Math.abs(ctx.now - note.createdAt) > LIVE_MAX_AGE_MS) return false;
  return Math.abs(note.pos - time) <= LIVE_WINDOW_SEC;
}

export function rearmed(prevPos: number, curPos: number, notes: readonly Note[]): string[] {
  if (!Number.isFinite(prevPos) || !Number.isFinite(curPos)) return [];
  if (prevPos - curPos < REWIND_MIN) return [];
  return uniqueNotes(notes).filter((n) => n.pos > curPos && n.pos <= prevPos).map((n) => n.id);
}

export function markerPct(pos: number, duration: number): number | null {
  if (!Number.isFinite(pos) || !Number.isFinite(duration) || duration <= 0) return null;
  if (pos < 0 || pos > duration + 1) return null;
  return Math.min(100, Math.max(0, (pos / duration) * 100));
}

export function clusterNotes(notes: readonly Note[], duration: number, gapPct: number = CLUSTER_GAP_PCT): NoteCluster[] {
  const placed: Array<{ pct: number; note: Note }> = [];
  for (const note of uniqueNotes(notes)) {
    const pct = markerPct(note.pos, duration);
    if (pct !== null) placed.push({ pct, note });
  }
  const groups: Array<{ sum: number; last: number; notes: Note[] }> = [];
  for (const { pct, note } of placed) {
    const cur = groups[groups.length - 1];
    if (cur && pct - cur.last <= gapPct) {
      cur.notes.push(note);
      cur.sum += pct;
      cur.last = pct;
    } else {
      groups.push({ sum: pct, last: pct, notes: [note] });
    }
  }
  return groups.map((g) => ({ pct: g.sum / g.notes.length, notes: g.notes }));
}

const COLOR_RE = /^(#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})|hsl\(\s*\d{1,3}(?:\.\d+)?\s*,\s*\d{1,3}(?:\.\d+)?%\s*,\s*\d{1,3}(?:\.\d+)?%\s*\))$/i;

export function safeColor(c: unknown): string {
  return typeof c === 'string' && COLOR_RE.test(c.trim()) ? c.trim() : FALLBACK_COLOR;
}

const EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})(?:️|\p{Emoji_Modifier}|‍\p{Extended_Pictographic})*$/u;

export function isEmoji(s: string): boolean {
  return EMOJI_RE.test(s);
}

export function noteLength(s: string): number {
  return Array.from(s).length;
}

export function noteBody(kind: NoteKind, raw: string): string | null {
  const body = raw.trim();
  if (kind === 'emoji') return isEmoji(body) ? body : null;
  if (body === '' || noteLength(body) > NOTE_MAX) return null;
  return body;
}
