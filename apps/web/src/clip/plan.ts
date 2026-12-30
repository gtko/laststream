export const CLIP_MAX = 15;
export const CLIP_MIN = 2;
const WINDOW_BEFORE = 40;
const WINDOW_AFTER = 20;

export type ClipFormat = 'mp4' | 'gif';

export interface Range { start: number; end: number }

const round1 = (v: number): number => Math.round(v * 10) / 10;

export function defaultRange(pos: number, duration: number): Range {
  const p = Math.max(0, pos);
  const max = duration > 0 ? duration : Infinity;
  let end = Math.min(max, p + 3);
  let start = Math.max(0, end - CLIP_MAX);
  if (end - start < CLIP_MAX) end = Math.min(max, start + CLIP_MAX);
  if (end - start < CLIP_MIN) start = Math.max(0, end - CLIP_MIN);
  return { start: round1(start), end: round1(end) };
}

export function clampRange(start: number, end: number, duration: number, moved: 'start' | 'end'): Range {
  const max = duration > 0 ? duration : Infinity;
  let s = Math.min(Math.max(0, start), Math.max(0, max - CLIP_MIN));
  let e = Math.max(Math.min(max, end), Math.min(max, CLIP_MIN));
  if (moved === 'start') {
    if (e - s < CLIP_MIN) e = Math.min(max, s + CLIP_MIN);
    if (e - s > CLIP_MAX) e = s + CLIP_MAX;
  } else {
    if (e - s < CLIP_MIN) s = Math.max(0, e - CLIP_MIN);
    if (e - s > CLIP_MAX) s = e - CLIP_MAX;
  }
  return { start: round1(s), end: round1(e) };
}

export function windowAround(pos: number, duration: number): Range {
  const width = WINDOW_BEFORE + WINDOW_AFTER;
  const max = duration > 0 ? duration : pos + WINDOW_AFTER;
  let start = Math.max(0, pos - WINDOW_BEFORE);
  let end = Math.min(max, start + width);
  start = Math.max(0, end - width);
  if (end <= start) end = start + CLIP_MAX;
  return { start: Math.floor(start), end: Math.ceil(end) };
}

export function outputSize(width: number, height: number, maxHeight: number): { width: number; height: number } {
  const w = width > 0 ? width : 1280;
  const h = height > 0 ? height : 720;
  const scale = Math.min(1, maxHeight / h);
  const even = (v: number) => Math.max(2, Math.round((v * scale) / 2) * 2);
  return { width: even(w), height: even(h) };
}

const GIF_FPS = 10;
export const GIF_HEIGHT = 270;
export const VIDEO_HEIGHT = 720;

export function gifTimes(range: Range, fps = GIF_FPS): number[] {
  const n = Math.max(1, Math.round((range.end - range.start) * fps));
  return Array.from({ length: n }, (_, i) => range.start + i / fps);
}

export function timeLabel(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

export function lengthLabel(sec: number, locale = 'fr'): string {
  const v = round1(Math.max(0, sec));
  return (Number.isInteger(v) ? String(v) : v.toLocaleString(locale, { maximumFractionDigits: 1 })) + ' s';
}

export function clipFileName(title: string, start: number, format: ClipFormat, ep?: { season?: number | null; episode?: number | null }): string {
  const base = (title || 'clip')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 48) || 'clip';
  const epPart = ep && ep.season != null && ep.episode != null ? `-s${String(ep.season).padStart(2, '0')}e${String(ep.episode).padStart(2, '0')}` : '';
  const t = Math.max(0, Math.floor(start));
  const h = Math.floor(t / 3600);
  const two = (v: number) => String(v).padStart(2, '0');
  const at = (h ? `${h}h${two(Math.floor((t % 3600) / 60))}m` : `${Math.floor(t / 60)}m`) + `${two(t % 60)}s`;
  return `${base}${epPart}-${at}.${format}`;
}

export function plainCue(text: string): string {
  return text
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

export function wrapLines(text: string, maxWidth: number, measure: (s: string) => number, maxLines = 3): string[] {
  const out: string[] = [];
  for (const para of plainCue(text).split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const next = line ? line + ' ' + word : word;
      if (!line || measure(next) <= maxWidth) line = next;
      else { out.push(line); line = word; }
    }
    if (line) out.push(line);
  }
  if (out.length <= maxLines) return out;
  const kept = out.slice(0, maxLines - 1);
  const last = out[maxLines - 1] ?? '';
  return [...kept, last.replace(/\s*\S*$/, '') + '…'];
}

const LANG3: Record<string, string[]> = {
  fr: ['fre', 'fra'], en: ['eng'], es: ['spa'], de: ['ger', 'deu'], it: ['ita'], pt: ['por'], ja: ['jpn'], ko: ['kor'],
  zh: ['chi', 'zho'], ru: ['rus'], nl: ['dut', 'nld'], ar: ['ara'], pl: ['pol'], tr: ['tur'], sv: ['swe'], hi: ['hin'],
};

export function pickAudioIndex(languages: readonly string[], lang: string | null | undefined): number {
  const l = (lang || '').toLowerCase().slice(0, 2);
  if (!l || !languages.length) return 0;
  const want = new Set([l, ...(LANG3[l] ?? [])]);
  const i = languages.findIndex((x) => want.has((x || '').toLowerCase()) || want.has((x || '').toLowerCase().slice(0, 2)));
  return i >= 0 ? i : 0;
}

export type ClipErrorCode = 'no_source' | 'no_webcodecs' | 'source_unreadable' | 'blocked' | 'codec' | 'canceled' | 'failed';

export function clipErrorCode(err: unknown): ClipErrorCode {
  const msg = String((err && typeof err === 'object' && 'message' in err ? (err as { message: unknown }).message : err) ?? '');
  if (/cancel|abort/i.test(msg) || (err && typeof err === 'object' && 'name' in err && /Abort|Cancel/.test(String((err as { name: unknown }).name)))) return 'canceled';
  if (/^clip_(no_source|no_webcodecs|source_unreadable|blocked|codec)$/.test(msg)) return msg.slice(5) as ClipErrorCode;
  if (/range_|mediabunny_size_unknown|range_auth|Failed to fetch|NetworkError|unsupported/i.test(msg)) return 'source_unreadable';
  return 'failed';
}
