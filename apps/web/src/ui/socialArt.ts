import { tmdb } from '../data/lt';

const KEY = 'laststream.socialArt.v1';
const MAX_ENTRIES = 300;
const PATH = /^\/[\w-]+\.(?:jpe?g|png|webp)$/i;

interface Art { poster: string; backdrop: string }

const mem = new Map<string, Art>();
const pending = new Map<string, Promise<Art>>();
const failed = new Set<string>();
let loaded = false;

const kindOf = (t: string) => (t === 'series' || t === 'tv' ? 'tv' : 'movie');
const keyOf = (type: string, id: number | string) => kindOf(type) + ':' + id;
const pathOf = (p: unknown) => (typeof p === 'string' && PATH.test(p) ? p : '');

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw)) {
        if (v && typeof v === 'object') mem.set(k, { poster: pathOf((v as Art).poster), backdrop: pathOf((v as Art).backdrop) });
      }
    }
  } catch {}
}

function save() {
  try {
    const entries = [...mem.entries()].slice(-MAX_ENTRIES);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {}
}

export function cachedArt(type: string, tmdbId: number | string) {
  load();
  return mem.get(keyOf(type, tmdbId)) || null;
}

export function resolveArt(type: string, tmdbId: number | string): Promise<Art> {
  const id = Number(tmdbId);
  const none = { poster: '', backdrop: '' };
  if (!Number.isInteger(id) || id <= 0) return Promise.resolve(none);
  const k = keyOf(type, id);
  const hit = cachedArt(type, id);
  if (hit) return Promise.resolve(hit);
  if (failed.has(k)) return Promise.resolve(none);
  if (pending.has(k)) return pending.get(k) as Promise<Art>;
  const p = Promise.resolve()
    .then(() => tmdb(kindOf(type) + '/' + id))
    .then((raw) => {
      const art = { poster: pathOf(raw && raw.poster_path), backdrop: pathOf(raw && raw.backdrop_path) };
      if (art.poster || art.backdrop) {
        mem.set(k, art);
        save();
      } else {
        failed.add(k);
      }
      return art;
    })
    .catch(() => {
      failed.add(k);
      return none;
    })
    .finally(() => { pending.delete(k); });
  pending.set(k, p);
  return p;
}

export function resetArt() {
  mem.clear();
  pending.clear();
  failed.clear();
  loaded = false;
  try { localStorage.removeItem(KEY); } catch {}
}
