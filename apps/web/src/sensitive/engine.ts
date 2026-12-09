/*
 * Floutage des scènes sensibles (LAST-1736), fil de l'interface : travailleur ONNX, têtes par catégorie, boucle d'analyse.
 * Chargé à la demande quand un profil a activé l'option et qu'une lecture démarre : rien au démarrage de l'app.
 */
import type { SensitiveCategory } from '../data/sensitivePrefs';
import { flagged, scoreEmbedding, type Heads, type Scores } from './classify';
import { SceneGate, type Decision } from './decide';
import { loadBundledModel } from './bundled';
import type { WorkerReply, WorkerRequest } from './worker';
import headsFile from './heads.json';

/** @public têtes par catégorie (lues par player/sessionSensitive.ts, import dynamique) */
export const HEADS = headsFile.heads as Heads;

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { resolve: (e: Float32Array) => void; reject: (e: Error) => void }>();
let ready: Promise<void> | null = null;
let progressFn: ((loaded: number, total: number) => void) | null = null;

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      const r = e.data;
      if (r.type === 'progress') progressFn?.(r.loaded, r.total);
      else if (r.type === 'embedding') { waiting.get(r.id)?.resolve(r.emb); waiting.delete(r.id); }
      else if (r.type === 'error' && r.id) { waiting.get(r.id)?.reject(new Error(r.error)); waiting.delete(r.id); }
    };
  }
  return worker;
}

/** Télécharge (une fois) et charge le modèle ; `onProgress` suit le téléchargement. */
function prepareSensitive(onProgress?: (loaded: number, total: number) => void): Promise<void> {
  if (onProgress) progressFn = onProgress;
  if (!ready) {
    const w = getWorker();
    ready = new Promise<void>((resolve, reject) => {
      const onMsg = (e: MessageEvent<WorkerReply>) => {
        const r = e.data;
        if (r.type === 'ready') { w.removeEventListener('message', onMsg); resolve(); }
        else if (r.type === 'error' && r.id === 0) { w.removeEventListener('message', onMsg); reject(new Error(r.error)); }
      };
      w.addEventListener('message', onMsg);
      // Modèle livré avec l'app (Windows, Android) : lu ici et confié au travailleur, sinon il le télécharge.
      loadBundledModel().catch(() => null).then((model) => {
        if (worker !== w) return;
        if (model) w.postMessage({ type: 'prepare', model } satisfies WorkerRequest, [model]);
        else w.postMessage({ type: 'prepare' } satisfies WorkerRequest);
      });
    });
    ready.catch(() => { ready = null; });
  }
  return ready;
}

/** Probabilités par catégorie pour une image 224 × 224 (RGBA). @public (import dynamique) */
export async function analyzeFrame(rgba: Uint8ClampedArray): Promise<Scores> {
  await prepareSensitive();
  const id = ++seq;
  const emb = await new Promise<Float32Array>((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    getWorker().postMessage({ type: 'embed', id, rgba } satisfies WorkerRequest, [rgba.buffer]);
  });
  return scoreEmbedding(emb, HEADS);
}

/** Libère le travailleur (fermeture du lecteur) ; le modèle reste dans le cache de l'appareil. @public (import dynamique) */
export function disposeSensitive(): void {
  worker?.terminate();
  worker = null;
  ready = null;
  for (const w of waiting.values()) w.reject(new Error('sensitive_disposed'));
  waiting.clear();
}

// ---------- Boucle d'analyse ----------

/** Analyses par seconde pendant la lecture. */
export const SCANS_PER_SECOND = 3;

export interface ScanHooks {
  /** Image affichée, réduite à 224 × 224 (RGBA) ; null si aucune image n'est disponible pour l'instant. */
  grab(): Promise<{ rgba: Uint8ClampedArray; preview?: CanvasImageSource } | null>;
  /** Applique la décision (flou posé ou retiré) ; `preview` : image analysée, pour un flou dessiné par la page. */
  apply(d: Decision, preview?: CanvasImageSource): void;
  /** La lecture avance-t-elle ? (en pause, l'image ne change pas : pas d'analyse) */
  playing(): boolean;
  /** Catégories choisies par le profil. */
  wanted(): readonly SensitiveCategory[];
  /** Échec définitif (image protégée, modèle introuvable) : le lecteur l'annonce une fois. */
  failed(reason: string): void;
}

export interface Scanner {
  /** Saut dans la vidéo : on oublie la scène précédente. */
  seeked(): void;
  stop(): void;
}

export function startScanner(h: ScanHooks): Scanner {
  const gate = new SceneGate();
  let stopped = false;
  let busy = false;
  let shown = false;
  const period = 1000 / SCANS_PER_SECOND;
  const decide = (d: Decision, preview?: CanvasImageSource) => {
    if (d.hidden !== shown || d.hidden) h.apply(d, preview);
    shown = d.hidden;
  };
  const step = async () => {
    if (stopped || busy) return;
    if (!h.playing()) { decide(gate.state(Date.now())); return; }
    busy = true;
    try {
      const frame = await h.grab();
      if (stopped) return;
      if (!frame) { decide(gate.state(Date.now())); return; }
      const scores = await analyzeFrame(frame.rgba);
      if (stopped) return;
      decide(gate.push(flagged(scores, HEADS, h.wanted()), Date.now()), frame.preview);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      if (reason !== 'sensitive_disposed' && reason !== 'no-frame' && reason !== 'frame-timeout') { stopped = true; h.failed(reason); }
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => { void step(); }, period);
  void step();
  return {
    seeked() { gate.reset(); decide(gate.state(Date.now())); },
    stop() {
      stopped = true;
      clearInterval(timer);
      if (shown) h.apply({ hidden: false, reasons: [] });
      shown = false;
    },
  };
}
