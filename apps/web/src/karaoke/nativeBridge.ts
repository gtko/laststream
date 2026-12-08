/*
 * Karaoké du lecteur natif Android (LAST-1729). libVLC lit le film et dessine d'habitude les sous-titres ; ici la page lit la
 * piste externe choisie, cale ses mots sur la voix (même moteur que le web, dans la WebView) et envoie les répliques au lecteur,
 * qui les dessine lui-même avec le mot prononcé en surbrillance. Le mot touché revient ici : sens du Wiktionnaire et carnet.
 * Les heures envoyées sont celles du fichier de sous-titres : le décalage du lecteur (réglage ou synchro) s'y ajoute là-bas.
 */
import { createKaraoke, syllableTimes, type CueTimes, type Karaoke } from './engine';
import { cueWords } from './words';
import { speakerSlots } from './speakers';
import { syncFromAudio } from './sync';
import { lookupWord, lookupForm, sensesLines, type WordEntry } from './dict';
import { addWord, toInt16 } from './notebook';
import { resample, type AudioReader } from './audio';
import type { Cue } from '../player/subs';
import { syncTrusted } from '../player/subsync';

/** Réplique telle que le lecteur natif la lit (voir KaraokeLogic.parseCue). */
export interface NativeKaraokeCue { s: number; e: number; w: string[]; t: number[]; p: boolean; k?: number[] }

export interface NativeKaraokeHost {
  /** Piste externe choisie dans le lecteur. */
  url: string;
  /** Langue de la piste (ISO 639-1). */
  lang: string;
  /** Répliques de la piste (lues et analysées par la page). */
  loadCues(): Promise<Cue[]>;
  openAudio(): Promise<AudioReader>;
  /** Synchro automatique à faire d'abord (une fois par piste). */
  sync: boolean;
  send(o: { url: string; from?: number; cues?: NativeKaraokeCue[]; style?: string }): void;
  /** Style du karaoké (sweep, glow, pill) et couleur par personnage. */
  style: string;
  speakers: boolean;
  setDelay(ms: number): void;
  wordInfo(o: { cue: number; word: number; title: string; lang: string; senses: string[]; note: string; added: boolean; busy: boolean }): void;
  /** Langue de l'interface, titre du film et clé du média (carnet). */
  ui: string;
  title: string;
  mediaKey: string;
  /** Détecteur de voix par le modèle (le karaoké le charge de toute façon). */
  detector?: (pcm16k: Float32Array) => Promise<Float32Array>;
  /** Synchro faite : décalage appliqué (s), pour le message éventuel. */
  onSynced?: (offset: number) => void;
}

/** Réplique au format du natif : heures du fichier (heures de lecture moins `delay`), arrondies au centième. Pur. */
export function nativeCue(cue: Pick<Cue, 'start' | 'end'>, words: string[], times: CueTimes | null, delay: number, precise: boolean, slots?: Uint8Array | null): NativeKaraokeCue {
  const r = (x: number): number => Math.round(x * 100) / 100;
  const t = times && times.length === words.length * 2
    ? Array.from(times, (x) => r(x - delay))
    : Array.from(syllableTimes(words, cue.start, cue.end), r);
  const out: NativeKaraokeCue = { s: r(cue.start), e: r(cue.end), w: words, t, p: precise && !!times };
  if (slots && slots.length === words.length) out.k = Array.from(slots);
  return out;
}

/** Plage [premier, dernier] des répliques nouvellement calées (`precise` vrai, pas encore envoyées), null s'il n'y en a pas. Pur. */
export function newlyPrecise(n: number, precise: (i: number) => boolean, sent: Uint8Array): [number, number] | null {
  let a = -1;
  let b = -1;
  for (let i = 0; i < n; i++) {
    if (!sent[i] && precise(i)) { if (a < 0) a = i; b = i; }
  }
  return a < 0 ? null : [a, b];
}

export interface NativeKaraoke {
  update(time: number): void;
  word(d: { cue: number; word: number }): void;
  add(d: { cue: number; word: number }): void;
  dispose(): void;
}

