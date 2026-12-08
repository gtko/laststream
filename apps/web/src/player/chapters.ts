import { classifyChapterTitle, type NamedChapter } from './fileMarkers';
import { coveredIn, type Cut } from './sceneCuts';
import type { SkipKind, SkipSegment } from './skip';
import type { Cue } from './subs';

/* Chapitres automatiques (LAST-1737) : découpage d'un film ou d'un épisode en scènes sur la
 * barre. Sans IA ni service payant : chapitres nommés du fichier quand il en a, sinon silences des sous-titres (une scène
 * change rarement au milieu d'une conversation) confirmés par les coupures d'image vues sur l'appareil, et repères
 * d'intro / de générique déjà connus. Logique pure, testée. */

type ChapterKind = 'scene' | SkipKind;

export interface Chapter {
  start: number;
  end: number;
  kind: ChapterKind;
  /** Numéro de la scène (1, 2…), pour les chapitres 'scene'. */
  n?: number;
  /** Titre donné par le fichier (chapitre nommé du MKV, du serveur de médias). */
  title?: string;
  /** Première réplique entendue dans la scène, courte. */
  quote?: string;
}

export interface ChapterInput {
  duration: number;
  /** Répliques, minutées sur la vidéo (décalage des sous-titres déjà appliqué). */
  cues: readonly Cue[];
  /** Coupures d'image vues sur l'appareil. */
  cuts: readonly Cut[];
  /** Plages où les coupures ont été cherchées (s). */
  covered: ReadonlyArray<readonly [number, number]>;
  /** Repères d'intro, de récap, de générique… */
  segments: readonly SkipSegment[];
  /** Chapitres nommés du fichier. */
  named?: readonly NamedChapter[];
}

/** Silence minimal entre deux répliques pour envisager un changement de scène (s). */
const GAP_MIN = 6;
/** Silence à partir duquel le changement est quasi certain (s). */
const GAP_SURE = 30;
/** Coupure franche, seule (sans sous-titres pour la situer). */
const STRONG_CUT = 0.45;
const MIN_SCORE = 0.25;
/** Plus court chapitre gardé : en dessous, il rejoint son voisin (s). */
const MIN_PIECE = 5;
const QUOTE_MAX = 70;

/** Une réplique qui n'en est pas une : description sonore ([Musique], (rires)), notes de musique, vide. */
export function isSoundOnly(text: string): boolean {
  const t = cleanText(text).replace(/[♪♫#*]/g, '').replace(/\[[^\]]*\]|\([^)]*\)/g, '').trim();
  return t.length < 2;
}

/** Texte d'une réplique sans balises, tirets de dialogue ni nom de personnage en majuscules (« JOHN: »), sur une ligne. */
export function cleanText(text: string): string {
  return text.replace(/<[^>]*>|\{[^}]*\}/g, '').replace(/\n+/g, ' ').replace(/(^|\s)-\s*/g, '$1').replace(/^[A-ZÀ-Ý][A-ZÀ-Ý .'-]{1,20}:\s*/, '').replace(/\s+/g, ' ').trim();
}

/** Citation courte : coupée au dernier mot avant QUOTE_MAX caractères. */
export function shortQuote(text: string): string {
  const t = cleanText(text).replace(/\[[^\]]*\]|\([^)]*\)/g, '').replace(/[♪♫]/g, '').replace(/\s+/g, ' ').trim();
  if (t.length <= QUOTE_MAX) return t;
  const cut = t.slice(0, QUOTE_MAX);
  const sp = cut.lastIndexOf(' ');
  return (sp > 30 ? cut.slice(0, sp) : cut).replace(/[\s,;:.!?-]+$/, '') + '…';
}

/** « Chapter 3 », « Chapitre 03 », « 00:12:00 », « 3 » : titre sans contenu, on ne l'affiche pas. */
export function isGenericTitle(title: string): boolean {
  const t = title.trim().toLowerCase();
  return t === '' || /^(chap(ter|itre)?|kapitel|cap[ií]tulo|capitolo|scene|scène|part|partie)?\s*[#.]?\s*\d+$/.test(t) || /^\d{1,2}(:\d{2}){1,2}([.,]\d+)?$/.test(t);
}

/** Nombre de scènes visé selon la durée : 4 pour un épisode de 22 min, 20 pour un film de 2 h. */
export function targetCount(duration: number): number {
  return Math.max(3, Math.min(24, Math.round(duration / 360)));
}

/** Écart minimal entre deux changements de scène (s). */
function minSpacing(duration: number): number {
  return Math.max(75, Math.min(240, duration / 40));
}

interface Candidate { t: number; score: number }

/** Changements de scène possibles : silences des sous-titres (calés sur la coupure la plus franche du silence), sinon coupures seules. */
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
    // Silence vu sans aucune coupure : un long plan fixe, sans doute la même scène.
    if (seen && !best && gap < GAP_SURE) continue;
    const silence = Math.min(1, (gap - GAP_MIN) / (GAP_SURE - GAP_MIN));
    const score = 0.2 + silence * 0.5 + (best ? best.s * 0.4 : 0);
    // Sans coupure connue, on place le changement juste avant la réplique suivante (la scène commence un peu avant qu'on parle).
    out.push({ t: best ? best.t : Math.max(a, b - Math.min(3, gap / 2)), score });
  }
  // Sans sous-titres : seules les coupures franches comptent, là où on a regardé.
  if (!dialog.length) for (const c of input.cuts) if (c.s >= STRONG_CUT) out.push({ t: c.t, score: c.s * 0.7 });
  return out;
}

/** Repères d'intro, de générique… gardés comme chapitres : dans la durée, sans chevauchement. */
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

/** Bornes retenues (hors 0 et fin) : chapitres nommés du fichier, sinon meilleurs candidats assez espacés. */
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

/** Chapitres du média : intro / générique en premier et dernier, scènes numérotées entre les deux. [] s'il n'y a pas de quoi découper. */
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

/** Chapitre qui contient l'instant `t` (indice), -1 sinon. */
export function chapterAt(chapters: readonly Chapter[], t: number): number {
  return chapters.findIndex((c, i) => t >= c.start && (t < c.end || i === chapters.length - 1));
}

/**
 * Début du chapitre où aller avec « scène suivante » (dir 1) ou « précédente » (dir -1). En arrière, comme un lecteur de
 * musique : plus de 5 s dans la scène ramène à son début, sinon à la précédente. null s'il n'y a nulle part où aller.
 */
export function chapterJump(chapters: readonly Chapter[], t: number, dir: 1 | -1): Chapter | null {
  const i = chapterAt(chapters, t);
  if (i < 0) return null;
  if (dir > 0) return chapters[i + 1] ?? null;
  const here = chapters[i] ?? null;
  if (here && t - here.start > 5) return here;
  return chapters[i - 1] ?? here;
}

/** Cues ramenées à l'heure de la vidéo : affichée à `t` → cue à `(t - offset) / rate`, donc vidéo = cue × rate + offset. */
export function cuesOnVideo(cues: readonly Cue[], offset: number, rate: number): Cue[] {
  const r = rate > 0 ? rate : 1;
  if (offset === 0 && r === 1) return [...cues];
  return cues.map((c) => ({ start: c.start * r + offset, end: c.end * r + offset, text: c.text }));
}
