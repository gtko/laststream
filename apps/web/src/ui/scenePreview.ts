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
  readable: async (views: SourceView[]): Promise<SourceView[]> => {
    const [{ withWebPlayback }, { browserCaps, inShell }] = await Promise.all([import('../sources/info'), import('../player/caps')]);
    return withWebPlayback(views, inShell() ? null : browserCaps());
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
  return sorted[0] ?? null;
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

async function findSource(req: SourceRequest, signal: AbortSignal): Promise<SourceView | null> {
  let loaded = await previewDeps.load(req);
  for (let i = 0; ; i++) {
    const pick = pickLightSource(await previewDeps.readable(loaded.views));
    if (pick || !loaded.pending.length || i >= POLL_TRIES || signal.aborted) return pick;
    await sleep(POLL_EVERY_MS, signal);
    loaded = await previewDeps.poll(req, loaded);
  }
}

/** Lance la scène dans `host` (la zone image de la fenêtre). Toujours sans erreur : un échec passe par `onFail`. */
export function startScenePreview(host: HTMLElement, o: PreviewOptions): PreviewHandle {
  const ctl = new AbortController();
  let video: HTMLVideoElement | null = null;
  let ended = false;
  const fail = (msg: string): void => { if (!ctl.signal.aborted) o.onFail(msg); };
  void (async () => {
    const view = await findSource(o.request, ctl.signal).catch(() => null);
    if (ctl.signal.aborted) return;
    if (!view) { fail(t('Aucune copie légère lisible ici : lance la scène en plein écran.')); return; }
    const url = await previewDeps.link(view, ctl.signal).catch(() => '');
    if (ctl.signal.aborted) return;
    if (!url) { fail(t('Le lien de la source n’a pas pu être préparé : lance la scène en plein écran.')); return; }
    const v = document.createElement('video');
    video = v;
    v.className = 'sc-ov-video';
    v.playsInline = true;
    v.preload = 'auto';
    v.src = url;
    v.addEventListener('loadedmetadata', () => { v.currentTime = o.start; }, { once: true });
    v.addEventListener('playing', () => o.onPlaying(), { once: true });
    v.addEventListener('timeupdate', () => {
      if (!ended && v.currentTime >= o.stop) { ended = true; v.pause(); o.onEnd(); }
    });
    v.addEventListener('error', () => { if (!ended) fail(t('Cette copie ne se lit pas ici : lance la scène en plein écran.')); }, { once: true });
    host.prepend(v);
    // Le clic d'ouverture est loin (recherche des sources) : le navigateur peut refuser le son, on repart alors en muet.
    v.play().catch(() => { v.muted = true; return v.play(); }).catch(() => undefined);
  })();
  return {
    stop() {
      ctl.abort();
      if (video) { video.pause(); video.removeAttribute('src'); video.load(); video.remove(); }
      video = null;
    },
    position: () => (video && video.currentTime >= o.start - 1 ? video.currentTime : null),
    video: () => video,
  };
}