export function createNativeKaraoke(h: NativeKaraokeHost): NativeKaraoke {
  let cues: Cue[] = [];
  let words: string[][] = [];
  let slots: Uint8Array[] | null = null;
  let delay = 0;
  let engine: Karaoke | null = null;
  let sent = new Uint8Array(0);
  let disposed = false;
  let flush: ReturnType<typeof setTimeout> | null = null;
  let lastTime = 0;
  const entries = new Map<string, WordEntry | null>();
  const toVideo = (t: number): number => t + delay;

  const push = (): void => {
    flush = null;
    if (disposed || !engine) return;
    const range = newlyPrecise(cues.length, (i) => engine!.precise(i), sent);
    if (!range) return;
    const out: NativeKaraokeCue[] = [];
    for (let i = range[0]; i <= range[1]; i++) {
      const cue = cues[i];
      if (!cue) continue;
      const precise = engine.precise(i);
      if (precise) sent[i] = 1;
      out.push(nativeCue(cue, words[i] ?? [], precise ? engine.times(i) : null, delay, precise, slots?.[i]));
    }
    h.send({ url: h.url, from: range[0], cues: out });
  };

  const start = async (): Promise<void> => {
    cues = await h.loadCues();
    if (disposed || !cues.length) return;
    words = cues.map((c) => cueWords(c.text));
    slots = h.speakers ? speakerSlots(cues.map((c) => c.text)) : null;
    if (h.sync) {
      // Synchro par le son avant le calage des mots (les passages sont découpés d'après les heures des répliques).
      try {
        const res = (await syncFromAudio(await h.openAudio(), cues, lastTime, toVideo, { detector: h.detector }))?.result ?? null;
        if (!disposed && res && syncTrusted(res) && Math.abs(res.rate - 1) < 1e-4 && Math.abs(res.offset) >= 0.3) {
          delay = Math.round(res.offset * 10) / 10;
          h.setDelay(delay * 1000);
          h.onSynced?.(delay);
        }
      } catch { /* pas de son exploitable : sous-titres laissés tels quels */ }
    }
    if (disposed) return;
    // Liste complète tout de suite (mots étalés), les répliques calées suivent par morceaux.
    sent = new Uint8Array(cues.length);
    h.send({ url: h.url, style: h.style, cues: cues.map((c, i) => nativeCue(c, words[i] ?? [], null, delay, false, slots?.[i])) });
    engine = createKaraoke({
      cues,
      toVideo,
      openAudio: h.openAudio,
      onChange: () => { if (!flush) flush = setTimeout(push, 300); },
    });
    engine.update(lastTime);
  };
  void start().catch(() => undefined);

  return {
    update(time) {
      lastTime = time;
      engine?.update(time);
    },
    word({ cue, word }) {
      const w = words[cue]?.[word];
      if (!w) return;
      const title = lookupForm(w) || w;
      const base = { cue, word, title, lang: h.lang, note: '', added: false };
      h.wordInfo({ ...base, senses: [], busy: true });
      lookupWord(w, h.lang, h.ui).then(
        (e) => { entries.set(`${cue}|${word}`, e); if (!disposed) h.wordInfo({ ...base, senses: sensesLines(e), busy: false }); },
        () => { if (!disposed) h.wordInfo({ ...base, senses: [], busy: false }); },
      );
    },
    add({ cue, word }) {
      const w = words[cue]?.[word];
      const c = cues[cue];
      if (!w || !c) return;
      const e = entries.get(`${cue}|${word}`) ?? null;
      void (async () => {
        let clip: Int16Array | undefined;
        try {
          const reader = await h.openAudio();
          const a = Math.max(0, toVideo(c.start) - 0.3);
          const b = Math.min(a + 10, toVideo(c.end) + 0.4);
          const { data, rate } = await reader.read(a + reader.startTime, b + reader.startTime);
          if (data.length) clip = toInt16(resample(data, rate));
        } catch { /* pas de son : la carte garde la réplique sans l'extrait */ }
        await addWord({
          word: e?.word ?? (lookupForm(w) || w), lang: h.lang, sentence: (words[cue] ?? []).join(' '), sentenceTr: '', senses: sensesLines(e),
          title: h.title, mediaKey: h.mediaKey, time: toVideo(c.start), ...(clip ? { clip } : {}),
        });
        if (!disposed) h.wordInfo({ cue, word, title: e?.word ?? (lookupForm(w) || w), lang: h.lang, senses: sensesLines(e), note: '', added: true, busy: false });
      })().catch(() => undefined);
    },
    dispose() {
      disposed = true;
      if (flush) clearTimeout(flush);
      engine?.dispose();
      h.send({ url: '' });
    },
  };
}
