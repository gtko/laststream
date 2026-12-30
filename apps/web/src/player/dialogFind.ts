import { normalizeDialog, searchDialog, type Cue } from '@laststream/protocol/dialog';

export interface DialogSource {
  cues: readonly Cue[];
  offset: number;
  rate: number;
  lang: string;
}

export interface DialogResult {
  time: number;
  text: string;
  score: number;
  lang: string;
  matched: string[];
}

const SAME_MOMENT = 4;

export const videoTime = (src: Pick<DialogSource, 'offset' | 'rate'>, cueStart: number): number => Math.max(0, cueStart * (src.rate > 0 ? src.rate : 1) + src.offset);

export function findInSources(sources: readonly DialogSource[], query: string, limit = 8): DialogResult[] {
  const all: DialogResult[] = [];
  for (const src of sources) {
    for (const h of searchDialog(src.cues, query, { limit })) {
      all.push({ time: videoTime(src, h.start), text: h.text, score: h.score, lang: src.lang, matched: h.matched });
    }
  }
  all.sort((a, b) => b.score - a.score || a.time - b.time);
  const out: DialogResult[] = [];
  for (const r of all) {
    if (out.some((o) => Math.abs(o.time - r.time) < SAME_MOMENT)) continue;
    out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}

export interface DialogTrack {
  id: string;
  lang: string;
  url?: string;
  origin: string;
}

export function pickDialogTracks<T extends DialogTrack>(tracks: readonly T[], wanted: readonly string[], skip: readonly string[] = [], max = 2): T[] {
  const out: T[] = [];
  const langs = [...new Set(wanted.filter(Boolean))];
  for (const lang of langs) {
    if (out.length >= max) break;
    if (skip.includes(lang)) continue;
    const t = tracks.find((x) => !!x.url && x.lang === lang);
    if (t) out.push(t);
  }
  if (!out.length && !skip.length) {
    const any = tracks.find((x) => !!x.url);
    if (any) out.push(any);
  }
  return out;
}

const escHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function highlightHtml(text: string, matched: readonly string[]): string {
  if (!matched.length) return escHtml(text);
  const set = new Set(matched);
  return text
    .split(/([\p{L}\p{N}]+)/u)
    .map((part) => (part && set.has(normalizeDialog(part)) ? '<mark>' + escHtml(part) + '</mark>' : escHtml(part)))
    .join('');
}
