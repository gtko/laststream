/* Appareil modeste (box Android TV de 2 Go comme le Chromecast avec Google TV) : mesures sur appareil du 2026-12-14, le rendu
 * de la WebView passait de 237 à 639 Mo puis était tué 20 à 30 s après le début de la lecture, à cause des préparations en
 * arrière-plan (modèles de « Qui est à l'écran ? », image toutes les 2 s pour les chapitres). Sur un tel appareil, rien de
 * lourd ne tourne pendant la lecture : seulement à la demande. */

/** Box Android TV (data-tv-lite, ui/device.ts) ou navigateur qui annonce 2 Go de mémoire ou moins. */
export function lowEndDevice(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.dataset.tvLite === '1') return true;
  const mem = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined;
  return typeof mem === 'number' && mem > 0 && mem <= 2;
}
