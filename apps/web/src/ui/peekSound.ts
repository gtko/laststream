/* Son des bandes-annonces d'aperçu (mode TV et carte au survol) : choix gardé d'un aperçu à l'autre, coupé par défaut. */
const SOUND_KEY = 'laststream.peek.sound';

export function peekSound(): boolean {
  try { return localStorage.getItem(SOUND_KEY) === '1'; } catch (_) { return false; }
}

/** Inverse le choix et renvoie le nouveau (vrai : son activé). */
export function flipPeekSound(): boolean {
  const on = !peekSound();
  try { localStorage.setItem(SOUND_KEY, on ? '1' : '0'); } catch (_) { /* stockage plein ou bloqué */ }
  return on;
}
