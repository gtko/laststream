import { cueWords } from './words';

export const SPEAKER_COLORS = ['#ffd84d', '#7fd8ff', '#ff8fb1', '#9df59a', '#c9a7ff', '#ffb36b'] as const;

const DASH = /^[-–—]/;
const NAME = /^\p{Lu}[\p{L}'’.-]*(?:\s+[\p{L}'’.-]+){0,2}$/u;

function turnName(tokens: readonly string[]): string {
  for (let n = 1; n <= 3 && n <= tokens.length; n++) {
    const s = tokens.slice(0, n).join(' ');
    if (!s.endsWith(':')) continue;
    const core = s.slice(0, -1).trim();
    if (core.length >= 2 && NAME.test(core) && core === core.toUpperCase()) return core.toLowerCase();
    return '';
  }
  return '';
}

export function cueTurns(text: string): Array<{ turn: number; name: string }> {
  const words = cueWords(text);
  const turns: number[][] = [];
  words.forEach((w, i) => {
    if (i === 0 || DASH.test(w)) turns.push([i]);
    else turns.at(-1)?.push(i);
  });
  const out: Array<{ turn: number; name: string }> = [];
  turns.forEach((idx, turn) => {
    const tokens = idx.map((i) => words[i] ?? '');
    const head = tokens[0] ?? '';
    if (DASH.test(head)) { tokens[0] = head.replace(DASH, ''); if (!tokens[0]) tokens.shift(); }
    const name = turnName(tokens);
    for (let k = 0; k < idx.length; k++) out.push({ turn, name });
  });
  return out;
}

export function speakerSlots(texts: readonly string[]): Uint8Array[] {
  const slots = new Map<string, number>();
  const slotOf = (name: string): number => {
    let s = slots.get(name);
    if (s === undefined) { s = slots.size % SPEAKER_COLORS.length; slots.set(name, s); }
    return s;
  };
  return texts.map((text) => Uint8Array.from(cueTurns(text), ({ turn, name }) => (name ? slotOf(name) : turn % 2)));
}
