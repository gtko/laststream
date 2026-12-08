/*
 * Qui parle (LAST-1729) : une couleur par personnage pour le karaoké, d'après les indices du fichier de sous-titres.
 * - « MARC : … » en tête de réplique ou de tour de parole (sous-titres pour sourds) : la couleur suit le nom, la même pour
 *   tout le film ;
 * - tirets de dialogue (« - Tu viens ? - Non. ») : chaque tour de parole change de couleur dans la réplique.
 * Sans indice, la réplique garde la couleur par défaut. Pur, testé.
 */
import { cueWords } from './words';

/** Couleurs des personnages, dans l'ordre d'apparition (même palette sur le lecteur Android : KaraokeLogic.PALETTE). */
export const SPEAKER_COLORS = ['#ffd84d', '#7fd8ff', '#ff8fb1', '#9df59a', '#c9a7ff', '#ffb36b'] as const;

const DASH = /^[-–—]/;
const NAME = /^\p{Lu}[\p{L}'’.-]*(?:\s+[\p{L}'’.-]+){0,2}$/u;

/** Nom annoncé en tête d'un tour (« MARC : », « JEAN-PAUL: »), en minuscules ; '' s'il n'y en a pas. */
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

/** Tour de parole et nom du personnage de chaque mot d'une réplique. Pur. */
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

/**
 * Couleur (numéro dans SPEAKER_COLORS) de chaque mot de chaque réplique. Un nom garde la même couleur tout le film ; les tours
 * sans nom alternent entre les deux premières couleurs dans une réplique à tirets. Pur.
 */
export function speakerSlots(texts: readonly string[]): Uint8Array[] {
  const slots = new Map<string, number>();
  const slotOf = (name: string): number => {
    let s = slots.get(name);
    if (s === undefined) { s = slots.size % SPEAKER_COLORS.length; slots.set(name, s); }
    return s;
  };
  return texts.map((text) => Uint8Array.from(cueTurns(text), ({ turn, name }) => (name ? slotOf(name) : turn % 2)));
}
