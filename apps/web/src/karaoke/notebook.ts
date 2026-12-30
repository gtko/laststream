import { val as v } from './num';

export type Grade = 0 | 1 | 2 | 3;

export interface Srs {
  due: number;
  interval: number;
  ease: number;
  reps: number;
  lapses: number;
}

export interface WordCard extends Srs {
  id: string;
  word: string;
  lang: string;
  sentence: string;
  sentenceTr: string;
  senses: string[];
  title: string;
  mediaKey: string;
  time: number;
  clip?: Int16Array;
  added: number;
}

export const CLIP_RATE = 16000;
const DAY = 86400e3;
const LEARN_STEPS = [1, 10];
const FIRST_STEP = 1;

export function newSrs(now: number): Srs {
  return { due: now, interval: 0, ease: 2.5, reps: 0, lapses: 0 };
}

export function schedule(s: Srs, grade: Grade, now: number): Srs {
  let { interval, ease, reps, lapses } = s;
  if (grade === 0) {
    lapses += interval > 0 ? 1 : 0;
    ease = Math.max(1.3, ease - (interval > 0 ? 0.2 : 0));
    return { due: now + FIRST_STEP * 60e3, interval: 0, ease, reps: 0, lapses };
  }
  if (interval === 0) {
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

export function dueCards<T extends Srs>(cards: readonly T[], now: number): T[] {
  return cards.filter((c) => c.due <= now).sort((a, b) => a.due - b.due);
}

const cardId = (word: string, lang: string): string => `${lang}|${word.toLowerCase()}`;

export function toInt16(x: Float32Array): Int16Array {
  const out = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(v(x, i) * 32767)));
  return out;
}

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

export async function addWord(c: Omit<WordCard, keyof Srs | 'id' | 'added'>, now = Date.now()): Promise<WordCard> {
  const id = cardId(c.word, c.lang);
  const old = await getCard(id).catch(() => undefined);
  const card: WordCard = old
    ? { ...old, ...c, word: old.word, clip: c.clip ?? old.clip, senses: c.senses.length ? c.senses : old.senses }
    : { ...c, ...newSrs(now), id, added: now };
  await putCard(card);
  return card;
}
