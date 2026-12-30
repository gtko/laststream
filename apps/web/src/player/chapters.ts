import { classifyChapterTitle, type NamedChapter } from './fileMarkers';
import { coveredIn, type Cut } from './sceneCuts';
import type { SkipKind, SkipSegment } from './skip';
import type { Cue } from './subs';

type ChapterKind = 'scene' | SkipKind;

export interface Chapter {
  start: number;
  end: number;
  kind: ChapterKind;
  n?: number;
  title?: string;
  quote?: string;
}

export interface ChapterInput {
  duration: number;
  cues: readonly Cue[];
  cuts: readonly Cut[];
  covered: ReadonlyArray<readonly [number, number]>;
  segments: readonly SkipSegment[];
  named?: readonly NamedChapter[];
}

const GAP_MIN = 6;
const GAP_SURE = 30;
const STRONG_CUT = 0.45;
const MIN_SCORE = 0.25;
const MIN_PIECE = 5;
const QUOTE_MAX = 70;

export function isSoundOnly(text: string): boolean {
  const t = cleanText(text).replace(/[♪♫#*]/g, '').replace(/\[[^\]]*\]|\([^)]*\)/g, '').trim();
  return t.length < 2;
}

export function cleanText(text: string): string {
  return text.replace(/<[^>]*>|\{[^}]*\}/g, '').replace(/\n+/g, ' ').replace(/(^|\s)-\s*/g, '$1').replace(/^[A-ZÀ-Ý][A-ZÀ-Ý .'-]{1,20}:\s*/, '').replace(/\s+/g, ' ').trim();
}

export function shortQuote(text: string): string {
  const t = cleanText(text).replace(/\[[^\]]*\]|\([^)]*\)/g, '').replace(/[♪♫]/g, '').replace(/\s+/g, ' ').trim();
  if (t.length <= QUOTE_MAX) return t;
  const cut = t.slice(0, QUOTE_MAX);
  const sp = cut.lastIndexOf(' ');
  return (sp > 30 ? cut.slice(0, sp) : cut).replace(/[\s,;:.!?-]+$/, '') + '…';
}

export function isGenericTitle(title: string): boolean {
  const t = title.trim().toLowerCase();
  return t === '' || /^(chap(ter|itre)?|kapitel|cap[ií]tulo|capitolo|scene|scène|part|partie)?\s*[#.]?\s*\d+$/.test(t) || /^\d{1,2}(:\d{2}){1,2}([.,]\d+)?$/.test(t);
}

export function targetCount(duration: number): number {
  return Math.max(3, Math.min(24, Math.round(duration / 360)));
}

function minSpacing(duration: number): number {
  return Math.max(75, Math.min(240, duration / 40));
}

interface Candidate { t: number; score: number }

export function candidates(input: ChapterInput): Candidate[] {
  const dialog = input.cues.filter((c) => !isSoundOnly(c.text)).sort((a, b) => a.start - b.start);
  const out: Candidate[] = [];
  const cutsIn = (a: number, b: number): Cut[] => input.cuts.filter((c) => c.t > a && c.t < b);
  for (const [i, cur] of dialog.entries()) {
    const nxt = dialog[i + 1];
    if (!nxt) break;
    const a = cur.end;
    const b = nxt.start;
    const gap = b - a;
    if (gap < GAP_MIN) continue;
    const inGap = cutsIn(a, b);
    const best = inGap.reduce<Cut | null>((m, c) => (!m || c.s > m.s ? c : m), null);
    const seen = coveredIn(input.covered, a, b) >= gap * 0.6;
    if (seen && !best && gap < GAP_SURE) continue;
    const silence = Math.min(1, (gap - GAP_MIN) / (GAP_SURE - GAP_MIN));
    const score = 0.2 + silence * 0.5 + (best ? best.s * 0.4 : 0);
    out.push({ t: best ? best.t : Math.max(a, b - Math.min(3, gap / 2)), score });
  }
  if (!dialog.length) for (const c of input.cuts) if (c.s >= STRONG_CUT) out.push({ t: c.t, score: c.s * 0.7 });
  return out;
}

function fixedSegments(segments: readonly SkipSegment[], duration: number): SkipSegment[] {
  const out: SkipSegment[] = [];
  for (const s of [...segments].sort((a, b) => a.start - b.start)) {
    const start = Math.max(0, s.start);
    const end = Math.min(duration, s.end);
    if (end - start < MIN_PIECE) continue;
    const last = out[out.length - 1];
    if (last && start < last.end) continue;
    out.push({ ...s, start, end });
  }
  return out;
}

function boundaries(input: ChapterInput, fixed: readonly SkipSegment[]): { at: number[]; titles: Map<number, string> } {
  const d = input.duration;
  const titles = new Map<number, string>();
  const named = (input.named ?? []).filter((c) => c.start >= 0 && c.start < d && classifyChapterTitle(c.title) === undefined);
  if (named.length >= 3) {
    for (const c of named) if (!isGenericTitle(c.title)) titles.set(c.start, c.title.trim());
    return { at: named.map((c) => c.start).filter((t) => t > 0), titles };
  }
  const spacing = minSpacing(d);
  const edges = fixed.flatMap((s) => [s.start, s.end]);
  const blocked = (t: number): boolean => t < spacing * 0.5 || d - t < spacing * 0.5 || fixed.some((s) => t > s.start - 30 && t < s.end + 30) || edges.some((e) => Math.abs(e - t) < spacing * 0.5);
  const picked: number[] = [];
  const target = targetCount(d);
  for (const c of candidates(input).sort((a, b) => b.score - a.score)) {
    if (picked.length >= target || c.score < MIN_SCORE) break;
    if (blocked(c.t) || picked.some((p) => Math.abs(p - c.t) < spacing)) continue;
    picked.push(c.t);
  }
  return { at: picked, titles };
}

export function buildChapters(input: ChapterInput): Chapter[] {
  const d = input.duration;
  if (!(d > 0)) return [];
  const fixed = fixedSegments(input.segments, d);
  const { at, titles } = boundaries(input, fixed);
  if (!at.length) return [];
  const cuts = [...new Set([0, d, ...at, ...fixed.flatMap((s) => [s.start, s.end])])].sort((a, b) => a - b);
  const pieces: Chapter[] = [];
  for (const [i, start] of cuts.entries()) {
    const end = cuts[i + 1];
    if (end === undefined) break;
    const seg = fixed.find((s) => start >= s.start - 0.01 && end <= s.end + 0.01);
    const last = pieces[pieces.length - 1];
    if (end - start < MIN_PIECE && last) { last.end = end; continue; }
    pieces.push({ start, end, kind: seg ? seg.kind : 'scene', ...(titles.has(start) ? { title: titles.get(start) } : {}) });
  }
  const dialog = input.cues.filter((c) => !isSoundOnly(c.text));
  let n = 0;
  for (const p of pieces) {
    if (p.kind !== 'scene') continue;
    p.n = ++n;
    const first = dialog.find((c) => c.start >= p.start && c.start < p.end && cleanText(c.text).split(' ').length >= 2);
    if (first) p.quote = shortQuote(first.text);
  }
  return n >= 2 ? pieces : [];
}

export function chapterAt(chapters: readonly Chapter[], t: number): number {
  return chapters.findIndex((c, i) => t >= c.start && (t < c.end || i === chapters.length - 1));
}

export function chapterJump(chapters: readonly Chapter[], t: number, dir: 1 | -1): Chapter | null {
  const i = chapterAt(chapters, t);
  if (i < 0) return null;
  if (dir > 0) return chapters[i + 1] ?? null;
  const here = chapters[i] ?? null;
  if (here && t - here.start > 5) return here;
  return chapters[i - 1] ?? here;
}

export function cuesOnVideo(cues: readonly Cue[], offset: number, rate: number): Cue[] {
  const r = rate > 0 ? rate : 1;
  if (offset === 0 && r === 1) return [...cues];
  return cues.map((c) => ({ start: c.start * r + offset, end: c.end * r + offset, text: c.text }));
}
