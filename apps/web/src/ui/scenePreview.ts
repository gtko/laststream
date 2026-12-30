import type { SourceView } from '../sources/info';
import type { LoadedSources, SourceRequest } from '../sources/load';
import type { Lang } from '../data/stream';
import { matchesLanguage } from '../data/sources';
import { t } from '../i18n';
import { implausibleDuration } from '../player/durationCheck';

export const previewDeps = {
  load: async (req: SourceRequest): Promise<LoadedSources> => (await import('../sources/load')).loadSources(req),
  poll: async (req: SourceRequest, cur: LoadedSources): Promise<LoadedSources> => (await import('../sources/load')).pollSources(req, cur),
  readable: async (views: SourceView[]): Promise<SourceView[]> => {
    const [{ withWebPlayback }, { browserCaps }] = await Promise.all([import('../sources/info'), import('../player/caps')]);
    return withWebPlayback(views, browserCaps());
  },
  lang: async (): Promise<Lang> => {
    const [{ sourceLangFor }, { getLangPrefs }] = await Promise.all([import('../sources/load'), import('../data/langPrefs')]);
    return sourceLangFor(getLangPrefs());
  },
  link: async (view: SourceView, signal: AbortSignal): Promise<string> => (await import('../player/sessionPlay')).resolveMedia(view, signal).then((m) => m.url),
  locate: async (q: LocateIn): Promise<number | null> =>
    (await import('../player/sceneInCopy')).sceneInCopy({ view: q.view, url: q.url, imdb: q.find.imdb, scene: q.find, signal: q.signal, near: q.near ?? null }),
};

export interface LocateIn {
  view: SourceView;
  url: string;
  find: SceneFind;
  signal: AbortSignal;
  near?: number | null;
}

export interface SceneFind {
  imdb: string;
  lines: string[];
  before: number;
  after: number;
}

const POLL_TRIES = 4;
const POLL_EVERY_MS = 2000;
const LIGHT_MAX_BYTES = 8 * 1024 ** 3;

type Readable = SourceView & { web?: string };

const isHevcOrAv1 = (v: SourceView): boolean => /hevc|x265|h\.?265|av1/i.test(v.codec + ' ' + v.filename);
const size = (v: SourceView): number => (v.sizeBytes > 0 ? v.sizeBytes : Number.MAX_SAFE_INTEGER);

export function pickLightSource(views: readonly Readable[], lang?: Lang): Readable | null {
  return rankLightSources(views, lang)[0] ?? null;
}

function byKeys<T>(key: (v: T) => number[]): (a: T, b: T) => number {
  return (a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return (ka[i] as number) - (kb[i] as number);
    return 0;
  };
}

function langRank(v: SourceView, lang: Lang | undefined): number {
  const info = v.info;
  if (!lang || !info) return lang ? 2 : 0;
  if (info.languageFallback !== true && info.languages.includes(lang)) return 0;
  return matchesLanguage(info, lang) ? 1 : 2;
}

function rankLightSources(views: readonly Readable[], lang?: Lang): Readable[] {
  const ready = views.filter((v) => v.playable && v.status !== 'uncached');
  const light = ready.filter((v) => v.web !== 'convert' && !isHevcOrAv1(v));
  light.sort(byKeys((v) => [
    v.web === 'direct' ? 0 : 1,
    v.resolution === '1080p' ? (v.sizeBytes > 0 && v.sizeBytes <= LIGHT_MAX_BYTES ? 0 : 1) : v.resolution === '720p' ? 2 : 3,
    size(v),
  ]));
  const rest = ready.filter((v) => !light.includes(v));
  rest.sort(byKeys((v) => [v.web === 'convert' ? 1 : 0, isHevcOrAv1(v) ? 1 : 0, size(v)]));
  return [...light, ...rest].sort(byKeys((v) => [langRank(v, lang)]));
}

let lastGood: { key: string; url: string; start: number; stop: number; at: number } | null = null;

export function resetPreviewCache(): void { lastGood = null; }

const MAX_TRIES = 4;
const SOUND_CHECK_AFTER_S = 1.5;

function hasDecodedAudio(v: HTMLVideoElement): boolean | null {
  const m = v as HTMLVideoElement & { webkitAudioDecodedByteCount?: number; mozHasAudio?: boolean; audioTracks?: { length: number } };
  if (typeof m.webkitAudioDecodedByteCount === 'number') return m.webkitAudioDecodedByteCount > 0;
  if (typeof m.mozHasAudio === 'boolean') return m.mozHasAudio;
  if (m.audioTracks && typeof m.audioTracks.length === 'number') return m.audioTracks.length > 0;
  return null;
}

