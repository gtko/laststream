import type { Cue } from '../player/subs';
import type { AudioReader } from './audio';
import { loadModelFiles, MODEL_SOURCE } from './model';
import { cueWords } from './words';
import type { WorkerReply, WorkerRequest } from './worker';
import { val as v } from './num';

export type CueTimes = Float32Array;

export interface KaraokeOptions {
  cues: readonly Cue[];
  openAudio: () => Promise<AudioReader>;
  toVideo: (cueTime: number) => number;
  onChange?: () => void;
  onProgress?: (loaded: number, total: number) => void;
}

type KaraokeState = 'idle' | 'model' | 'working' | 'ready' | 'approx';

export interface Karaoke {
  update(time: number): void;
  times(index: number): CueTimes | null;
  precise(index: number): boolean;
  state(): KaraokeState;
  stats(): { chunks: number; ms: number; audio: number };
  dispose(): void;
}

interface Chunk {
  first: number;
  last: number;
  done: boolean;
}

const MAX_SPAN = 20;
const MAX_GAP = 3;
const PAD = 0.4;
const AHEAD = 90;

export function chunksOf(cues: readonly Pick<Cue, 'start' | 'end'>[]): Array<{ first: number; last: number }> {
  const out: Array<{ first: number; last: number }> = [];
  let cur: { first: number; last: number } | null = null;
  cues.forEach((cue, i) => {
    const lastEnd = cur ? cues[cur.last]?.end ?? -Infinity : -Infinity;
    const firstStart = cur ? cues[cur.first]?.start ?? Infinity : Infinity;
    if (cur && cue.start - lastEnd <= MAX_GAP && cue.end - firstStart <= MAX_SPAN) cur.last = i;
    else { cur = { first: i, last: i }; out.push(cur); }
  });
  return out;
}

export function cuesHash(cues: readonly Cue[]): string {
  let h = 0x811c9dc5;
  for (const c of cues) {
    const s = Math.round(c.start * 100) + '|' + c.text;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  }
  return (h >>> 0).toString(36) + '-' + cues.length;
}

export function syllableTimes(words: readonly string[], start: number, end: number): CueTimes {
  const syl = (w: string): number => Math.max(1, (w.toLowerCase().match(/[aeiouyàâäéèêëîïôöûùüœ]+/g) ?? []).length) + 0.5;
  const weights = words.map(syl);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const a = start + Math.min(0.25, (end - start) * 0.1);
  const b = end - Math.min(0.35, (end - start) * 0.12);
  const out = new Float32Array(words.length * 2);
  let acc = 0;
  weights.forEach((weight, i) => {
    out[2 * i] = a + ((b - a) * acc) / total;
    acc += weight;
    out[2 * i + 1] = a + ((b - a) * acc) / total;
  });
  return out;
}

const DB = 'laststream-karaoke';
const STORE = 'times';

function db(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

async function loadSaved(key: string): Promise<Record<number, number[]> | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((resolve) => {
    const r = d.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => resolve((r.result as Record<number, number[]> | undefined) ?? null);
    r.onerror = () => resolve(null);
  });
}

async function save(key: string, value: Record<number, number[]>): Promise<void> {
  const d = await db();
  if (!d) return;
  d.transaction(STORE, 'readwrite').objectStore(STORE).put(value, key);
}

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (t: { times: Float32Array; ms: number }) => void; reject: (e: Error) => void }>();
const progressListeners = new Set<(loaded: number, total: number) => void>();

function getWorker(): Worker {
  if (!worker) {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker = w;
    w.onmessage = (e: MessageEvent<WorkerReply>) => {
      const m = e.data;
      if (m.type === 'ready') return;
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.type === 'done') p.resolve({ times: m.times, ms: m.ms });
      else p.reject(new Error(m.error));
    };
    loadModelFiles(MODEL_SOURCE, (loaded, total) => { for (const l of progressListeners) l(loaded, total); }).then(
      ({ model, tokens }) => w.postMessage({ type: 'prepare', model, tokens } satisfies WorkerRequest, [model.buffer]),
      (err: unknown) => {
        w.postMessage({ type: 'prepare', error: err instanceof Error ? err.message : String(err) } satisfies WorkerRequest);
        if (worker === w) worker = null;
      },
    );
  }
  return worker;
}

function alignInWorker(pcm: Float32Array, rate: number, words: string[]): Promise<{ times: Float32Array; ms: number }> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ type: 'align', id, pcm, rate, words } satisfies WorkerRequest, [pcm.buffer]);
  });
}

export function speechInWorker(pcm: Float32Array, rate: number): Promise<Float32Array> {
  const id = ++seq;
  return new Promise<{ times: Float32Array; ms: number }>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ type: 'speech', id, pcm, rate } satisfies WorkerRequest, [pcm.buffer]);
  }).then((r) => r.times);
}

