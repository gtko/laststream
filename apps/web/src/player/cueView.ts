import { activeCue, cueHtml, type Cue } from './subs';

export interface CueSubs {
  cues: readonly Cue[];
  cues2: readonly Cue[];
  nativeCues: readonly Cue[] | null;
  native: boolean;
  native2: boolean;
  secondaryId: string | null;
  offset: number;
  shift: number;
  shift2: number;
  rate: number;
  style: unknown;
  mpvText?: readonly [string, string] | null;
}

function overlapping(cues: readonly Cue[], shift: number, a: number, b: number): Cue[] {
  let lo = 0;
  let hi = cues.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if ((cues[mid]?.start ?? Infinity) + shift < a - 30) lo = mid + 1; else hi = mid; }
  const out: Cue[] = [];
  for (const cue of cues.slice(lo)) {
    const s = cue.start + shift;
    if (s >= b) break;
    const e = cue.end + shift;
    const ov = Math.min(b, e) - Math.max(a, s);
    if (ov > 0 && ov >= 0.4 * Math.min(b - a, e - s)) out.push(cue);
  }
  return out;
}

export function cueTexts(s: CueSubs, kind: string, time: number): [string, string] {
  const cues = s.native && kind === 'html' ? s.nativeCues ?? [] : s.cues;
  const own = !(kind === 'native' || (s.native && kind === 'mpv'));
  const mpv = kind === 'mpv' && s.mpvText ? s.mpvText : null;
  if (mpv && s.native) {
    const second = s.native2 ? mpv[1] : (activeCue(s.cues2, time, s.shift2, 1)?.text ?? '');
    return [mpv[0], second];
  }
  const main = own ? activeCue(cues, time, s.offset + s.shift, s.rate) : null;
  if (mpv && s.native2) return [main ? main.text : '', mpv[1]];
  const dual = !!s.secondaryId && !s.native2 && kind !== 'native';
  if (!dual) return [main ? main.text : '', ''];
  const rate = s.rate > 0 ? s.rate : 1;
  const off = s.offset + s.shift;
  if (main) {
    const pair = overlapping(s.cues2, s.shift2, main.start * rate + off, main.end * rate + off).slice(0, 2);
    return [main.text, pair.map((c) => c.text).join('\n')];
  }
  const second = activeCue(s.cues2, time, s.shift2, 1);
  if (!second || (own && overlapping(cues, 0, (second.start + s.shift2 - off) / rate, (second.end + s.shift2 - off) / rate).length)) return ['', ''];
  return ['', second.text];
}

export interface CueView {
  render(s: CueSubs, kind: string, time: number, push: (html: string, style: unknown, html2: string) => void): boolean;
  forget(): void;
}

function memoHtml(toHtml: (text: string) => string): (text: string) => string {
  let key = '';
  let val = '';
  return (text) => {
    if (text === '') return '';
    if (text !== key) { key = text; val = toHtml(text); }
    return val;
  };
}

export function createCueView(toHtml: (text: string) => string = cueHtml): CueView {
  const html1 = memoHtml(toHtml);
  const html2 = memoHtml(toHtml);
  let shown: { a: string; b: string; style: unknown } | null = null;
  let held = '';
  let heldFor = '';
  return {
    render(s, kind, time, push) {
      const [t1, t] = cueTexts(s, kind, time);
      let t2 = t;
      if (s.mpvText && t1) {
        if (t2) { held = t2; heldFor = t1; } else if (heldFor === t1) t2 = held;
      }
      const a = html1(t1);
      const b = html2(t2);
      if (shown && shown.a === a && shown.b === b && shown.style === s.style) return false;
      shown = { a, b, style: s.style };
      push(a, s.style, b);
      return true;
    },
    forget() { shown = null; },
  };
}
