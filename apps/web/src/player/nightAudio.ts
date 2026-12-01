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

/**
 * Réglages Web Audio : seuil bas et ratio franc. Le compresseur du navigateur ajoute déjà son propre gain de rattrapage
 * (environ +10 dB sous Chromium) ; le petit gain qui suit (+1,6 dB) laisse les pics vers -6 dB, sans saturation.
 * Mesuré sous Chromium (OfflineAudioContext) : un écart calme/fort de 23 dB tombe à environ 4 dB.
 */
export const NIGHT_WEB = { threshold: -32, knee: 14, ratio: 8, attack: 0.004, release: 0.25, makeup: 1.2 } as const;

export interface NightChain { input: AudioNode; output: AudioNode }

/** Compresseur + gain de rattrapage, à brancher entre une source et la sortie. */
export function nightChain(ctx: BaseAudioContext): NightChain {
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = NIGHT_WEB.threshold;
  comp.knee.value = NIGHT_WEB.knee;
  comp.ratio.value = NIGHT_WEB.ratio;
  comp.attack.value = NIGHT_WEB.attack;
  comp.release.value = NIGHT_WEB.release;
  const makeup = ctx.createGain();
  makeup.gain.value = NIGHT_WEB.makeup;
  comp.connect(makeup);
  return { input: comp, output: makeup };
}

/** Branche `from` vers `to`, en passant par la chaîne nuit quand `on` (la chaîne est créée au premier besoin). */
export class NightRoute {
  private chain: NightChain | null = null;
  on = false;

  constructor(private readonly ctx: BaseAudioContext, private readonly from: AudioNode, private readonly to: AudioNode) {
    from.connect(to);
  }

  set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    // Débranchement ciblé : une analyse branchée sur la même source (audiolevel.js) continue de recevoir le son.
    const prev = on ? this.to : this.chain?.input;
    try { if (prev) this.from.disconnect(prev); } catch (_) { /* rien de branché */ }
    if (on) {
      if (!this.chain) {
        this.chain = nightChain(this.ctx);
        this.chain.output.connect(this.to);
      }
      this.from.connect(this.chain.input);
    } else {
      this.from.connect(this.to);
    }
  }
}

// ---------- Élément <video> (lecture web sans moteur de repli) ----------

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

export interface MediaGraph {
  ctx: AudioContext;
  /** Source de l'élément : on peut y brancher une analyse (voir `audiolevel.js`). */
  src: MediaElementAudioSourceNode;
  night: NightRoute;
}

type GraphVideo = HTMLMediaElement & { _lsAudioGraph?: MediaGraph };

/** Graphe Web Audio déjà posé sur l'élément (il l'est pour toute sa vie : le navigateur ne permet pas de le retirer). */
export function mediaGraphOf(video: HTMLMediaElement): MediaGraph | null {
  return (video as GraphVideo)._lsAudioGraph ?? null;
}

/**
 * Pose le graphe sur l'élément, une seule fois. `null` si Web Audio manque, si la source rendrait le son muet (autre origine
 * sans CORS) ou si le contexte reste suspendu (politique d'autoplay) : dans ces cas l'élément n'est pas touché, le son reste normal.
 */
export async function ensureMediaGraph(video: HTMLMediaElement): Promise<MediaGraph | null> {
  const existing = mediaGraphOf(video);
  if (existing) return existing;
  const Ctx = globalThis.AudioContext || (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!routableSource(video.currentSrc || video.src, video.crossOrigin, globalThis.location?.href ?? '')) return null;
  let ctx: AudioContext;
  try { ctx = new Ctx({ latencyHint: 'playback' }); } catch (_) { return null; }
  try { await ctx.resume(); } catch (_) { /* vérifié ci-dessous */ }
  if (ctx.state !== 'running') { void ctx.close().catch(() => undefined); return null; }
  // Un autre appel a pu poser le graphe pendant l'attente.
  const again = mediaGraphOf(video);
  if (again) { void ctx.close().catch(() => undefined); return again; }
  try {
    return attachMediaGraph(video, ctx);
  } catch (_) {
    void ctx.close().catch(() => undefined);
    return null;
  }
}

/** Pose le graphe avec un contexte donné (appel synchrone, pour l'analyse du niveau sonore). Lève si l'élément est déjà pris. */
export function attachMediaGraph(video: HTMLMediaElement, ctx: AudioContext): MediaGraph {
  const src = ctx.createMediaElementSource(video);
  const graph: MediaGraph = { ctx, src, night: new NightRoute(ctx, src, ctx.destination) };
  (video as GraphVideo)._lsAudioGraph = graph;
  // Contexte suspendu par le système (appel, mise en veille) : il reprend avec la lecture.
  video.addEventListener('play', () => { if (ctx.state !== 'running') void ctx.resume().catch(() => undefined); });
  return graph;
}
