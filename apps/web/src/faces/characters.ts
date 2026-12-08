/*
 * « Qui est à l'écran ? » pour les personnages dessinés ou numériques (LAST-1719) : la Chose, les héros d'un dessin animé
 * ou d'un anime. Les visages de ces personnages ne ressemblent pas aux photos de leurs comédiens (voix, capture de
 * mouvement) : on compare donc chaque tête de l'image à des images du personnage lui-même (wikis Fandom, AniList, images
 * TMDB du titre, voir charRefs.ts). Chargé à la demande, jamais au démarrage.
 *
 * Les images de référence ne sont jamais affichées ni gardées : seules leurs empreintes restent en mémoire, le temps de
 * la lecture (forgetChars à la fermeture). L'image en pause n'est ni gardée ni envoyée. Les modèles tournent dans un
 * travailleur (charWorker.ts) : la page et la vidéo restent fluides, et tout s'arrête dès qu'on referme ou reprend.
 */
import { charLikeness, DINO_URL, EMB_SIZE, HEAD_SIZE, HEADS_URL, headSquare, parseHeads, pooled, rankChars, rgbaToChw, verdict, type CharPrints, type HeadBox } from './charModel';
import { overlapRatio, type CastPerson, type FaceBox, type FaceMatch } from './match';
import { netFetch } from './net';

/** Images d'un personnage : `named`, image du personnage lui-même (wiki, AniList) ; sinon image du titre où il figure. */
export interface CharImage { url: string; named: boolean }
/** Personnage à reconnaître : `person` est l'affichage (nom du personnage, comédien en rôle) avec l'identifiant TMDB du comédien. */
export interface CharRef { key: string; person: CastPerson; images: CharImage[] }

/** Têtes comparées au plus sur une image en pause (les plus sûres) : chacune coûte une empreinte. */
const MAX_PAUSE_HEADS = 4;
/** Images par personnage au plus. */
const MAX_IMAGES = 8;
/** Pause entre deux images pendant la préparation en arrière-plan : la lecture passe avant. */
const WARM_GAP_MS = 200;
/**
 * Pause avant la fin de la préparation (tout début de lecture) : au plus ce temps à préparer les personnages manquants,
 * puis la comparaison se fait avec ce qui est prêt (cible : réponse en moins de 10 s).
 */
const COLD_BUDGET_MS = 6000;
/** Tête qui recouvre un visage humain déjà analysé (comédien en chair et en os) : laissée à la reconnaissance des visages. */
const FACE_OVERLAP = 0.3;

export class CharAborted extends Error {
  constructor() { super('char-aborted'); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- Travailleur ----------

interface Reply { id: number; ok: boolean; out?: Float32Array; dims?: number[]; error?: string }

let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let seq = 0;
const waiting = new Map<number, { resolve(r: Reply): void; reject(e: Error): void }>();
/** Une inférence à la fois : le moteur WebAssembly n'en mène pas deux de front. */
let chain: Promise<unknown> = Promise.resolve();

function startWorker(): Worker {
  const w = new Worker(new URL('./charWorker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<Reply>) => {
    const job = waiting.get(e.data.id);
    if (!job) return;
    waiting.delete(e.data.id);
    if (e.data.ok) job.resolve(e.data);
    else job.reject(new Error(e.data.error || 'char-worker'));
  };
  w.onerror = () => {
    for (const job of waiting.values()) job.reject(new Error('char-worker'));
    waiting.clear();
  };
  return w;
}

interface Models { dino: ArrayBuffer; heads: ArrayBuffer }

function call(op: 'load' | 'embed' | 'heads', data?: Float32Array, models?: Models): Promise<Reply> {
  const run = chain.then(() => new Promise<Reply>((resolve, reject) => {
    if (!worker) worker = startWorker();
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, op, data, models }, data ? [data.buffer] : models ? [models.dino, models.heads] : []);
  }));
  chain = run.catch(() => undefined);
  return run;
}

const MODEL_CACHE = 'laststream-char-models-v1';

/** Modèle depuis le cache du navigateur, sinon téléchargé (port réseau du domaine) puis mis en cache. */
export async function charModel(url: string): Promise<ArrayBuffer> {
  const cache = await openModelCache();
  const hit = cache ? await cache.match(url).catch(() => undefined) : undefined;
  if (hit) return hit.arrayBuffer();
  const res = await netFetch(url, { mode: 'cors', credentials: 'omit' });
  if (!res.ok) throw new Error('model-http-' + res.status);
  const buf = await res.arrayBuffer();
  if (cache) await cache.put(url, new Response(buf.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } })).catch(() => {});
  return buf;
}

async function openModelCache(): Promise<Cache | null> {
  try { return typeof caches === 'undefined' ? null : await caches.open(MODEL_CACHE); } catch { return null; }
}

