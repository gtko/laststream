import type { SkipKind, SkipSegment } from './skip';

/* Repères propres au fichier lu : chapitres nommés du conteneur (MKV) et repères de l'intro / du générique donnés par le
 * serveur de médias (Plex, Jellyfin, Emby). Ils décrivent exactement ce fichier : ils passent devant les bases communautaires. */

/** Confiance d'un repère du fichier : chapitre nommé, ou repère posé par le serveur de médias. */
export const FILE_CONFIDENCE = 0.95;
const MIN_SEGMENT = 5;

export interface NamedChapter { start: number; end: number | null; title: string }

/** Minuscules, sans accents ni ponctuation (les caractères CJK sont conservés). */
function normalize(title: string): string {
  return title.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const INTRO_PHRASES = /(^| )(opening credits|title sequence|generique d ouverture|generique de debut|generique debut|ouverture|opening|introduction|intro|theme song)( |$)|^op( ?\d+)?$|オープニング|イントロ/;
const CREDITS_PHRASES = /(^| )(end credits|ending credits|closing credits|generique de fin|generique fin|ending|outro|credits|end titles)( |$)|^ed( ?\d+)?$|エンディング/;
const PREVIEW_PHRASES = /(^| )(preview|previews|next episode|next time|coming up|avant premiere|prochain episode|episode suivant|a suivre|prochainement|teaser)( |$)|次回|予告/;
const RECAP_PHRASES = /(^| )(recap|resume|previously|precedemment|precedemment dans|dans les episodes precedents|last time|summary)( |$)|前回|あらすじ/;

type ChapterKind = 'intro' | 'recap' | 'credits' | 'preview';

/**
 * Type d'un titre de chapitre (FR, EN, JA), 'bare' pour un « Générique » sans précision (intro en début d'épisode, fin sinon),
 * undefined pour tout le reste (« Chapitre 3 », prologue, cold open) : on ne saute que ce qui est nommé sans ambiguïté.
 */
export function classifyChapterTitle(title: string): ChapterKind | 'bare' | undefined {
  const text = normalize(title);
  if (text === '') return undefined;
  if (PREVIEW_PHRASES.test(text)) return 'preview';
  if (RECAP_PHRASES.test(text)) return 'recap';
  if (INTRO_PHRASES.test(text)) return 'intro';
  if (CREDITS_PHRASES.test(text)) return 'credits';
  if (/^generique$/.test(text)) return 'bare';
  return undefined;
}

/** Segments à sauter tirés des chapitres nommés : le premier de chaque type, 5 s au moins, bornés à la durée. */
export function segmentsFromChapters(chapters: readonly NamedChapter[], duration: number): SkipSegment[] {
  const out: SkipSegment[] = [];
  const seen = new Set<SkipKind>();
  const sorted = [...chapters].sort((a, b) => a.start - b.start);
  sorted.forEach((c, i) => {
    let kind = classifyChapterTitle(c.title);
    if (kind === undefined) return;
    if (kind === 'bare') kind = duration > 0 && c.start > duration * 0.5 ? 'credits' : 'intro';
    const end = Math.min(c.end ?? sorted[i + 1]?.start ?? duration, duration > 0 ? duration : Infinity);
    if (seen.has(kind) || !Number.isFinite(end) || end - c.start < MIN_SEGMENT) return;
    seen.add(kind);
    out.push({ kind, start: c.start, end, confidence: FILE_CONFIDENCE });
  });
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);

function seg(kind: SkipKind, start: number | undefined, end: number | undefined): SkipSegment | null {
  if (start === undefined || end === undefined || start < 0 || end - start < MIN_SEGMENT) return null;
  return { kind, start, end, confidence: FILE_CONFIDENCE };
}

/** Plex : `Marker[]` d'une fiche lue avec `includeMarkers=1` (type intro / credits, décalages en ms) et ses chapitres nommés. */
const plexItem = (meta: unknown): Record<string, unknown> | undefined => (isObj(meta) && isObj(meta.MediaContainer) ? list(meta.MediaContainer.Metadata)[0] : isObj(meta) ? meta : undefined);

/** Plex : chapitres nommés d'une fiche (`Chapter[]`, décalages en ms). */
export function plexChapters(meta: unknown): NamedChapter[] {
  const m = plexItem(meta);
  if (!m) return [];
  return list(m.Chapter).map((c) => ({ start: (num(c.startTimeOffset) ?? -1) / 1000, end: num(c.endTimeOffset) !== undefined ? (c.endTimeOffset as number) / 1000 : null, title: typeof c.tag === 'string' ? c.tag : '' })).filter((c) => c.start >= 0);
}

export function plexSegments(meta: unknown, duration: number): SkipSegment[] {
  const m = plexItem(meta);
  if (!m) return [];
  const out: SkipSegment[] = [];
  let creditsDone = false;
  for (const mk of list(m.Marker)) {
    const kind = mk.type === 'intro' ? 'intro' : mk.type === 'credits' ? 'credits' : null;
    if (!kind) continue;
    // Plusieurs génériques possibles (scène post-générique) : le premier compte, `final` marque le dernier.
    if (kind === 'credits' && creditsDone) continue;
    const s = seg(kind, num(mk.startTimeOffset) !== undefined ? (mk.startTimeOffset as number) / 1000 : undefined, num(mk.endTimeOffset) !== undefined ? (mk.endTimeOffset as number) / 1000 : undefined);
    if (s && !out.some((o) => o.kind === kind)) { out.push(s); if (kind === 'credits') creditsDone = true; }
  }
  return mergeSegments(out, segmentsFromChapters(plexChapters(meta), duration));
}

const TICKS = 1e7;
const JELLYFIN_TYPES: Partial<Record<string, SkipKind>> = { Intro: 'intro', Outro: 'credits', Recap: 'recap', Preview: 'preview' };

/** Jellyfin 10.10+ : `/MediaSegments/{id}` (Intro, Outro, Recap, Preview ; temps en ticks de 100 ns). */
export function jellyfinSegments(data: unknown): SkipSegment[] {
  const out: SkipSegment[] = [];
  for (const it of list(isObj(data) ? data.Items : undefined)) {
    const kind = JELLYFIN_TYPES[typeof it.Type === 'string' ? it.Type : ''];
    if (!kind || out.some((o) => o.kind === kind)) continue;
    const s = seg(kind, num(it.StartTicks) !== undefined ? (it.StartTicks as number) / TICKS : undefined, num(it.EndTicks) !== undefined ? (it.EndTicks as number) / TICKS : undefined);
    if (s) out.push(s);
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * Emby et Jellyfin plus ancien : chapitres de l'élément (`Fields=Chapters`). Emby pose des marqueurs (IntroStart, IntroEnd,
 * CreditsStart) ; sinon les chapitres nommés du fichier servent comme pour un MKV.
 */
const embyList = (item: unknown): Array<{ at: number; marker: string; name: string }> => list(isObj(item) ? item.Chapters : undefined)
  .map((c) => ({ at: (num(c.StartPositionTicks) ?? -1) / TICKS, marker: typeof c.MarkerType === 'string' ? c.MarkerType : '', name: typeof c.Name === 'string' ? c.Name : '' }))
  .filter((c) => c.at >= 0).sort((a, b) => a.at - b.at);

/** Emby / Jellyfin : chapitres nommés de l'élément (hors marqueurs d'intro et de générique). */
export function embyChapters(item: unknown): NamedChapter[] {
  return embyList(item).filter((c) => !c.marker || c.marker === 'Chapter').map((c, i, all) => ({ start: c.at, end: all[i + 1]?.at ?? null, title: c.name }));
}

export function embyChapterSegments(item: unknown, duration: number): SkipSegment[] {
  const chapters = embyList(item);
  const out: SkipSegment[] = [];
  const introStart = chapters.find((c) => c.marker === 'IntroStart');
  const introEnd = chapters.find((c) => c.marker === 'IntroEnd');
  const credits = chapters.find((c) => c.marker === 'CreditsStart');
  const intro = introStart && introEnd ? seg('intro', introStart.at, introEnd.at) : null;
  if (intro) out.push(intro);
  const end = duration > 0 ? duration : undefined;
  const cr = credits && end !== undefined ? seg('credits', credits.at, end) : null;
  if (cr) out.push(cr);
  return mergeSegments(out, segmentsFromChapters(embyChapters(item), duration));
}

/**
 * Repères du fichier (`own`) d'abord : pour chaque type qu'il couvre, ceux des bases (`other`) sont écartés ; les autres types
 * des bases restent (par exemple le récap qu'aucun chapitre ne nomme).
 */
export function mergeSegments(own: readonly SkipSegment[], other: readonly SkipSegment[]): SkipSegment[] {
  const kinds = new Set(own.map((s) => s.kind));
  return [...own, ...other.filter((s) => !kinds.has(s.kind))].sort((a, b) => a.start - b.start);
}
