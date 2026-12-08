/*
 * Carnet de mots et révisions espacées (LAST-1729) : chaque mot touché dans un sous-titre est gardé avec sa réplique,
 * ses sens, le film et l'extrait sonore de la réplique (16 kHz, 16 bits, quelques secondes), pour réviser en réentendant
 * la vraie voix du film. Planification façon Anki (SM-2 simplifié, fonction pure `schedule`). Tout reste sur l'appareil
 * (IndexedDB « laststream-mots »).
 */

import { val as v } from './num';

export type Grade = 0 | 1 | 2 | 3; // à revoir, difficile, bien, facile

export interface Srs {
  /** Prochaine révision (ms). */
  due: number;
  /** Intervalle en jours (0 : en apprentissage). */
  interval: number;
  /** Facilité (2,5 au départ, 1,3 au moins). */
  ease: number;
  reps: number;
  lapses: number;
}

export interface WordCard extends Srs {
  id: string;
  word: string;
  /** Langue du mot (ISO 639-1). */
  lang: string;
  /** Réplique où le mot a été touché, et sa traduction si le double sous-titre l'affichait. */
  sentence: string;
  sentenceTr: string;
  /** Sens retenus (déjà mis en forme), vide si le dictionnaire n'a rien donné. */
  senses: string[];
  /** Film ou épisode, et instant de la réplique (s) pour y revenir. */
  title: string;
  mediaKey: string;
  time: number;
  /** Extrait sonore : PCM 16 bits mono, 16 kHz (absent si le son n'était pas lisible). */
  clip?: Int16Array;
  added: number;
}

export const CLIP_RATE = 16000;
const DAY = 86400e3;
/** Délais d'apprentissage (minutes) avant de passer en révision par jours. */
const LEARN_STEPS = [1, 10];
const FIRST_STEP = 1;

export function newSrs(now: number): Srs {
  return { due: now, interval: 0, ease: 2.5, reps: 0, lapses: 0 };
}

/** Prochaine échéance après une réponse. Pur. */
export function schedule(s: Srs, grade: Grade, now: number): Srs {
  let { interval, ease, reps, lapses } = s;
  if (grade === 0) {
    // Oublié : retour en apprentissage, facilité baissée.
    lapses += interval > 0 ? 1 : 0;
    ease = Math.max(1.3, ease - (interval > 0 ? 0.2 : 0));
    return { due: now + FIRST_STEP * 60e3, interval: 0, ease, reps: 0, lapses };
  }
  if (interval === 0) {
    // En apprentissage : « difficile » refait la deuxième étape, « bien » passe à 1 jour après deux réussites, « facile » à 4 jours.
    if (grade === 3) return { due: now + 4 * DAY, interval: 4, ease: ease + 0.15, reps: reps + 1, lapses };
    if (grade === 2 && reps >= 1) return { due: now + DAY, interval: 1, ease, reps: reps + 1, lapses };
    const step = LEARN_STEPS[Math.min(reps + (grade === 2 ? 1 : 0), LEARN_STEPS.length - 1)] ?? FIRST_STEP;
    return { due: now + step * 60e3, interval: 0, ease, reps: grade === 2 ? reps + 1 : reps, lapses };
  }
  if (grade === 1) {
    ease = Math.max(1.3, ease - 0.15);
    interval = Math.max(interval + 1, Math.round(interval * 1.2));
  } else if (grade === 2) {
    interval = Math.max(interval + 1, Math.round(interval * ease));
  } else {
    ease += 0.15;
    interval = Math.max(interval + 1, Math.round(interval * ease * 1.3));
  }
  return { due: now + interval * DAY, interval, ease, reps: reps + 1, lapses };
}

/** Cartes à revoir maintenant, les plus en retard d'abord. Pur. */
export function dueCards<T extends Srs>(cards: readonly T[], now: number): T[] {
  return cards.filter((c) => c.due <= now).sort((a, b) => a.due - b.due);
}

/** Identifiant d'un mot du carnet : même mot dans la même langue = même carte. */
const cardId = (word: string, lang: string): string => `${lang}|${word.toLowerCase()}`;

/** PCM flottant (16 kHz) en 16 bits. Pur. */
export function toInt16(x: Float32Array): Int16Array {
  const out = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(v(x, i) * 32767)));
  return out;
}

// --- Stockage ---

const DB = 'laststream-mots';
const STORE = 'cards';
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id' }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbp.catch(() => { dbp = null; });
  }
  return dbp;
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const r = run(d.transaction(STORE, mode).objectStore(STORE));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export const listCards = (): Promise<WordCard[]> => tx('readonly', (s) => s.getAll() as IDBRequest<WordCard[]>);
const getCard = (id: string): Promise<WordCard | undefined> => tx('readonly', (s) => s.get(id) as IDBRequest<WordCard | undefined>);
export const putCard = (c: WordCard): Promise<IDBValidKey> => tx('readwrite', (s) => s.put(c));
export const deleteCard = (id: string): Promise<undefined> => tx('readwrite', (s) => s.delete(id));

/** Ajoute un mot (ou met à jour sa réplique s'il y est déjà, sans toucher à ses révisions). */
export async function addWord(c: Omit<WordCard, keyof Srs | 'id' | 'added'>, now = Date.now()): Promise<WordCard> {
  const id = cardId(c.word, c.lang);
  const old = await getCard(id).catch(() => undefined);
  const card: WordCard = old
    ? { ...old, ...c, word: old.word, clip: c.clip ?? old.clip, senses: c.senses.length ? c.senses : old.senses }
    : { ...c, ...newSrs(now), id, added: now };
  await putCard(card);
  return card;
}