/** Charge les deux modèles (environ 34 Mo la première fois, puis depuis le cache du navigateur). */
export function prepareChars(): Promise<void> {
  if (!ready) {
    ready = Promise.all([charModel(DINO_URL), charModel(HEADS_URL)])
      .then(([dino, heads]) => call('load', undefined, { dino, heads }))
      .then(() => undefined);
    ready.catch(() => { ready = null; });
  }
  return ready;
}

// ---------- Pixels ----------

function canvas(w: number, h: number): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('no-canvas');
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

type Src = HTMLCanvasElement | HTMLImageElement;
const sizeOf = (s: Src) => ({ width: s instanceof HTMLImageElement ? s.naturalWidth : s.width, height: s instanceof HTMLImageElement ? s.naturalHeight : s.height });

/** Empreinte DINOv2 d'une zone de l'image (toute l'image par défaut), ramenée à 224 × 224. */
async function embed(src: Src, zone?: { x: number; y: number; width: number; height: number }): Promise<Float32Array> {
  const { width, height } = sizeOf(src);
  const z = zone || { x: 0, y: 0, width, height };
  const ctx = canvas(EMB_SIZE, EMB_SIZE);
  ctx.drawImage(src, z.x, z.y, z.width, z.height, 0, 0, EMB_SIZE, EMB_SIZE);
  const px = ctx.getImageData(0, 0, EMB_SIZE, EMB_SIZE).data;
  const r = await call('embed', rgbaToChw(px, EMB_SIZE, EMB_SIZE, true));
  const tokens = r.dims?.[1] ?? (r.out as Float32Array).length / 384;
  return pooled(r.out as Float32Array, tokens);
}

/** Têtes humaines et dessinées de l'image, dans ses coordonnées. */
async function headsIn(src: Src): Promise<HeadBox[]> {
  const { width, height } = sizeOf(src);
  const scale = HEAD_SIZE / Math.max(width, height);
  const ctx = canvas(HEAD_SIZE, HEAD_SIZE);
  ctx.fillStyle = 'rgb(114,114,114)';
  ctx.fillRect(0, 0, HEAD_SIZE, HEAD_SIZE);
  ctx.drawImage(src, 0, 0, Math.round(width * scale), Math.round(height * scale));
  const px = ctx.getImageData(0, 0, HEAD_SIZE, HEAD_SIZE).data;
  const r = await call('heads', rgbaToChw(px, HEAD_SIZE, HEAD_SIZE, false));
  const n = r.dims?.[2] ?? (r.out as Float32Array).length / 5;
  return parseHeads(r.out as Float32Array, n, scale);
}

function loadOnce(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('char-image'));
    img.src = url;
  });
}

/** Image de référence ; un nouvel essai après une seconde (le CDN des wikis répond parfois 503 sans en-tête CORS). */
function loadImage(url: string): Promise<HTMLImageElement> {
  return loadOnce(url).catch(() => sleep(1000).then(() => loadOnce(url)));
}

// ---------- Empreintes des personnages (mémoire de la lecture) ----------

/** Empreintes par personnage, et images déjà traitées (réussies ou non). */
const prints = new Map<string, Float32Array[]>();
const done = new Set<string>();
/** Génération : forgetChars la change, un calcul lancé avant n'écrit plus rien. */
let epoch = 0;
/** Analyse d'une pause en cours : la préparation en arrière-plan attend qu'elle finisse. */
let urgent = 0;

/** Empreintes d'une image de référence : image entière et tête principale ; image du titre : seulement si une seule tête. */
async function imagePrints(image: CharImage): Promise<Float32Array[]> {
  const img = await loadImage(image.url);
  const heads = await headsIn(img);
  const { width, height } = sizeOf(img);
  const [only] = heads;
  if (!image.named) return heads.length === 1 && only ? [await embed(img, headSquare(only, width, height))] : [];
  const out = [await embed(img)];
  if (heads[0]) out.push(await embed(img, headSquare(heads[0], width, height)));
  return out;
}

async function warmOne(ref: CharRef, at: number, alive: () => boolean, background: boolean): Promise<void> {
  for (const image of ref.images.slice(0, MAX_IMAGES)) {
    const id = ref.key + ' ' + image.url;
    if (done.has(id)) continue;
    while (background && urgent && alive()) await sleep(100);
    if (!alive() || at !== epoch) return;
    const got = await imagePrints(image).catch(() => [] as Float32Array[]);
    if (at !== epoch) return;
    done.add(id);
    if (got.length) prints.set(ref.key, [...(prints.get(ref.key) || []), ...got]);
    if (background) await sleep(WARM_GAP_MS);
  }
}

/**
 * Pendant la lecture : empreintes des images de chaque personnage, une image à la fois avec une pause entre deux. Rien
 * n'est affiché. `alive()` faux : on s'arrête (lecteur fermé, onglet caché, lecture d'un autre titre).
 */
