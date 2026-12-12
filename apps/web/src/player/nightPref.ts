/* Mode nuit (LAST-1683) : compression dynamique du son pour remonter les dialogues et tasser les explosions.
 *
 *  - Coque PC/Mac (mpv) : la page envoie `["af", "night"]` ; la coque le traduit en filtre lavfi (compresseur + normalisation
 *    dynamique), voir `apps/tauri/.../protocol.rs`. Rien d'autre n'est accepté pour `af`.
 *  - Android (libVLC) : le lecteur natif applique un égaliseur « voix » (libVLC 3 ne charge pas de filtre audio par média) ;
 *    il a son propre interrupteur et renvoie le choix au JS (`nightMode`).
 *  - Navigateur et TV LG : Web Audio (`DynamicsCompressorNode` puis un gain de rattrapage).
 *
 * Le choix est mémorisé sur l'appareil (`laststream.player.night`). */

const NIGHT_KEY = 'laststream.player.night';

export function nightStored(): boolean {
  try { return globalThis.localStorage.getItem(NIGHT_KEY) === '1'; } catch (_) { return false; }
}

export function storeNight(on: boolean): void {
  try { globalThis.localStorage.setItem(NIGHT_KEY, on ? '1' : '0'); } catch (_) { /* ignoré */ }
}

/** Valeur de la propriété `af` envoyée à la coque (mpv). */
export const mpvNightAf = (on: boolean): string => (on ? 'night' : '');

/** Le son d'un média peut passer par Web Audio sans être rendu muet : flux MSE (`blob:`, hls.js), même origine, ou chargé en CORS. */
export function routableSource(src: string, crossOrigin: string | null, base: string): boolean {
  if (!src) return false;
  if (src.startsWith('blob:')) return true;
  try {
    const u = new URL(src, base);
    if (u.origin === new URL(base).origin) return true;
    return crossOrigin != null && (u.protocol === 'https:' || u.protocol === 'http:');
  } catch (_) {
    return false;
  }
}

/**
 * Graphe Web Audio d'un élément `<video>`, posé une seule fois pour toute sa vie (le navigateur ne permet pas de le retirer)
 * et partagé entre le mode nuit et l'analyse du niveau sonore (`audiolevel.ts`). La source part vers les enceintes ;
 * `night` (le détour par le compresseur) n'est créé qu'au premier usage, par `nightAudio.ts` (chargé à la demande).
 */
export interface MediaGraph {
  ctx: AudioContext;
  src: MediaElementAudioSourceNode;
  night: { set(on: boolean): void } | null;
}

type GraphVideo = HTMLMediaElement & { _lsAudioGraph?: MediaGraph };

export function mediaGraphOf(video: HTMLMediaElement): MediaGraph | null {
  return (video as GraphVideo)._lsAudioGraph ?? null;
}

/** Pose le graphe avec un contexte donné. Lève si l'élément est déjà relié. */
export function attachMediaGraph(video: HTMLMediaElement, ctx: AudioContext): MediaGraph {
  const src = ctx.createMediaElementSource(video);
  src.connect(ctx.destination);
  const graph: MediaGraph = { ctx, src, night: null };
  (video as GraphVideo)._lsAudioGraph = graph;
  // Contexte suspendu par le système (appel, mise en veille) : il reprend avec la lecture.
  video.addEventListener('play', () => { if (ctx.state !== 'running') void ctx.resume().catch(() => undefined); });
  return graph;
}

/*
 * Hôtes de flux qui ont refusé le CORS pendant cette session. Le lecteur <video> demande un lien d'une autre origine en CORS
 * quand il doit en lire les pixels (« Qui est à l'écran ? » en mode TV : TV LG, navigateur de TV) ; une source qui le refuse
 * est relancée sans, et son hôte n'est plus essayé jusqu'au rechargement de l'app (pas de double chargement à chaque lecture).
 */
const refused = new Set<string>();

function hostOf(url: string): string {
  try { return new URL(url, globalThis.location ? location.href : undefined).host; } catch (_) { return ''; }
}

export const corsRefused = (url: string): boolean => refused.has(hostOf(url));

export function refuseCors(url: string): void {
  const h = hostOf(url);
  if (h) refused.add(h);
}
