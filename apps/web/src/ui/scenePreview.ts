/* Lecture d'une scène culte directement dans la fenêtre de la scène (#/scenes) : on cherche les sources du film, on prend
 * une copie 1080p légère que le navigateur lit sans conversion (à défaut n'importe quelle copie prête), on demande son lien (débrideur sur l'appareil, jamais de
 * relais serveur) et on la lit dans un <video> de la fenêtre, du début de la scène à sa fin, puis pause.
 * Aucune source lisible ici : l'appelant garde le bouton « Plein écran » (lecteur complet, toutes les sources). */
import type { SourceView } from '../sources/info';
import type { LoadedSources, SourceRequest } from '../sources/load';
import type { Lang } from '../data/stream';
import { matchesLanguage } from '../data/sources';
import { t } from '../i18n';
import { implausibleDuration } from '../player/durationCheck';

/** Dépendances (remplaçables dans les tests) : chargement des sources, lien lisible d'une source, capacités du navigateur. */
export const previewDeps = {
  load: async (req: SourceRequest): Promise<LoadedSources> => (await import('../sources/load')).loadSources(req),
  poll: async (req: SourceRequest, cur: LoadedSources): Promise<LoadedSources> => (await import('../sources/load')).pollSources(req, cur),
  // Capacités du <video> de la page, même dans l'app PC : la scène se lit ici dans un <video>, pas dans mpv. Sans elles, une copie
  // en AC-3 / DTS passait pour lisible et jouait l'image sans le son.
  readable: async (views: SourceView[]): Promise<SourceView[]> => {
    const [{ withWebPlayback }, { browserCaps }] = await Promise.all([import('../sources/info'), import('../player/caps')]);
    return withWebPlayback(views, browserCaps());
  },
  // Langue audio voulue par le profil (langue principale, VO, apprentissage) : celle du classement des sources du lecteur complet.
  lang: async (): Promise<Lang> => {
    const [{ sourceLangFor }, { getLangPrefs }] = await Promise.all([import('../sources/load'), import('../data/langPrefs')]);
    return sourceLangFor(getLangPrefs());
  },
  link: async (view: SourceView, signal: AbortSignal): Promise<string> => (await import('../player/sessionPlay')).resolveMedia(view, signal).then((m) => m.url),
  // Moment introuvable en ligne : la réplique est cherchée dans les sous-titres calés sur la copie choisie.
  // `near` : moment déjà connu (sous-titres en ligne), recalé sur cette copie (montage, 25 contre 24 images/s).
  locate: async (q: LocateIn): Promise<number | null> =>
    (await import('../player/sceneInCopy')).sceneInCopy({ view: q.view, url: q.url, imdb: q.find.imdb, scene: q.find, signal: q.signal, near: q.near ?? null }),
};

/** Recherche de la réplique dans une copie précise. */
export interface LocateIn {
  view: SourceView;
  url: string;
  find: SceneFind;
  signal: AbortSignal;
  near?: number | null;
}

/** Réplique à chercher dans la copie quand le moment de la scène est inconnu. */
export interface SceneFind {
  imdb: string;
  lines: string[];
  /** Secondes de la scène avant et après la réplique. */
  before: number;
  after: number;
}

/** Attente des sources encore en route (addons lents) avant d'abandonner. */
const POLL_TRIES = 4;
const POLL_EVERY_MS = 2000;
/** Taille au-delà de laquelle une copie 1080p n'est plus « légère » (≈ 2 h à 8 Mbit/s). */
const LIGHT_MAX_BYTES = 8 * 1024 ** 3;

type Readable = SourceView & { web?: string };

const isHevcOrAv1 = (v: SourceView): boolean => /hevc|x265|h\.?265|av1/i.test(v.codec + ' ' + v.filename);
const size = (v: SourceView): number => (v.sizeBytes > 0 ? v.sizeBytes : Number.MAX_SAFE_INTEGER);

/**
 * Copie à lire dans la fenêtre : lisible sans conversion (sinon de lecture inconnue), en cache chez le débrideur ou directe,
 * en 1080p de préférence (puis 720p, puis le reste), sans HEVC ni AV1, la plus légère d'abord. Null si rien ne convient.
 */
export function pickLightSource(views: readonly Readable[], lang?: Lang): Readable | null {
  return rankLightSources(views, lang)[0] ?? null;
}

/** Ordre lexicographique de deux clés de tri. */
function byKeys<T>(key: (v: T) => number[]): (a: T, b: T) => number {
  return (a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return (ka[i] as number) - (kb[i] as number);
    return 0;
  };
}