export async function warmChars(refs: CharRef[], alive: () => boolean): Promise<void> {
  const at = epoch;
  await prepareChars();
  for (const ref of refs) {
    if (!alive() || at !== epoch) return;
    await warmOne(ref, at, alive, true);
  }
}

const isWarm = (ref: CharRef) => ref.images.slice(0, MAX_IMAGES).every((i) => done.has(ref.key + ' ' + i.url));

/** Choix fait à la main (repli) : la tête de l'image devient une référence du personnage pour le reste de la lecture. */
export function learnChar(key: string, print: Float32Array[]): void {
  if (!print.length) return;
  prints.set(key, [...(prints.get(key) || []), ...print]);
}

/** Fermeture du lecteur : empreintes oubliées, travailleur arrêté (sa mémoire, ~150 Mo, est rendue). */
export function forgetChars(): void {
  epoch++;
  prints.clear();
  done.clear();
  if (worker) worker.terminate();
  worker = null;
  ready = null;
  for (const job of waiting.values()) job.reject(new CharAborted());
  waiting.clear();
  chain = Promise.resolve();
}

// ---------- Pause ----------

export interface CharResult {
  /** Têtes comparées aux personnages, de gauche à droite, au format des visages (le calque les affiche de la même façon). */
  matches: FaceMatch[];
  /** Personnages du plus ressemblant au moins ressemblant à l'image entière (liste des personnages sans tête trouvée). */
  ranking: CastPerson[];
}

export interface CharOptions {
  signal?: AbortSignal;
  /** Visages humains déjà analysés : les têtes qui les recouvrent sont laissées à la reconnaissance des visages. */
  skip?: FaceBox[];
  /**
   * Personnages pas encore préparés : calculés à la pause (dessin animé, par défaut), ou laissés de côté (film en prises de
   * vues réelles : la pause ne doit pas attendre des personnages secondaires).
   */
  warmCold?: boolean;
  /** Avancement de la préparation des personnages pas encore calculés (fait / total). */
  progress?(done: number, total: number): void;
}

/**
 * Têtes de l'image en pause comparées aux personnages : nom donné seulement si le personnage devance nettement le 2e,
 * sinon « non identifié » avec les personnages qui lui ressemblent le plus (à choisir une fois, voir learnChar).
 */
export async function identifyChars(frame: HTMLCanvasElement, refs: CharRef[], opts: CharOptions = {}): Promise<CharResult> {
  const { signal } = opts;
  const alive = () => !(signal && signal.aborted);
  const check = () => { if (!alive()) throw new CharAborted(); };
  urgent++;
  try {
    await prepareChars();
    check();
    const at = epoch;
    // Personnages pas encore préparés (pause tôt dans la lecture) : calculés maintenant, les premiers rôles d'abord.
    const cold = opts.warmCold === false ? [] : refs.filter((r) => !isWarm(r));
    const until = Date.now() + COLD_BUDGET_MS;
    const inTime = () => alive() && Date.now() < until;
    // D'abord une image par personnage (tout le monde a sa chance), puis les autres, tant que le temps le permet.
    for (const pass of [1, MAX_IMAGES]) {
      for (const [i, ref] of cold.entries()) {
        if (!inTime()) break;
        opts.progress?.(i, cold.length);
        await warmOne({ ...ref, images: ref.images.slice(0, pass) }, at, inTime, false);
      }
    }
    check();
    const known: CharPrints[] = refs.map((r) => ({ key: r.key, prints: prints.get(r.key) || [] })).filter((r) => r.prints.length);
    const byKey = new Map(refs.map((r) => [r.key, r.person]));
    if (!known.length) return { matches: [], ranking: [] };
    const skip = opts.skip || [];
    const heads = (await headsIn(frame))
      .filter((h) => !skip.some((f) => overlapRatio(h, f) > FACE_OVERLAP))
      .slice(0, MAX_PAUSE_HEADS);
    check();
    const matches: FaceMatch[] = [];
    for (const h of heads) {
      const v = await embed(frame, headSquare(h, frame.width, frame.height));
      check();
      const ranked = rankChars(v, known);
      const pick = verdict(ranked);
      const candidates = ranked.slice(0, 4).map((c) => ({ person: byKey.get(c.key) as CastPerson, distance: 1 - c.score, likeness: charLikeness(c.score) }));
      matches.push({
        box: { x: h.x, y: h.y, width: h.width, height: h.height },
        person: pick.key ? byKey.get(pick.key) || null : null,
        likely: pick.likely,
        distance: ranked[0] ? 1 - ranked[0].score : 1,
        candidates,
        prints: [v],
        char: true,
      });
    }
    // Sans tête trouvée : l'image entière range les personnages, du plus probable au moins probable.
    const ranking = heads.length ? [] : rankChars(await embed(frame), known).map((c) => byKey.get(c.key) as CastPerson);
    check();
    return { matches: matches.sort((a, b) => a.box.x - b.box.x), ranking };
  } finally {
    urgent--;
  }
}
