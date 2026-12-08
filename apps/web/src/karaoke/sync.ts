/*
 * Synchronisation automatique des sous-titres à partir du son décodé en avance (même lecture par plages que le karaoké) :
 * on mesure la voix toutes les 100 ms sur deux minutes de film, puis on cherche le décalage (et la correction de vitesse
 * PAL) qui fait tomber la parole dans les répliques (findSync, player/subsync.ts). Rien à lancer ni à écouter : ça marche
 * aussi quand le son passe par mpv ou libVLC, où le navigateur ne l'entend pas.
 */
import type { Cue } from '../player/subs';
import { findSync, RATE_CHOICES, type LevelSample, type SyncResult } from '../player/subsync';
import { TARGET_RATE, resample, type AudioReader } from './audio';
import { val as v } from './num';

const STEP = 0.1;
/** Durée de son analysée (s). */
const SYNC_SPAN = 120;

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
      const x = v(pcm, i);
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

/**
 * Probabilités de parole du modèle (une par trame, sur `seconds` secondes) ramenées toutes les 100 ms (la plus forte de la
 * case), à partir de `t0`. Pur.
 */
export function probLevels(probs: Float32Array, seconds: number, t0: number): LevelSample[] {
  const out: LevelSample[] = [];
  if (!probs.length || !(seconds > 0)) return out;
  const frameSec = seconds / probs.length;
  const n = Math.floor(seconds / STEP + 1e-9);
  for (let k = 0; k < n; k++) {
    const a = Math.floor((k * STEP) / frameSec);
    const b = Math.min(probs.length, Math.max(a + 1, Math.floor(((k + 1) * STEP) / frameSec)));
    let peak = 0;
    for (let i = a; i < b; i++) peak = Math.max(peak, v(probs, i));
    out.push({ t: t0 + k * STEP, v: peak });
  }
  return out;
}

/** Niveaux de la voix déjà mesurés, par tranche de 20 s alignée (clé : début de la tranche) : une autre version du sous-titre
 * ou une vérification plus tard réutilise le son déjà décodé sans le relire. Un cache par détecteur (énergie ou modèle). */
type VoiceCache = Map<number, LevelSample[]>;

/** Détecteur de voix par le modèle : son à 16 kHz → probabilité de parole par trame. */
type SpeechDetector = (pcm16k: Float32Array) => Promise<Float32Array>;

export interface VoiceOptions {
  signal?: AbortSignal;
  cache?: VoiceCache;
  /** Modèle de voix ; sans lui, énergie dans la bande de la voix (moins sûre avec musique et effets). */
  detector?: SpeechDetector;
}

const SLICE = 20;

/** Mesure la voix sur [a, b) (heures de lecture), par tranches de 20 s alignées, en réutilisant le cache. */
export async function voiceSamples(reader: AudioReader, a: number, b: number, o: VoiceOptions = {}): Promise<LevelSample[]> {
  const samples: LevelSample[] = [];
  // Par tranches de 20 s : la mémoire reste petite, même sur un téléphone.
  for (let s0 = Math.floor(a / SLICE) * SLICE; s0 < b; s0 += SLICE) {
    let part = o.cache?.get(s0);
    if (!part) {
      const { data, rate } = await reader.read(s0 + reader.startTime, s0 + SLICE + reader.startTime, o.signal);
      if (!data.length) break;
      const pcm = resample(data, rate);
      part = o.detector ? probLevels(await o.detector(pcm), pcm.length / TARGET_RATE, s0) : voiceLevels(pcm, s0);
      o.cache?.set(s0, part);
    }
    samples.push(...part);
  }
  return samples;
}

/** Calages essayés : vitesse normale et corrections PAL. */
export const SYNC_RATES: readonly number[] = RATE_CHOICES.map((c) => c.ratio);

/**
 * Cherche le calage sur le son ; null si la fenêtre est trop courte. Le résultat n'est pas encore jugé (voir syncTrusted).
 * Décalage cherché jusqu'à ±90 s (version avec ou sans « Précédemment », logos en plus).
 */
export async function syncFromAudio(
  reader: AudioReader, cues: readonly Cue[], now: number, toVideo: (t: number) => number, o: VoiceOptions = {},
): Promise<{ result: SyncResult | null; samples: LevelSample[] } | null> {
  const win = syncWindow(cues, now, toVideo, reader.duration);
  if (!win) return null;
  const samples = await voiceSamples(reader, win[0], win[1], o);
  return { result: findSync(samples, cues, { rates: SYNC_RATES, maxShift: 90 }), samples };
}

/**
 * Vérification en cours de lecture (dérive lente, scène coupée dans une autre version) : 45 s de son juste devant la
 * lecture, décalage cherché à ±8 s autour du calage en cours, vitesse inchangée. Null si le film est presque fini.
 */
export async function recheckFromAudio(
  reader: AudioReader, cues: readonly Cue[], now: number, offset: number, rate: number, o: VoiceOptions = {},
): Promise<SyncResult | null> {
  const a = now + 5;
  const b = reader.duration > 0 ? Math.min(reader.duration, a + 45) : a + 45;
  if (b - a < 25) return null;
  const samples = await voiceSamples(reader, a, b, o);
  return findSync(samples, cues, { rates: [rate], maxShift: 8, center: offset });
}