export interface PreviewOptions {
  request: SourceRequest;
  start: number | null;
  stop: number | null;
  find?: SceneFind;
  muted?: boolean;
  hold?: boolean;
  onReady?(): void;
  onLocated?(at: number): void;
  onPlaying(): void;
  onEnd(): void;
  onFail(message: string): void;
}

export interface PreviewHandle {
  stop(): void;
  release(): void;
  position(): number | null;
  video(): HTMLVideoElement | null;
}

const sleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  const id = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(id); resolve(); }, { once: true });
});

async function findSources(req: SourceRequest, signal: AbortSignal): Promise<SourceView[]> {
  const [first, lang] = await Promise.all([previewDeps.load(req), previewDeps.lang().catch(() => undefined)]);
  let loaded = first;
  for (let i = 0; ; i++) {
    const picks = rankLightSources(await previewDeps.readable(loaded.views), lang);
    if (picks.length || !loaded.pending.length || i >= POLL_TRIES || signal.aborted) return picks;
    await sleep(POLL_EVERY_MS, signal);
    loaded = await previewDeps.poll(req, loaded);
  }
}

type CopyResult = 'ok' | 'error' | 'silent' | 'bogus';
type Failure = 'link' | 'error' | 'silent' | 'notfound' | 'bogus';
interface Window { start: number; stop: number; at: number }

interface Run {
  o: PreviewOptions;
  signal: AbortSignal;
  tryCopy(url: string, w: Window): Promise<CopyResult>;
  retime(w: Window): void;
  discard(): void;
  fail(msg: string): void;
}

const cacheKey = (o: PreviewOptions): string => o.request.key + '#' + String(o.start);

function failMessage(last: Failure): string {
  if (last === 'notfound') return t('Réplique introuvable, même dans les copies disponibles : tu peux lancer le film depuis le début.');
  if (last === 'bogus') return t('Les copies disponibles ne sont pas le film : lance la scène en plein écran.');
  if (last === 'silent') return t('Cette scène serait sans son ici : lance-la en plein écran.');
  if (last === 'error') return t('Cette copie ne se lit pas ici : lance la scène en plein écran.');
  return t('Le lien de la source n’a pas pu être préparé : lance la scène en plein écran.');
}

async function tryLastGood(r: Run): Promise<boolean> {
  const good = lastGood && lastGood.key === cacheKey(r.o) ? lastGood : null;
  if (!good) return false;
  if (r.o.start === null) r.o.onLocated?.(good.at);
  const res = await r.tryCopy(good.url, good);
  if (r.signal.aborted || res === 'ok') return true;
  r.discard();
  lastGood = null;
  return false;
}

async function windowIn(r: Run, view: SourceView, url: string): Promise<Window | null> {
  const { o } = r;
  if (o.start !== null && o.stop !== null) return { start: o.start, stop: o.stop, at: o.start + (o.find?.before ?? 0) };
  if (!o.find) return null;
  const at = await previewDeps.locate({ view, url, find: o.find, signal: r.signal }).catch(() => null);
  if (at === null || r.signal.aborted) return null;
  o.onLocated?.(at);
  return { start: Math.max(0, Math.round(at - o.find.before)), stop: Math.round(at + o.find.after), at };
}

const RECAL_MIN_SHIFT = 2;

async function recalibrate(r: Run, view: SourceView, url: string, w: Window): Promise<void> {
  const { o } = r;
  if (o.start === null || !o.find) return;
  const at = await previewDeps.locate({ view, url, find: o.find, signal: r.signal, near: w.at }).catch(() => null);
  if (at === null || r.signal.aborted || Math.abs(at - w.at) < RECAL_MIN_SHIFT) return;
  const next = { start: Math.max(0, Math.round(at - o.find.before)), stop: Math.round(at + o.find.after), at };
  if (lastGood && lastGood.url === url) lastGood = { ...lastGood, ...next };
  r.retime(next);
}

