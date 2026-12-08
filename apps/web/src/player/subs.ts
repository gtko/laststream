/* Sous-titres : lecture de SRT / WebVTT / ASS en cues, recherche de la cue active avec décalage, réglages d'affichage. */

import type { Cue } from '@laststream/protocol/dialog';

// Lecture SRT / WebVTT / ASS : partagée avec le serveur (recherche dans les dialogues, LAST-1723).
export { parseAss, parseCues, parseSubtitles, type Cue } from '@laststream/protocol/dialog';

/** Cue visible à l'instant `time` avec un décalage `offset` (secondes : positif = sous-titres plus tard) et un rapport de vitesse. */
export function activeCue(cues: readonly Cue[], time: number, offset = 0, rate = 1): Cue | null {
  const t = (time - offset) / (rate > 0 ? rate : 1);
  let lo = 0;
  let hi = cues.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((cues[mid]?.start ?? Infinity) <= t) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  // Les cues peuvent se chevaucher : on remonte de quelques positions.
  for (let i = best; i >= 0 && i > best - 4; i--) { const c = cues[i]; if (c && t < c.end) return c; }
  return null;
}

/** HTML sûr d'une cue : tout est échappé, seules <i>, <b>, <u> sont conservées. */
export function cueHtml(text: string): string {
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return esc.replace(/&lt;(\/?)(i|b|u)&gt;/gi, '<$1$2>').replace(/&lt;\/?[^&]*?&gt;/g, '').replace(/\n/g, '<br>');
}

// ---------- Réglages ----------

type KaraokeStyle = 'sweep' | 'glow' | 'pill' | 'off';
type SubBackground = 'none' | 'shadow' | 'box';

export interface SubtitleStyle {
  /** Taille en % de la taille de base (50 à 200). */
  size: number;
  /** Distance au bord bas en % de la hauteur (2 à 40). */
  position: number;
  background: SubBackground;
  color: 'white' | 'yellow';
  mode: 'auto' | 'always' | 'off';
  font: 'sans' | 'serif' | 'mono';
  /** Bord de l'écran dont `position` mesure la distance. */
  edge: 'bottom' | 'top';
  /** Karaoké : chaque mot se remplit de couleur quand il est prononcé (balayage, avec lueur, ou pastille), LAST-1729. */
  karaoke: KaraokeStyle;
  /** Karaoké : une couleur par personnage (noms et tirets de dialogue du fichier). */
  speakers: 'on' | 'off';
}

export const DEFAULT_SUB_STYLE: SubtitleStyle = { size: 100, position: 8, background: 'shadow', color: 'white', mode: 'auto', font: 'sans', edge: 'bottom', karaoke: 'sweep', speakers: 'on' };
const SUB_STYLE_KEY = 'laststream.player.subtitles';

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

export function normalizeSubStyle(x: Partial<SubtitleStyle> | null | undefined): SubtitleStyle {
  const d = DEFAULT_SUB_STYLE;
  const o = x ?? {};
  return {
    size: clamp(Number.isFinite(o.size) ? Number(o.size) : d.size, 50, 200),
    position: clamp(Number.isFinite(o.position) ? Number(o.position) : d.position, 2, 40),
    background: o.background === 'none' || o.background === 'box' || o.background === 'shadow' ? o.background : d.background,
    color: o.color === 'yellow' ? 'yellow' : 'white',
    mode: o.mode === 'always' || o.mode === 'off' ? o.mode : 'auto',
    font: o.font === 'serif' || o.font === 'mono' ? o.font : 'sans',
    edge: o.edge === 'top' ? 'top' : 'bottom',
    // « on » : réglage d'avant les styles, devenu le balayage.
    karaoke: o.karaoke === 'off' || o.karaoke === 'glow' || o.karaoke === 'pill' ? o.karaoke : 'sweep',
    speakers: o.speakers === 'off' ? 'off' : 'on',
  };
}

export function readSubStyle(): SubtitleStyle {
  try {
    const raw = globalThis.localStorage?.getItem(SUB_STYLE_KEY);
    return normalizeSubStyle(raw ? (JSON.parse(raw) as Partial<SubtitleStyle>) : null);
  } catch {
    return { ...DEFAULT_SUB_STYLE };
  }
}

export function writeSubStyle(s: SubtitleStyle): void {
  try { globalThis.localStorage?.setItem(SUB_STYLE_KEY, JSON.stringify(s)); } catch { /* ignoré */ }
}

/** Décalage de synchronisation par pas de 0,1 s, borné à ±60 s. */
export function stepOffset(current: number, deltaSec: number): number {
  return clamp(Math.round((current + deltaSec) * 10) / 10, -60, 60);
}

export function offsetLabel(sec: number): string {
  const v = Math.round(sec * 10) / 10;
  return (v > 0 ? '+' : '') + v.toFixed(1).replace('.', ',') + ' s';
}
