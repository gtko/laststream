/*
 * AVPlayer (libmedia, LAST-1755) utilisable sur cet appareil ? Test sans charger libmedia, partagé par le choix du moteur, la
 * compatibilité des sources et le lecteur externe sur iPhone.
 */
import { isIOS } from './appDownload';

/**
 * WebAssembly, Web Audio et workers. Sur iPhone / iPad, il faut en plus le décodage vidéo matériel (WebCodecs, Safari 16.4+) :
 * le HEVC en WebAssembly seul y serait trop lent. Il y remplace alors le lecteur externe, qui perd toute l'interface du lecteur.
 */
export function avUsable(): boolean {
  try {
    const g = globalThis as unknown as Record<string, unknown>;
    if (typeof WebAssembly !== 'object' || typeof g.AudioContext !== 'function' || typeof g.Worker !== 'function') return false;
    return !isIOS() || typeof g.VideoDecoder === 'function';
  } catch (_) {
    return false;
  }
}
