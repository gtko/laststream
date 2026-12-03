/*
 * Alignement forcé d'un texte connu sur la sortie d'un modèle CTC : on cherche, trame par trame, le chemin le plus probable qui
 * énonce exactement les jetons du texte (algorithme de Viterbi), et on lit l'instant où chaque mot commence et finit.
 * Le texte vient du sous-titre : rien n'est « reconnu », d'où la robustesse dans le bruit et la musique.
 * Le modèle est anglais, mais ses jetons (morceaux de mots en lettres latines) calent aussi le français, l'espagnol,
 * l'allemand… une fois les accents retirés (banc d'essai LAST-1729). Calcul pur, testé.
 */

/** Forme comparable d'un mot : minuscules, sans accents ni ponctuation (apostrophe gardée). */
export function plainWord(w: string): string {
  return w
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/ß/g, 'ss')
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9']/g, '');
}

const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

/** Table des jetons du modèle (fichier tokens.txt : « jeton numéro » par ligne). */
export function parseTokens(text: string): Map<string, number> {
  const map = new Map<string, number>();
  for (const line of text.split('\n')) {
    const m = /^(\S+)\s+(\d+)\s*$/.exec(line);
    if (m) map.set(m[1], Number(m[2]));
  }
  return map;
}

/** Jetons d'un mot (plus long morceau connu d'abord), « ▁ » marquant le début du mot. Les chiffres sont épelés en anglais. */
export function tokenize(word: string, tokens: Map<string, number>): number[] {
  const plain = plainWord(word).replace(/[0-9]/g, (d) => DIGITS[Number(d)]);
  if (!plain) return [];
  const s = '▁' + plain;
  const out: number[] = [];
  let i = 0;
  while (i < s.length) {
    let found = false;
    for (let j = s.length; j > i; j--) {
      const id = tokens.get(s.slice(i, j));
      if (id !== undefined) { out.push(id); i = j; found = true; break; }
    }
    if (!found) i++;
  }
  return out;
}

/**
 * Viterbi CTC. `logp` : log-probabilités [trames × classes] ligne par ligne ; `seq` : jetons à énoncer, dans l'ordre ;
 * `blank` : numéro du jeton vide. Renvoie, pour chaque jeton de `seq`, sa première et sa dernière trame (-1 si absent).
 */
export function ctcAlign(logp: Float32Array, frames: number, classes: number, seq: readonly number[], blank: number): { first: Int32Array; last: Int32Array } {
  const L = seq.length;
  const S = 2 * L + 1;
  const first = new Int32Array(L).fill(-1);
  const last = new Int32Array(L).fill(-1);
  if (L === 0 || frames === 0) return { first, last };
  const ext = new Int32Array(S);
  for (let s = 0; s < S; s++) ext[s] = s % 2 === 0 ? blank : seq[(s - 1) >> 1];
  const skip = new Uint8Array(S);
  for (let s = 2; s < S; s++) skip[s] = ext[s] !== blank && ext[s] !== ext[s - 2] ? 1 : 0;
  const NEG = -1e30;
  let prev = new Float64Array(S).fill(NEG);
  let cur = new Float64Array(S);
  const back = new Uint8Array(frames * S); // 0 : même état, 1 : état précédent, 2 : saut du vide
  prev[0] = logp[ext[0]];
  if (S > 1) prev[1] = logp[ext[1]];
  for (let t = 1; t < frames; t++) {
    const row = t * classes;
    // Les états trop loin du début ou de la fin ne peuvent pas être atteints : bornes pour gagner du temps.
    const lo = Math.max(0, S - 2 * (frames - t));
    const hi = Math.min(S - 1, 2 * t + 1);
    cur.fill(NEG);
    for (let s = lo; s <= hi; s++) {
      let best = prev[s];
      let arg = 0;
      if (s >= 1 && prev[s - 1] > best) { best = prev[s - 1]; arg = 1; }
      if (skip[s] && prev[s - 2] > best) { best = prev[s - 2]; arg = 2; }
      cur[s] = best + logp[row + ext[s]];
      back[t * S + s] = arg;
    }
    [prev, cur] = [cur, prev];
  }
  let s = S === 1 || prev[S - 1] >= prev[S - 2] ? S - 1 : S - 2;
  if (prev[s] <= NEG / 2) return { first, last }; // texte trop long pour l'extrait
  for (let t = frames - 1; t >= 0; t--) {
    if (s % 2 === 1) {
      const k = (s - 1) >> 1;
      last[k] = last[k] < 0 ? t : last[k];
      first[k] = t;
    }
    s -= back[t * S + s];
  }
  return { first, last };
}

export interface WordTime {
  /** Début et fin (secondes, relatives au début de l'extrait) ; NaN si le mot n'a pas pu être placé. */
  start: number;
  end: number;
}

/**
 * Instants des mots `words` dans un extrait dont la sortie du modèle est `logp`. `frameSec` : durée d'une trame de sortie.
 * Les mots sans jeton (« ... », « ♪ ») sont placés entre leurs voisins.
 */
export function alignWords(
  logp: Float32Array, frames: number, classes: number, words: readonly string[], tokens: Map<string, number>, frameSec: number,
): WordTime[] {
  const blank = classes - 1;
  const seq: number[] = [];
  const span: Array<[number, number]> = [];
  for (const w of words) {
    const ids = tokenize(w, tokens);
    span.push([seq.length, seq.length + ids.length]);
    seq.push(...ids);
  }
  const { first, last } = ctcAlign(logp, frames, classes, seq, blank);
  // Début d'un mot : la trame la plus sûre de son premier jeton. Un jeton peut « s'étirer » sur des trames de bruit avant
  // le mot (chemin aussi probable) ; son pic, lui, tombe sur le mot.
  const peak = (k: number): number => {
    let best = first[k];
    for (let t = first[k] + 1; t <= last[k]; t++) if (logp[t * classes + seq[k]] > logp[best * classes + seq[k]]) best = t;
    return best;
  };
  const out: WordTime[] = span.map(([a, b]) => {
    if (b === a || first[a] < 0) return { start: NaN, end: NaN };
    return { start: peak(a) * frameSec, end: (last[b - 1] + 1) * frameSec };
  });
  return fillGaps(out, 0, frames * frameSec);
}

/** Place les mots sans instant entre leurs voisins connus, à parts égales. */
export function fillGaps(times: WordTime[], t0: number, t1: number): WordTime[] {
  const out = times.map((t) => ({ ...t }));
  let i = 0;
  while (i < out.length) {
    if (Number.isFinite(out[i].start)) { i++; continue; }
    let j = i;
    while (j < out.length && !Number.isFinite(out[j].start)) j++;
    const from = i > 0 ? out[i - 1].end : t0;
    const to = j < out.length ? out[j].start : t1;
    const step = Math.max(0, to - from) / (j - i);
    for (let k = i; k < j; k++) out[k] = { start: from + (k - i) * step, end: from + (k - i + 1) * step };
    i = j;
  }
  return out;
}
