/* Recherche dans les dialogues du lecteur (LAST-1723) : sources de répliques, fusion des résultats, choix des pistes à
 * lire, surlignage. Logique pure, testée ; le moteur de recherche floue est partagé avec le serveur. */
import { compactDialog, dialogQuery, normalizeDialog, searchDialog, type Cue } from '@laststream/protocol/dialog';

/** Répliques d'une piste et leur calage sur la vidéo : position = début × `rate` + `offset`. */
export interface DialogSource {
  cues: readonly Cue[];
  offset: number;
  rate: number;
  lang: string;
}

export interface DialogResult {
  /** Position dans la vidéo (secondes). */
  time: number;
  text: string;
  score: number;
  lang: string;
  matched: string[];
  /** Raison donnée par l'IA (repli), sinon vide. */
  why: string;
}

/** Deux résultats à moins de cet écart (secondes) sont le même moment, dans deux langues. */
const SAME_MOMENT = 4;
/** Score à partir duquel la recherche floue a trouvé : l'IA n'est pas proposée d'office. */
const STRONG_SCORE = 0.75;

export const videoTime = (src: Pick<DialogSource, 'offset' | 'rate'>, cueStart: number): number => Math.max(0, cueStart * (src.rate > 0 ? src.rate : 1) + src.offset);

/** Cherche dans chaque source ; un même moment trouvé dans deux langues n'apparaît qu'une fois (le meilleur score). */
export function findInSources(sources: readonly DialogSource[], query: string, limit = 8): DialogResult[] {
  const all: DialogResult[] = [];
  for (const src of sources) {
    for (const h of searchDialog(src.cues, query, { limit })) {
      all.push({ time: videoTime(src, h.start), text: h.text, score: h.score, lang: src.lang, matched: h.matched, why: '' });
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

/** Résultats de l'IA (index de lignes compactées) → moments de la vidéo. */
export function aiResults(src: DialogSource, map: readonly number[], hits: ReadonlyArray<{ i: number; why: string }>): DialogResult[] {
  const out: DialogResult[] = [];
  for (const h of hits) {
    const idx = map[h.i];
    const cue = idx === undefined ? undefined : src.cues[idx];
    if (!cue) continue;
    const next = src.cues[idx + 1];
    const text = next && next.start - cue.end < 1.5 ? cue.text + ' ' + next.text : cue.text;
    out.push({ time: videoTime(src, cue.start), text: text.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim(), score: 0, lang: src.lang, matched: [], why: h.why });
  }
  return out;
}

/** Charge utile du repli IA : répliques compactées sous la limite de corps du serveur (64 ko, marge comprise). */
export function aiPayload(src: DialogSource, maxChars = 48_000): { lines: string[]; map: number[] } {
  return compactDialog(src.cues, maxChars);
}

/** Le repli IA vaut la peine : rien de net trouvé, et la phrase a au moins deux mots. */
export function wantsAi(query: string, results: readonly DialogResult[]): boolean {
  const words = normalizeDialog(dialogQuery(query).quote).split(' ').filter(Boolean);
  if (words.length < 2) return false;
  return !results.length || results[0].score < STRONG_SCORE;
}

export interface DialogTrack {
  id: string;
  lang: string;
  url?: string;
  origin: string;
}

/**
 * Pistes à lire pour chercher (au plus `max`) : une par langue, langue voulue d'abord, puis la langue d'origine du titre,
 * puis l'anglais. Seules les pistes dont on a l'adresse sont lisibles ; `skip` : langues déjà couvertes (piste affichée).
 */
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

/** Texte échappé, avec les mots trouvés entourés de <mark> (comparaison sans accents ni casse). */
export function highlightHtml(text: string, matched: readonly string[]): string {
  if (!matched.length) return escHtml(text);
  const set = new Set(matched);
  return text
    .split(/([\p{L}\p{N}]+)/u)
    .map((part) => (part && set.has(normalizeDialog(part)) ? '<mark>' + escHtml(part) + '</mark>' : escHtml(part)))
    .join('');
}

