/*
 * Recherche dans les dialogues (LAST-1723) : sous-titres SRT / WebVTT / ASS lus en répliques, puis recherche floue et
 * multilingue d'une phrase (« la scène où il dit "je suis ton père" ») dans ces répliques. Partagé entre le serveur
 * (réplique retrouvée depuis la recherche globale) et l'application (recherche dans le lecteur). Fonctions pures.
 */

export interface Cue {
  start: number;
  end: number;
  text: string;
}

// ---------- Lecture des sous-titres ----------

/** « 00:01:02,500 » ou « 1:02.5 » → secondes ; NaN si illisible. */
function parseTimestamp(raw: string): number {
  const m = /^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?\s*$/.exec(raw);
  if (!m) return NaN;
  const frac = m[4] ? Number('0.' + m[4].padEnd(3, '0')) : 0;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + frac;
}

const TIME_LINE = /([\d:.,]+)\s*-->\s*([\d:.,]+)/;

/** SRT et WebVTT partagent le découpage en blocs « minutage / texte ». */
export function parseCues(source: string): Cue[] {
  const text = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const cues: Cue[] = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => TIME_LINE.test(l));
    if (i < 0) continue;
    const m = TIME_LINE.exec(lines[i]);
    if (!m) continue;
    const start = parseTimestamp(m[1]);
    const end = parseTimestamp(m[2]);
    const body = lines.slice(i + 1).join('\n').trim();
    if (Number.isFinite(start) && Number.isFinite(end) && body) cues.push({ start, end, text: body });
  }
  return cues.sort((a, b) => a.start - b.start);
}

/** ASS / SSA : lignes `Dialogue:` ; les balises de style sont retirées, `\N` devient un retour à la ligne. */
export function parseAss(source: string): Cue[] {
  const lines = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  let format: string[] = [];
  const cues: Cue[] = [];
  for (const line of lines) {
    if (/^Format:/i.test(line) && format.length === 0 && /Start/i.test(line)) format = line.slice(7).split(',').map((s) => s.trim().toLowerCase());
    if (!/^Dialogue:/i.test(line)) continue;
    const cols = format.length ? format : ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
    const parts = line.slice(9).split(',');
    const textIdx = cols.indexOf('text');
    const body = parts.slice(textIdx).join(',');
    const start = parseTimestamp(parts[cols.indexOf('start')] ?? '');
    const end = parseTimestamp(parts[cols.indexOf('end')] ?? '');
    const clean = body.replace(/\{[^}]*\}/g, '').replace(/\\N/g, '\n').replace(/\\n/g, '\n').replace(/\\h/g, ' ').trim();
    if (Number.isFinite(start) && Number.isFinite(end) && clean) cues.push({ start, end, text: clean });
  }
  return cues.sort((a, b) => a.start - b.start);
}

export function parseSubtitles(source: string, hint = ''): Cue[] {
  if (/\[Script Info\]|^Dialogue:/im.test(source) || /\.(ass|ssa)(\?|$)/i.test(hint)) return parseAss(source);
  return parseCues(source);
}

// ---------- Texte ----------

/** Texte affichable d'une réplique : balises retirées, tirets de dialogue et retours à la ligne ramenés à des espaces. */
export function dialogText(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/\\[Nnh]/g, ' ')
    .replace(/(^|\n)\s*[-–—]\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Forme de comparaison : minuscules, sans accents ni ponctuation (é → e, œ → oe, ß → ss), lettres de toutes écritures gardées. */
export function normalizeDialog(raw: string): string {
  return dialogText(raw)
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Écritures sans espaces entre les mots : découpées en paires de caractères. */
const NO_SPACE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** Mots d'un texte normalisé ; une suite de caractères chinois, japonais ou thaïs devient des bigrammes. */
export function dialogTokens(norm: string): string[] {
  const out: string[] = [];
  for (const word of norm.split(' ')) {
    if (!word) continue;
    if (!NO_SPACE_SCRIPT.test(word)) {
      out.push(word);
      continue;
    }
    const chars = [...word];
    if (chars.length === 1) out.push(word);
    for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i] + chars[i + 1]);
  }
  return out;
}

