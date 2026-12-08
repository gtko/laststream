/*
 * Mot touché dans un sous-titre : sens tirés du Wiktionnaire, gratuit et sans clé (LAST-1729).
 * Interface en français : fr.wiktionary (texte source de la page, section de la langue du mot), où les sens d'un mot
 * étranger sont donnés en français, donc servent de traduction. Autres langues d'interface : en.wiktionary (API REST
 * « definition », sens en anglais). Réponses gardées en mémoire et dans le stockage local (30 jours).
 */
import { plainWord } from './ctc';
import { netFetch } from '../ml/net';

export interface WordSense {
  /** Nature du mot (« Nom commun », « Verb »…), vide si inconnue. */
  pos: string;
  /** Sens, texte brut, du plus courant au moins courant. */
  senses: string[];
}

export interface WordEntry {
  word: string;
  lang: string;
  groups: WordSense[];
  /** Page à ouvrir pour en savoir plus. */
  url: string;
}

const CACHE_KEY = 'laststream.dict.v1';
const TTL = 30 * 24 * 3600e3;
const MAX_SENSES = 4;

/** Forme cherchée : le mot sans la ponctuation qui l'entoure (apostrophes et tirets internes gardés). */
export function lookupForm(raw: string): string {
  return raw.normalize('NFC').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/** Retire les modèles, liens et mises en forme d'une ligne de wikitexte. Pur. */
export function stripWikitext(s: string): string {
  let out = s;
  // Modèles imbriqués : on retire de l'intérieur vers l'extérieur, en gardant le texte des quelques modèles qui en portent.
  for (let i = 0; i < 6 && /\{\{/.test(out); i++) {
    out = out.replace(/\{\{([^{}]*)\}\}/g, (_, body: string) => {
      const parts = body.split('|');
      const name = (parts[0] ?? '').trim().toLowerCase();
      if (name === 'w' || name === 'lien' || name === 'l' || name === 'm' || name === 'term') return parts[name === 'l' || name === 'm' ? 2 : 1] ?? '';
      if (name === 'variante de' || name === 'pluriel de' || name === 'forme de') return parts[1] ? `${name} ${parts[1]}` : '';
      return '';
    });
  }
  return out
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/'''?/g, '')
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>|<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.;:]+|[\s,;:]+$/g, '')
    .replace(/\(\s*\)/g, '')
    .trim();
}

/** Sens d'un mot dans le wikitexte d'une page du Wiktionnaire français, pour la langue `lang` (code ISO 639-1). Pur. */
export function parseFrWiktionary(wikitext: string, lang: string): WordSense[] {
  const lines = wikitext.split('\n');
  const groups: WordSense[] = [];
  let inLang = false;
  let cur: WordSense | null = null;
  for (const line of lines) {
    const l2 = /^==\s*\{\{langue\|([^}|]+)\}\}\s*==\s*$/.exec(line);
    if (l2) { inLang = (l2[1] ?? '').trim() === lang; cur = null; continue; }
    if (!inLang) continue;
    const l3 = /^===\s*\{\{S\|([^}|]+)(?:\|[^}]*)?\}\}\s*===\s*$/.exec(line);
    if (l3) {
      const pos = (l3[1] ?? '').trim();
      // Sections de sens seulement (pas « étymologie », « traductions », « prononciation »…).
      cur = /^(nom|verbe|adjectif|adverbe|pronom|préposition|conjonction|interjection|article|locution|nom propre|prénom|particule)/i.test(pos)
        ? { pos: pos.charAt(0).toUpperCase() + pos.slice(1), senses: [] }
        : null;
      if (cur) groups.push(cur);
      continue;
    }
    // Autre titre : « ==== Traductions ==== » et suivants ferment la section de sens, « == … == » ferme la langue.
    if (line.startsWith('==')) { cur = null; if (/^==[^=]/.test(line)) inLang = false; continue; }
    if (cur && /^#(?![*:#])/.test(line) && cur.senses.length < MAX_SENSES) {
      const text = stripWikitext(line.replace(/^#\s*/, ''));
      if (text) cur.senses.push(text);
    }
  }
  return groups.filter((g) => g.senses.length);
}

interface RestDefinition { definition?: string }
interface RestGroup { partOfSpeech?: string; definitions?: RestDefinition[] }

/** Sens donnés par l'API REST du Wiktionnaire anglais (`/page/definition/{mot}`) pour la langue `lang`. Pur. */
export function parseEnRest(json: unknown, lang: string): WordSense[] {
  const byLang = (json && typeof json === 'object' ? (json as Record<string, RestGroup[]>)[lang] : undefined) ?? [];
  const out: WordSense[] = [];
  for (const g of Array.isArray(byLang) ? byLang : []) {
    const senses = (g.definitions ?? [])
      .map((d) => stripWikitext((d.definition ?? '').replace(/<[^>]+>/g, '')))
      .filter(Boolean)
      .slice(0, MAX_SENSES);
    if (senses.length) out.push({ pos: g.partOfSpeech ?? '', senses });
  }
  return out;
}

type Cache = Record<string, { at: number; e: WordEntry | null }>;
const memory = new Map<string, Promise<WordEntry | null>>();

function readCache(): Cache {
  try {
    const raw = globalThis.localStorage?.getItem(CACHE_KEY);
    const obj: unknown = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === 'object' ? (obj as Cache) : {};
  } catch { return {}; }
}

function writeCache(key: string, e: WordEntry | null): void {
  try {
    const c = readCache();
    c[key] = { at: Date.now(), e };
    const keys = Object.keys(c);
    // 400 mots au plus : les plus anciens partent.
    if (keys.length > 400) keys.sort((a, b) => (c[a]?.at ?? 0) - (c[b]?.at ?? 0)).slice(0, keys.length - 400).forEach((k) => delete c[k]);
    globalThis.localStorage?.setItem(CACHE_KEY, JSON.stringify(c));
  } catch { /* stockage plein : on redemandera */ }
}

async function fetchFr(word: string, lang: string, signal?: AbortSignal): Promise<WordSense[] | null> {
  const url = `https://fr.wiktionary.org/w/api.php?action=parse&format=json&formatversion=2&prop=wikitext&redirects=1&origin=*&page=${encodeURIComponent(word)}`;
  const r = await netFetch(url, { signal });
  if (!r.ok) return null;
  const j = (await r.json()) as { parse?: { wikitext?: string } };
  return j.parse?.wikitext ? parseFrWiktionary(j.parse.wikitext, lang) : null;
}

async function fetchEn(word: string, lang: string, signal?: AbortSignal): Promise<WordSense[] | null> {
  const r = await netFetch(`https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`, { signal });
  if (!r.ok) return null;
  return parseEnRest(await r.json(), lang);
}

/**
 * Sens du mot `raw` (langue `lang`, ISO 639-1) expliqués dans la langue d'interface `ui`. Essaie le mot tel quel, puis en
 * minuscules. null si le Wiktionnaire ne le connaît pas.
 */
export function lookupWord(raw: string, lang: string, ui: string, signal?: AbortSignal): Promise<WordEntry | null> {
  const word = lookupForm(raw);
  if (!word || !plainWord(word)) return Promise.resolve(null);
  const site = ui === 'fr' ? 'fr' : 'en';
  const key = `${site}|${lang}|${word}`;
  const hit = memory.get(key);
  if (hit) return hit;
  const stored = readCache()[key];
  if (stored && Date.now() - stored.at < TTL) return Promise.resolve(stored.e);
  const p = (async () => {
    const forms = word === word.toLowerCase() ? [word] : [word, word.toLowerCase()];
    for (const f of forms) {
      const groups = await (site === 'fr' ? fetchFr(f, lang, signal) : fetchEn(f, lang, signal));
      if (groups && groups.length) {
        const e: WordEntry = { word: f, lang, groups, url: `https://${site}.wiktionary.org/wiki/${encodeURIComponent(f)}` };
        writeCache(key, e);
        return e;
      }
    }
    writeCache(key, null);
    return null;
  })();
  memory.set(key, p);
  p.catch(() => memory.delete(key)); // panne réseau : pas gardée
  return p;
}

/** Sens à montrer (bulle, carnet) : deux par nature de mot, quatre au plus. Pur. */
export function sensesLines(e: WordEntry | null): string[] {
  if (!e) return [];
  return e.groups.flatMap((g) => g.senses.slice(0, 2).map((s) => (g.pos ? `${g.pos} · ${s}` : s))).slice(0, 4);
}