export function createKaraoke(opts: KaraokeOptions): Karaoke {
  const cues = opts.cues;
  const words = cues.map((c) => cueWords(c.text));
  const chunks: Chunk[] = chunksOf(cues).map((c) => ({ ...c, done: false }));
  const chunkOf = new Int32Array(cues.length);
  chunks.forEach((ch, k) => { for (let i = ch.first; i <= ch.last; i++) chunkOf[i] = k; });
  const result = new Map<number, CueTimes>();
  let state: KaraokeState = 'idle';
  let reader: AudioReader | null = null;
  let readerFailed = false;
  let busy = false;
  let disposed = false;
  let now = 0;
  let key = '';
  let saved: Record<number, number[]> = {};
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const stat = { chunks: 0, ms: 0, audio: 0 };
  const abort = new AbortController();
  const onProgress = (l: number, t: number): void => { if (state === 'idle' || state === 'model') { state = 'model'; opts.onProgress?.(l, t); } };
  progressListeners.add(onProgress);

  const wordsOf = (i: number): readonly string[] => words[i] ?? [];
  const startOf = (i: number): number => opts.toVideo(cues[i]?.start ?? 0);
  const endOf = (i: number): number => opts.toVideo(cues[i]?.end ?? 0);
  const approx = (i: number): CueTimes => syllableTimes(wordsOf(i), startOf(i), endOf(i));

  function store(): void {
    if (!key) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { void save(key, saved); }, 2000);
  }

  async function ensureReader(): Promise<AudioReader | null> {
    if (reader || readerFailed) return reader;
    try {
      reader = await opts.openAudio();
      key = reader.size + '|' + cuesHash(cues);
      const prev = await loadSaved(key);
      if (prev) {
        saved = prev;
        for (const [i, arr] of Object.entries(prev)) result.set(Number(i), Float32Array.from(arr));
        for (const ch of chunks) if (result.has(ch.first)) ch.done = true;
        opts.onChange?.();
      }
    } catch {
      readerFailed = true;
      state = 'approx';
      opts.onChange?.();
    }
    return reader;
  }

  async function runChunk(ch: Chunk): Promise<void> {
    const r = await ensureReader();
    if (!r || disposed) return;
    const t0 = startOf(ch.first) - PAD;
    const t1 = endOf(ch.last) + PAD;
    const from = Math.max(0, t0);
    const { data, rate } = await r.read(from + r.startTime, t1 + r.startTime, abort.signal);
    if (disposed) return;
    const list: string[] = [];
    const owner: number[] = [];
    for (let i = ch.first; i <= ch.last; i++) for (const w of wordsOf(i)) { list.push(w); owner.push(i); }
    if (data.length < rate * 0.3 || !list.length) { ch.done = true; return; }
    if (state !== 'model') state = 'working';
    const { times, ms } = await alignInWorker(new Float32Array(data), rate, list);
    if (disposed) return;
    stat.chunks += 1;
    stat.ms += ms;
    stat.audio += data.length / rate;
    state = 'ready';
    let k = 0;
    for (let i = ch.first; i <= ch.last; i++) {
      const n = wordsOf(i).length;
      const out = new Float32Array(n * 2);
      for (let j = 0; j < n; j++, k++) { out[2 * j] = from + v(times, 2 * k); out[2 * j + 1] = from + v(times, 2 * k + 1); }
      result.set(i, out);
      saved[i] = Array.from(out, (v) => Math.round(v * 1000) / 1000);
    }
    ch.done = true;
    store();
    opts.onChange?.();
  }

  function next(): Chunk | null {
    let best: Chunk | null = null;
    for (const ch of chunks) {
      if (ch.done) continue;
      const a = startOf(ch.first);
      const b = endOf(ch.last);
      if (b < now - 2 || a > now + AHEAD) continue;
      if (!best || a < startOf(best.first)) best = ch;
    }
    return best;
  }

  async function pump(): Promise<void> {
    if (busy || disposed || readerFailed) return;
    const ch = next();
    if (!ch) return;
    busy = true;
    try {
      await runChunk(ch);
    } catch {
      ch.done = true;
    } finally {
      busy = false;
    }
    if (!disposed) void pump();
  }

  return {
    update(time) {
      now = time;
      void pump();
    },
    times(i) {
      if (i < 0 || i >= cues.length) return null;
      const t = result.get(i);
      if (t) return t;
      return state === 'approx' || chunks[chunkOf[i] ?? -1]?.done ? approx(i) : null;
    },
    precise: (i) => result.has(i),
    state: () => state,
    stats: () => ({ ...stat }),
    dispose() {
      disposed = true;
      abort.abort();
      progressListeners.delete(onProgress);
      if (saveTimer) { clearTimeout(saveTimer); void save(key, saved); }
      reader?.close();
    },
  };
}