/** Mots-outils courants (fr, en, es, de, it, pt) : comptent peu dans le score, sans être ignorés. */
const STOPWORDS = new Set(
  (
    'a au aux avec ce ces c ca d de des du elle en et il ils j je l la le les lui m ma me mes moi mon n ne nous on ou par pas pour qu que qui s sa se ses si son sur t ta te tes toi ton tu un une vous y ' +
    'the a an and are be but do for he her him his i in is it me my no not of on or she so that the their them they this to was we what with you your yes ' +
    'el la los las un una y o de del que en es por para con no lo le se su mi tu yo te me ' +
    'der die das ein eine und ist nicht ich du er sie es wir ihr zu mit den dem des auf ' +
    'il lo gli un una e di da che non mi ti si per con ' +
    'o os as um uma e do da que nao eu voce'
  ).split(' '),
);

const tokenWeight = (tok: string): number => (STOPWORDS.has(tok) ? 0.35 : Math.min(1.6, 0.6 + tok.length * 0.12));

/** Distance d'édition bornée (inversion de deux lettres comprise) : `max + 1` dès qu'elle dépasse `max`. */
function boundedLevenshtein(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Ressemblance (0 à 1) d'un mot de la phrase cherchée `q` avec un mot d'une réplique `w` : identique, début de mot
 * (saisie en cours, pluriel, conjugaison), puis une faute de frappe (deux au-delà de 8 lettres).
 */
export function wordSimilarity(q: string, w: string, last = false): number {
  if (q === w) return 1;
  if (STOPWORDS.has(q)) return 0;
  if (w.startsWith(q) && (q.length >= 4 || (last && q.length >= 2))) return q.length >= 4 ? 0.85 : 0.7;
  if (w.length >= 4 && q.startsWith(w) && q.length - w.length <= 2) return 0.8;
  if (q.length >= 4 && w.length >= 4 && w.length - q.length <= 3 && w.startsWith(q.slice(0, -1)) && q.length >= 5) return 0.75;
  if (q.length >= 5) {
    const max = q.length >= 8 ? 2 : 1;
    const d = boundedLevenshtein(q, w, max);
    if (d <= max) return d === 1 ? 0.8 : 0.65;
  }
  return 0;
}

// ---------- Phrase cherchée ----------

const QUOTED = /[«“„"]\s*([^«»“”„"]{2,}?)\s*[»”“"]/;

/** Début de phrase qui annonce une scène : « la scène où », « the scene where », « la escena donde »… */
const SCENE_INTRO =
  /^(?:(?:la|le|une?|ce|cette|the|a|that|la|el|die|der|das|una?|questa)\s+)?(?:sc[eè]ne|passage|moment|r[eé]plique|dialogue|scene|part|bit|line|escena|parte|szene|stelle|scena|cena)(?![\p{L}\p{N}])[\s,]*(?:du film\s+|de l[’']?[eé]pisode\s+|of the (?:movie|film|episode)\s+)?(?:o[uù]|quand|dans laquelle|lorsque|where|when|in which|donde|en la que|cuando|wo|in der|als|in cui|dove|quando|em que|onde)(?![\p{L}\p{N}])\s*/iu;

/** Sujet suivi d'un verbe de parole : « il dit », « elle lui répond que », « Vader says », « dice que »… */
const SPEECH =
  /^(?:\S+\s+){0,3}?(?:(?:lui|leur|me|te|nous|vous|à \S+)\s+)?(?:dit|disent|r[eé]pond|r[eé]pondent|crie|hurle|demande|annonce|avoue|explique|lance|murmure|chuchote|d[eé]clare|r[eé]v[eè]le|says?|said|tells?\s+\S+|told\s+\S+|shouts?|yells?|asks?|whispers?|screams?|answers?|replies|dice|dijo|grita|pregunta|responde|sagt|ruft|fragt|antwortet|grida|chiede|risponde|diz)(?![\p{L}\p{N}])(?:\s+(?:que|qu[’']|that|à \S+|to \S+|a \S+|dass|che)(?![\p{L}\p{N}]))?[\s:,]*/iu;

/** Mots qui signalent une réplique citée plutôt qu'une description de film. */
const QUOTE_HINT = /(?<![\p{L}\p{N}])(?:r[eé]plique|dit|dis|disent|says?|said|quote|line|dice|dijo|sagt|citation|r[eé]plica|zitat|battuta)(?![\p{L}\p{N}])/iu;

export interface DialogQuery {
  /** Texte à chercher dans les répliques (citation entre guillemets, ou phrase sans son préambule). */
  quote: string;
  /** La phrase cite une réplique (guillemets ou verbe de parole) plutôt qu'elle ne décrit une scène. */
  quoted: boolean;
}

/** Sépare la citation du préambule : « la scène où il dit "je suis ton père" » → « je suis ton père ». */
export function dialogQuery(raw: string): DialogQuery {
  const text = raw.replace(/\s+/g, ' ').trim();
  const q = QUOTED.exec(text);
  if (q) return { quote: q[1].trim(), quoted: true };
  let rest = text.replace(SCENE_INTRO, '');
  const scene = rest !== text;
  const speech = SPEECH.exec(rest);
  if (speech && speech[0].trim() && (scene || speech.index === 0) && rest.length > speech[0].length + 1) {
    rest = rest.slice(speech[0].length);
    return { quote: rest.replace(/^[’'"\s]+|[’'"\s.!?…]+$/g, ''), quoted: true };
  }
  return { quote: rest || text, quoted: false };
}

/** Recherche globale : la phrase ressemble-t-elle à une réplique citée (guillemets, « qui dit », « says ») ? */
export function looksLikeQuote(raw: string): boolean {
  const text = raw.trim();
  if (QUOTED.test(text) && text.split(/\s+/).length >= 2) return true;
  return QUOTE_HINT.test(text) && text.split(/\s+/).length >= 4;
}

// ---------- Recherche ----------

export interface DialogHit {
  /** Première et dernière réplique de la correspondance (une phrase coupée en deux sous-titres est retrouvée entière). */
  first: number;
  last: number;
  start: number;
  end: number;
  /** Texte affichable des répliques réunies. */
  text: string;
  /** 0 à 1 : 1 = la phrase est là mot pour mot. */
  score: number;
  /** Mots de la réplique qui correspondent (forme normalisée), pour les surligner. */
  matched: string[];
}

interface Prepared {
  norm: string[];
  toks: string[][];
  vocab: Map<string, number[]>;
}

const prepared = new WeakMap<readonly Cue[], Prepared>();

/** Index des répliques (gardé tant que la liste ne change pas : la saisie relance la recherche à chaque lettre). */
function prepare(cues: readonly Cue[]): Prepared {
  const hit = prepared.get(cues);
  if (hit) return hit;
  const norm = cues.map((c) => normalizeDialog(c.text));
  const toks = norm.map(dialogTokens);
  const vocab = new Map<string, number[]>();
  toks.forEach((list, i) => {
    for (const t of list) {
      const at = vocab.get(t);
      if (!at) vocab.set(t, [i]);
      else if (at[at.length - 1] !== i) at.push(i);
    }
  });
  const out = { norm, toks, vocab };
  prepared.set(cues, out);
  return out;
}

/** Écart maximal (secondes) entre deux sous-titres d'une même phrase. */
const JOIN_GAP = 1.5;
/** Répliques réunies au plus dans une correspondance. */
const MAX_SPAN = 3;

export interface DialogSearchOptions {
  limit?: number;
  /** Score minimal (défaut 0,55). */
  minScore?: number;
}

/**
 * Répliques les plus proches de `query` (préambule retiré, voir `dialogQuery`), de la meilleure à la moins bonne,
 * sans chevauchement. Tolère fautes de frappe, accents, ponctuation, mots manquants et phrases coupées en deux sous-titres.
 */
export function searchDialog(cues: readonly Cue[], query: string, opts: DialogSearchOptions = {}): DialogHit[] {
  const limit = opts.limit ?? 8;
  const qNorm = normalizeDialog(dialogQuery(query).quote);
  const qToks = dialogTokens(qNorm);
  if (!qToks.length || !cues.length) return [];
  const idx = prepare(cues);
  const solo = qToks.length === 1;
  const minScore = opts.minScore ?? (solo ? 0.8 : 0.55);
  // Ressemblance de chaque mot cherché avec le vocabulaire des sous-titres.
  const sims: Array<Map<string, number>> = qToks.map((qt, qi) => {
    const m = new Map<string, number>();
    const last = qi === qToks.length - 1;
    for (const w of idx.vocab.keys()) {
      const s = wordSimilarity(qt, w, last);
      if (s > 0) m.set(w, s);
    }
    return m;
  });
  const weights = qToks.map(tokenWeight);
  const total = weights.reduce((a, b) => a + b, 0);
  // Répliques candidates : celles qui contiennent au moins un mot significatif.
  const seeds = new Set<number>();
  sims.forEach((m, qi) => {
    if (STOPWORDS.has(qToks[qi]) && qToks.length > 1) return;
    for (const w of m.keys()) for (const i of idx.vocab.get(w) ?? []) seeds.add(i);
  });
  const scored: DialogHit[] = [];
  const seen = new Set<string>();
  for (const seed of seeds) {
    for (let first = Math.max(0, seed - MAX_SPAN + 1); first <= seed; first++) {
      for (let last = seed; last < Math.min(cues.length, first + MAX_SPAN); last++) {
        if (last < first) continue;
        const key = first + ':' + last;
        if (seen.has(key)) continue;
        seen.add(key);
        let joined = true;
        for (let j = first; j < last; j++) if (cues[j + 1].start - cues[j].end > JOIN_GAP) joined = false;
        if (!joined) continue;
        const hit = scoreWindow(idx, cues, first, last, qToks, qNorm, sims, weights, total);
        if (hit && hit.score >= minScore) scored.push(hit);
      }
    }
  }
  scored.sort((a, b) => b.score - a.score || a.last - a.first - (b.last - b.first) || a.start - b.start);
  const taken: DialogHit[] = [];
  for (const h of scored) {
    if (taken.some((t) => h.first <= t.last && t.first <= h.last)) continue;
    taken.push(h);
    if (taken.length >= limit) break;
  }
  return taken;
}

function scoreWindow(
  idx: Prepared,
  cues: readonly Cue[],
  first: number,
  last: number,
  qToks: readonly string[],
  qNorm: string,
  sims: ReadonlyArray<Map<string, number>>,
  weights: readonly number[],
  total: number,
): DialogHit | null {
  const wToks: string[] = [];
  for (let j = first; j <= last; j++) wToks.push(...idx.toks[j]);
  let covered = 0;
  const positions: number[] = [];
  const matched = new Set<string>();
  qToks.forEach((_, qi) => {
    let best = 0;
    let at = -1;
    let word = '';
    wToks.forEach((w, p) => {
      const s = sims[qi].get(w) ?? 0;
      if (s > best) { best = s; at = p; word = w; }
    });
    covered += weights[qi] * best;
    if (best > 0) { positions.push(at); matched.add(word); }
  });
  if (!positions.length) return null;
  let coverage = covered / total;
  // Ordre des mots : part des paires de mots trouvés dans le même ordre que la phrase cherchée.
  let inOrder = 0;
  for (let i = 1; i < positions.length; i++) if (positions[i] > positions[i - 1]) inOrder++;
  const order = positions.length > 1 ? inOrder / (positions.length - 1) : 1;
  const windowNorm = idx.norm.slice(first, last + 1).join(' ');
  if (qNorm.length >= 6 && (' ' + windowNorm + ' ').includes(' ' + qNorm)) coverage = 1;
  let score = coverage === 1 && order === 1 ? 1 : coverage * (0.85 + 0.15 * order);
  score -= 0.02 * (last - first);
  // Réplique beaucoup plus longue que la phrase cherchée : la correspondance est plus diffuse.
  if (wToks.length > qToks.length * 4 && qToks.length < 4) score -= 0.05;
  const text = cues.slice(first, last + 1).map((c) => dialogText(c.text)).join(' ');
  return { first, last, start: cues[first].start, end: cues[last].end, text, score: Math.max(0, Math.min(1, score)), matched: [...matched] };
}

// ---------- Aide ----------

/** Position lisible : « 42:10 » ou « 1:42:10 ». */
export function dialogClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(r).padStart(2, '0');
}

/**
 * Répliques compactées pour un modèle de langage : une ligne par réplique (texte affichable, tronqué), réunies deux à
 * deux tant que le tout dépasse `maxChars`. `map[i]` : index de la première réplique de la ligne `i`.
 */
export function compactDialog(cues: readonly Cue[], maxChars: number, lineMax = 120): { lines: string[]; map: number[] } {
  let lines: string[] = [];
  let map: number[] = [];
  cues.forEach((c, i) => {
    const t = dialogText(c.text).slice(0, lineMax);
    if (t) { lines.push(t); map.push(i); }
  });
  const size = (l: readonly string[]): number => l.reduce((n, s) => n + s.length + 8, 0);
  while (size(lines) > maxChars && lines.length > 1) {
    const nl: string[] = [];
    const nm: number[] = [];
    for (let i = 0; i < lines.length; i += 2) {
      nl.push(i + 1 < lines.length ? (lines[i] + ' ' + lines[i + 1]).slice(0, lineMax * 2) : lines[i]);
      nm.push(map[i]);
    }
    if (size(nl) >= size(lines)) break;
    lines = nl;
    map = nm;
    if (lineMax < 400) lineMax *= 2;
  }
  return { lines, map };
}
