/* Lecture d'une scène culte directement dans la fenêtre de la scène (#/scenes) : on cherche les sources du film, on prend
 * une copie 1080p légère que le navigateur lit sans conversion, on demande son lien (débrideur sur l'appareil, jamais de
 * relais serveur) et on la lit dans un <video> de la fenêtre, du début de la scène à sa fin, puis pause.
 * Aucune source lisible ici : l'appelant garde le bouton « Plein écran » (lecteur complet, toutes les sources). */
import type { SourceView } from '../sources/info';
import type { LoadedSources, SourceRequest } from '../sources/load';
import { t } from '../i18n';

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
  link: async (view: SourceView, signal: AbortSignal): Promise<string> => (await import('../player/sessionPlay')).resolveMedia(view, signal).then((m) => m.url),
};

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
export function pickLightSource(views: readonly Readable[]): Readable | null {
  return rankLightSources(views)[0] ?? null;
}

/** Copies acceptables, de la meilleure à la moins bonne (voir `pickLightSource`). */
function rankLightSources(views: readonly Readable[]): Readable[] {
  const ok = views.filter((v) => v.playable && v.web !== 'convert' && v.status !== 'uncached' && !isHevcOrAv1(v));
  const rank = (v: Readable): number[] => [
    v.web === 'direct' ? 0 : 1,
    v.resolution === '1080p' ? (v.sizeBytes > 0 && v.sizeBytes <= LIGHT_MAX_BYTES ? 0 : 1) : v.resolution === '720p' ? 2 : 3,
    size(v),
  ];
  const sorted = [...ok].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return (ra[i] as number) - (rb[i] as number);
    return 0;
  });
  return sorted;
}

/** Copies essayées au plus quand la précédente ne se lit pas ou n'a pas de son. */
const MAX_TRIES = 3;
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
  /** Début et fin de la scène (secondes du film). */
  start: number;
  stop: number;
  /** La lecture a démarré (pour masquer l'attente) / la scène est finie / aucune lecture possible ici. */
  onPlaying(): void;
  onEnd(): void;
  onFail(message: string): void;
}

export interface PreviewHandle {
  stop(): void;
  /** Position actuelle dans le film (secondes), ou null si rien ne joue encore. */
  position(): number | null;
  video(): HTMLVideoElement | null;
}

const sleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  const id = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(id); resolve(); }, { once: true });
});

async function findSources(req: SourceRequest, signal: AbortSignal): Promise<SourceView[]> {
  let loaded = await previewDeps.load(req);
  for (let i = 0; ; i++) {
    const picks = rankLightSources(await previewDeps.readable(loaded.views));
    if (picks.length || !loaded.pending.length || i >= POLL_TRIES || signal.aborted) return picks;
    await sleep(POLL_EVERY_MS, signal);
    loaded = await previewDeps.poll(req, loaded);
  }
}

/** Lance la scène dans `host` (la zone image de la fenêtre). Toujours sans erreur : un échec passe par `onFail`. */
export function startScenePreview(host: HTMLElement, o: PreviewOptions): PreviewHandle {
  const ctl = new AbortController();
  let video: HTMLVideoElement | null = null;
  let ended = false;
  let started = false;
  const fail = (msg: string): void => { if (!ctl.signal.aborted) o.onFail(msg); };
  const drop = (v: HTMLVideoElement): void => { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); };

  /** Lit une copie ; résout « ok », « error » (illisible) ou « silent » (image sans son). */
  const tryCopy = (url: string): Promise<'ok' | 'error' | 'silent'> => new Promise((resolve) => {
    const v = document.createElement('video');
    const prev = video;
    video = v;
    v.className = 'sc-ov-video';
    v.playsInline = true;
    v.preload = 'auto';
    v.src = url;
    let settled = false;
    const settle = (r: 'ok' | 'error' | 'silent'): void => { if (!settled) { settled = true; resolve(r); } };
    v.addEventListener('loadedmetadata', () => { v.currentTime = o.start; }, { once: true });
    v.addEventListener('playing', () => {
      if (prev && prev !== v) { drop(prev); }
      if (!started) { started = true; o.onPlaying(); }
    }, { once: true });
    v.addEventListener('timeupdate', () => {
      if (!ended && v.currentTime >= o.stop) { ended = true; v.pause(); o.onEnd(); }
      if (!settled && v.currentTime >= o.start + SOUND_CHECK_AFTER_S) settle(hasDecodedAudio(v) === false ? 'silent' : 'ok');
    });
    v.addEventListener('error', () => { if (settled) { if (!ended) fail(t('Cette copie ne se lit pas ici : lance la scène en plein écran.')); } else settle('error'); }, { once: true });
    host.prepend(v);
    // Le clic d'ouverture est loin (recherche des sources) : le navigateur peut refuser le son, on repart alors en muet.
    v.play().catch(() => { v.muted = true; return v.play(); }).catch(() => undefined);
  });

  void (async () => {
    const views = await findSources(o.request, ctl.signal).catch(() => [] as SourceView[]);
    if (ctl.signal.aborted) return;
    if (!views.length) { fail(t('Aucune copie légère lisible ici : lance la scène en plein écran.')); return; }
    let last: 'link' | 'error' | 'silent' = 'link';
    for (const view of views.slice(0, MAX_TRIES)) {
      const url = await previewDeps.link(view, ctl.signal).catch(() => '');
      if (ctl.signal.aborted) return;
      if (!url) { last = 'link'; continue; }
      const r = await tryCopy(url);
      if (ctl.signal.aborted) return;
      if (r === 'ok') return;
      last = r;
      if (video) { drop(video); video = null; }
    }
    fail(last === 'silent' ? t('Cette scène serait sans son ici : lance-la en plein écran.')
      : last === 'error' ? t('Cette copie ne se lit pas ici : lance la scène en plein écran.')
        : t('Le lien de la source n’a pas pu être préparé : lance la scène en plein écran.'));
  })();
  return {
    stop() {
      ctl.abort();
      if (video) drop(video);
      video = null;
    },
    position: () => (video && video.currentTime >= o.start - 1 ? video.currentTime : null),
    video: () => video,
  };
}