/**
 * Copies à essayer, de la meilleure à la moins bonne : d'abord les légères (voir `pickLightSource`), puis, demande de gregoire
 * (2026-12-12), toutes les autres copies prêtes que le plein écran lirait (lourdes, HEVC, son à convertir…) : le navigateur en lit
 * souvent une, et une copie illisible ou muette passe à la suivante. Seules les copies non prêtes chez le débrideur sont écartées.
 */
/**
 * Langue de la copie par rapport à celle du profil (demande de gregoire, 2026-12-12 : la scène dans la langue principale) :
 * 0 cette langue annoncée seule, 1 multi-audio, 2 autre langue ou inconnue. Le <video> lit la piste par défaut, d'où la
 * copie mono-langue d'abord.
 */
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
  // La langue passe avant la légèreté : une VF lourde plutôt qu'une VO légère (tri stable : légères d'abord à langue égale).
  return [...light, ...rest].sort(byKeys((v) => [langRank(v, lang)]));
}

/** Dernière copie lue avec succès (aperçu d'une carte puis fenêtre de la même scène : on repart d'elle, sans rechercher). */
let lastGood: { key: string; url: string; start: number; stop: number; at: number } | null = null;

/** Pour les tests : oublie la dernière copie lue. */
export function resetPreviewCache(): void { lastGood = null; }

/** Copies essayées au plus quand la précédente ne se lit pas ou n'a pas de son. */
const MAX_TRIES = 4;
/** Lecture écoulée avant de vérifier que le son est bien décodé (secondes). */
const SOUND_CHECK_AFTER_S = 1.5;

/**
 * Le navigateur décode-t-il une piste son ? Chromium (dont l'app PC) lit l'image d'une copie AC-3 / DTS sans le son, sans erreur :
 * seul le compteur d'octets audio décodés le trahit. Null si le navigateur ne permet pas de le savoir.
 */
function hasDecodedAudio(v: HTMLVideoElement): boolean | null {
  const m = v as HTMLVideoElement & { webkitAudioDecodedByteCount?: number; mozHasAudio?: boolean; audioTracks?: { length: number } };
  if (typeof m.webkitAudioDecodedByteCount === 'number') return m.webkitAudioDecodedByteCount > 0;
  if (typeof m.mozHasAudio === 'boolean') return m.mozHasAudio;
  if (m.audioTracks && typeof m.audioTracks.length === 'number') return m.audioTracks.length > 0;
  return null;
}

export interface PreviewOptions {
  request: SourceRequest;
  /** Début et fin de la scène (secondes du film) ; null : moment inconnu, cherché dans la copie (`find`). */
  start: number | null;
  stop: number | null;
  find?: SceneFind;
  /** Copie muette (aperçu d'une carte) : pas de vérification du son. */
  muted?: boolean;
  /**
   * Préparation d'avance (scènes suivantes de l'enchaînement) : la copie se lit en silence le temps de vérifier le son, puis
   * revient au début de la scène et attend `release()`. `onReady` signale qu'elle est prête ; `onPlaying` vient au `release()`.
   */
  hold?: boolean;
  onReady?(): void;
  /** Réplique retrouvée dans la copie (moment du film, secondes). */
  onLocated?(at: number): void;
  /** La lecture a démarré (pour masquer l'attente) / la scène est finie / aucune lecture possible ici. */
  onPlaying(): void;
  onEnd(): void;
  onFail(message: string): void;
}