async function playFirstCopy(r: Run, views: readonly SourceView[]): Promise<Failure | null> {
  let last: Failure = 'link';
  for (const view of views.slice(0, MAX_TRIES)) {
    const url = await previewDeps.link(view, r.signal).catch(() => '');
    if (r.signal.aborted) return null;
    if (!url) { last = 'link'; continue; }
    const w = await windowIn(r, view, url);
    if (r.signal.aborted) return null;
    if (!w) { last = 'notfound'; continue; }
    const res = await r.tryCopy(url, w);
    if (r.signal.aborted) return null;
    if (res === 'ok') {
      lastGood = { key: cacheKey(r.o), url, ...w };
      void recalibrate(r, view, url, w);
      return null;
    }
    last = res;
    r.discard();
  }
  return last;
}

async function runPreview(r: Run): Promise<void> {
  if (await tryLastGood(r)) return;
  const views = await findSources(r.o.request, r.signal).catch(() => [] as SourceView[]);
  if (r.signal.aborted) return;
  if (!views.length) { r.fail(t('Aucune copie prête pour ce film pour l’instant.')); return; }
  const last = await playFirstCopy(r, views);
  if (last) r.fail(failMessage(last));
}

export function startScenePreview(host: HTMLElement, o: PreviewOptions): PreviewHandle {
  const ctl = new AbortController();
  let video: HTMLVideoElement | null = null;
  let ended = false;
  let started = false;
  let holding = !!o.hold;
  let waiting: HTMLVideoElement | null = null;
  let cur = { start: o.start ?? 0, stop: o.stop ?? 0 };
  const fail = (msg: string): void => { if (!ctl.signal.aborted) o.onFail(msg); };
  const drop = (v: HTMLVideoElement): void => { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); };
  const go = (v: HTMLVideoElement): void => {
    v.muted = !!o.muted;
    v.play().catch(() => { v.muted = true; return v.play(); }).catch(() => undefined);
    if (!started) { started = true; o.onPlaying(); }
  };
  const heldReady = (v: HTMLVideoElement): void => {
    v.currentTime = cur.start;
    if (holding) { v.pause(); waiting = v; o.onReady?.(); } else go(v);
  };

  const tryCopy = (url: string, { start, stop }: Window): Promise<CopyResult> => new Promise((resolve) => {
    cur = { start, stop };
    const v = document.createElement('video');
    const prev = video;
    video = v;
    v.className = 'sc-ov-video';
    v.playsInline = true;
    v.preload = 'auto';
    const held = holding;
    if (o.muted || held) v.muted = true;
    v.src = url;
    let settled = false;
    let bogus = false;
    const settle = (r: CopyResult): void => {
      if (settled) return;
      settled = true;
      if (r === 'ok' && held) heldReady(v);
      resolve(r);
    };
    v.addEventListener('loadedmetadata', () => {
      if (implausibleDuration({ duration: v.duration, type: 'movie', needAt: stop })) { bogus = true; v.pause(); settle('bogus'); return; }
      v.currentTime = start;
    }, { once: true });
    v.addEventListener('playing', () => {
      if (bogus) return;
      if (prev && prev !== v) { drop(prev); }
      if (!started && !held) { started = true; o.onPlaying(); }
    }, { once: true });
    v.addEventListener('timeupdate', () => {
      if (!ended && v.currentTime >= cur.stop && (!held || started)) { ended = true; v.pause(); o.onEnd(); }
      if (!settled && v.currentTime >= cur.start + SOUND_CHECK_AFTER_S) settle(!o.muted && hasDecodedAudio(v) === false ? 'silent' : 'ok');
    });
    v.addEventListener('error', () => { if (settled) { if (!ended) fail(t('Cette copie ne se lit pas ici : lance la scène en plein écran.')); } else settle('error'); }, { once: true });
    host.prepend(v);
    v.play().catch(() => { v.muted = true; return v.play(); }).catch(() => undefined);
  });

  const retime = (w: Window): void => {
    const v = video;
    const playedFor = v ? v.currentTime - cur.start : 0;
    cur = { start: w.start, stop: w.stop };
    if (v && !ended && playedFor < 15) v.currentTime = w.start;
  };

  void runPreview({ o, signal: ctl.signal, tryCopy, retime, fail, discard: () => { if (video) { drop(video); video = null; } } });
  return {
    release() {
      holding = false;
      const v = waiting;
      waiting = null;
      if (v && v === video && !ctl.signal.aborted) go(v);
    },
    stop() {
      ctl.abort();
      if (video) drop(video);
      video = null;
    },
    position: () => (video && started && video.currentTime >= cur.start - 1 ? video.currentTime : null),
    video: () => video,
  };
}
