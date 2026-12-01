/* Mode nuit côté Web Audio (LAST-1683), chargé à la demande : compresseur, détour sur l'élément `<video>`.
 * Réglage mémorisé, valeur mpv et règles de source : `nightPref.ts` (chargé au démarrage, minuscule). */

import { attachMediaGraph, mediaGraphOf, routableSource, type MediaGraph } from './nightPref';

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

/** Détour par le compresseur, créé au premier usage (connecter deux fois la même liaison est sans effet). */
export function nightRouteOf(graph: MediaGraph): { set(on: boolean): void } {
  if (!graph.night) graph.night = new NightRoute(graph.ctx, graph.src, graph.ctx.destination);
  return graph.night;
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