export interface PreviewHandle {
  stop(): void;
  /** Lance une scène préparée avec `hold` (tout de suite si elle est prête, sinon dès qu'elle l'est). */
  release(): void;
  /** Position actuelle dans le film (secondes), ou null si rien ne joue encore. */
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

/** Issue d'une copie essayée. */
/** `bogus` : la vidéo lue n'est pas le film (durée incohérente : fausse vidéo « plus prête » du débrideur). */
type CopyResult = 'ok' | 'error' | 'silent' | 'bogus';
type Failure = 'link' | 'error' | 'silent' | 'notfound' | 'bogus';
interface Window { start: number; stop: number; at: number }

/** Ce que la recherche de copie partage avec la lecture (closures de `startScenePreview`). */
interface Run {
  o: PreviewOptions;
  signal: AbortSignal;
  tryCopy(url: string, w: Window): Promise<CopyResult>;
  /** Nouvelle fenêtre de la scène pour la copie qui joue (recalage) : saut au nouveau début si la scène vient de démarrer. */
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

/** Même scène que la dernière lue (aperçu de la carte) : sa copie et son moment d'abord, sans recherche ni nouveau lien. */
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

/** Fenêtre de la scène dans cette copie : connue d'avance, ou réplique cherchée dans ses sous-titres. Null : introuvable. */
async function windowIn(r: Run, view: SourceView, url: string): Promise<Window | null> {
  const { o } = r;
  // `at` : moment de la réplique (début de scène + avance), point de départ du recalage sur la copie.
  if (o.start !== null && o.stop !== null) return { start: o.start, stop: o.stop, at: o.start + (o.find?.before ?? 0) };
  if (!o.find) return null;
  const at = await previewDeps.locate({ view, url, find: o.find, signal: r.signal }).catch(() => null);
  if (at === null || r.signal.aborted) return null;
  o.onLocated?.(at);
  return { start: Math.max(0, Math.round(at - o.find.before)), stop: Math.round(at + o.find.after), at };
}

/** Écart (secondes) à partir duquel la scène est recalée sur la copie qui joue. */
const RECAL_MIN_SHIFT = 2;

/**
 * Moment connu d'avance (sous-titres en ligne, faits pour d'autres copies) : on cherche la réplique dans les sous-titres calés
 * sur la copie qui joue (empreinte, nom du fichier) et on recale la scène si elle s'en écarte, comme le plein écran.
 */
async function recalibrate(r: Run, view: SourceView, url: string, w: Window): Promise<void> {
  const { o } = r;
  if (o.start === null || !o.find) return;
  const at = await previewDeps.locate({ view, url, find: o.find, signal: r.signal, near: w.at }).catch(() => null);
  if (at === null || r.signal.aborted || Math.abs(at - w.at) < RECAL_MIN_SHIFT) return;
  const next = { start: Math.max(0, Math.round(at - o.find.before)), stop: Math.round(at + o.find.after), at };
  if (lastGood && lastGood.url === url) lastGood = { ...lastGood, ...next };
  r.retime(next);
}

/** Essaie les copies l'une après l'autre (lien, moment, lecture) ; la dernière raison d'échec, ou null si l'une joue. */
async function playFirstCopy(r: Run, views: readonly SourceView[]): Promise<Failure | null> {
  let last: Failure = 'link';
  for (const view of views.slice(0, MAX_TRIES)) {
    const url = await previewDeps.link(view, r.signal).catch(() => '');
    if (r.signal.aborted) return null;
    if (!url) { last = 'link'; continue; }
    // Un moment retrouvé dans une copie n'est calé que sur elle : on le recherche dans chaque copie essayée.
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

/** Lance la scène dans `host` (la zone image de la fenêtre). Toujours sans erreur : un échec passe par `onFail`. */
export function startScenePreview(host: HTMLElement, o: PreviewOptions): PreviewHandle {
  const ctl = new AbortController();
  let video: HTMLVideoElement | null = null;
  let ended = false;
  let started = false;
  let holding = !!o.hold;
  /** Copie prête et en attente du `release()` (préparation d'avance). */
  let waiting: HTMLVideoElement | null = null;
  let cur = { start: o.start ?? 0, stop: o.stop ?? 0 };
  const fail = (msg: string): void => { if (!ctl.signal.aborted) o.onFail(msg); };
  const drop = (v: HTMLVideoElement): void => { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); };
  const go = (v: HTMLVideoElement): void => {
    v.muted = !!o.muted;
    v.play().catch(() => { v.muted = true; return v.play(); }).catch(() => undefined);
    if (!started) { started = true; o.onPlaying(); }
  };
  /** Son vérifié sur une copie préparée d'avance : retour au début de la scène, puis attente ou lecture. */
  const heldReady = (v: HTMLVideoElement): void => {
    v.currentTime = cur.start;
    if (holding) { v.pause(); waiting = v; o.onReady?.(); } else go(v);
  };

  /** Lit une copie ; résout « ok », « error » (illisible) ou « silent » (image sans son). */
  const tryCopy = (url: string, { start, stop }: Window): Promise<CopyResult> => new Promise((resolve) => {
    cur = { start, stop };
    const v = document.createElement('video');
    const prev = video;
    video = v;
    v.className = 'sc-ov-video';
    v.playsInline = true;
    v.preload = 'auto';
    // Préparation d'avance : lecture muette le temps de vérifier le son (les octets audio sont décodés même en muet).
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
      // Durée incohérente (vidéo trop courte pour être le film, ou finie avant la scène) : on passe à la copie suivante.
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
    // Le clic d'ouverture est loin (recherche des sources) : le navigateur peut refuser le son, on repart alors en muet.
    v.play().catch(() => { v.muted = true; return v.play(); }).catch(() => undefined);
  });

  /** Recalage : la scène vient de démarrer (moins de 15 s jouées) → saut au nouveau début ; sinon seule la fin bouge. */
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
