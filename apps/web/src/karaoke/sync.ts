/*
 * Synchronisation automatique des sous-titres à partir du son décodé en avance (même lecture par plages que le karaoké) :
 * on mesure la voix toutes les 100 ms sur deux minutes de film, puis on cherche le décalage (et la correction de vitesse
 * PAL) qui fait tomber la parole dans les répliques (findSync, player/subsync.ts). Rien à lancer ni à écouter : ça marche
 * aussi quand le son passe par mpv ou libVLC, où le navigateur ne l'entend pas.
 */
import type { Cue } from '../player/subs';
import { findSync, RATE_CHOICES, type LevelSample, type SyncResult } from '../player/subsync';
import { TARGET_RATE, resample, type AudioReader } from './audio';

const STEP = 0.1;
/** Durée de son analysée (s). */
export const SYNC_SPAN = 120;

/**
 * Niveau de la voix toutes les 100 ms : énergie dans la bande 300 Hz – 3,4 kHz (filtre passe-bande du second ordre),
 * en dB. `pcm` : 16 kHz mono ; `t0` : heure de lecture du premier échantillon. Pur.
 */
export function voiceLevels(pcm: Float32Array, t0: number): LevelSample[] {
  // Passe-bande RBJ centré sur 1 kHz, Q ≈ 0,35 (300 Hz – 3,4 kHz environ).
  const f0 = 1000;
  const q = 0.35;
  const w = (2 * Math.PI * f0) / TARGET_RATE;
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = alpha / a0;
  const b2 = -alpha / a0;
  const a1 = (-2 * Math.cos(w)) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  const hop = Math.round(STEP * TARGET_RATE);
  const out: LevelSample[] = [];
  for (let start = 0; start + hop <= pcm.length; start += hop) {
    let e = 0;
    for (let i = start; i < start + hop; i++) {
      const x = pcm[i];
      const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      e += y * y;
    }
    // findSync attend un niveau positif (une valeur négative y veut dire « pas de mesure ») : dB ramenés à [0, 1].
    out.push({ t: t0 + start / TARGET_RATE, v: Math.max(0, (10 * Math.log10(e / hop + 1e-10) + 100) / 100) });
  }
  return out;
}

/** Fenêtre à analyser : à partir de la première réplique qui suit `now` (moins 10 s), sur SYNC_SPAN secondes. Pur. */
export function syncWindow(cues: readonly Pick<Cue, 'start'>[], now: number, toVideo: (t: number) => number, duration: number): [number, number] | null {
  const next = cues.find((c) => toVideo(c.start) >= now - 10);
  if (!next) return null;
  let a = Math.max(0, toVideo(next.start) - 10);
  if (duration > 0 && a + SYNC_SPAN > duration) a = Math.max(0, duration - SYNC_SPAN);
  const b = duration > 0 ? Math.min(duration, a + SYNC_SPAN) : a + SYNC_SPAN;
  return b - a >= 40 ? [a, b] : null;
}

/** Cherche le calage sur le son ; null si la fenêtre est trop courte. Le résultat n'est pas encore jugé (voir syncTrusted). */
export async function syncFromAudio(
  reader: AudioReader, cues: readonly Cue[], now: number, toVideo: (t: number) => number, signal?: AbortSignal,
): Promise<SyncResult | null> {
  const win = syncWindow(cues, now, toVideo, reader.duration);
  if (!win) return null;
  const samples: LevelSample[] = [];
  // Par tranches de 20 s : la mémoire reste petite, même sur un téléphone.
  for (let a = win[0]; a < win[1]; a += 20) {
    const b = Math.min(win[1], a + 20);
    const { data, rate } = await reader.read(a + reader.startTime, b + reader.startTime, signal);
    if (!data.length) break;
    samples.push(...voiceLevels(resample(data, rate), a));
  }
  return findSync(samples, cues, { rates: [1, RATE_CHOICES[1].ratio, RATE_CHOICES[2].ratio] });
}
