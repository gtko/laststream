/* Chapitres automatiques (LAST-1737) côté session, chargé à la demande par chapterHub.ts.
 *
 * Sans IA ni service payant, tout sur l'appareil :
 * - une image minuscule par seconde (32 × 18, lecteur du navigateur) ou toutes les deux secondes (mpv de la coque PC) pendant
 *   la lecture, pour repérer les changements de plan (sceneCuts.ts). Seuls l'instant et la force des coupures sont gardés,
 *   en mémoire locale, par fichier ;
 * - les sous-titres (la piste affichée, sinon une piste chargée en silence) pour situer les changements de scène ;
 * - les chapitres nommés du fichier et les repères d'intro / de générique.
 * Le découpage (chapters.ts) est refait toutes les 20 s quand quelque chose a changé. */
import '../styles/chapters.css';
import { S, storeGet, storeSet } from './sessionState';
import { shellHasFrames } from './shell';
import { grabMpvFrame } from './mpvFrame';
import { lowEndDevice } from './lowEnd';
import { fileKey } from './memory';
import { addRange, CutDetector, decodeCuts, encodeCuts, frameSignature, MAX_GAP, mergeCuts } from './sceneCuts';
import { buildChapters, chapterJump, cuesOnVideo } from './chapters';
import { parseSubtitles } from './subs';
import { allSubtitleTracks } from './sessionTracks';
import { formatClock } from './progress';
import { getLocale, t as tr } from '../i18n';
import type { Chapter } from './chapters';
import type { Cut } from './sceneCuts';
import type { Cue } from './subs';
import type { AvEngine } from './avEngine';
import type { PlayerSession, PlayerUI } from './sessionTypes';

/** État du découpage d'une source : coupures vues, plages parcourues, répliques, chapitres affichés. */
interface ChapState {
  url: string | null | undefined;
  key: string;
  cuts: Cut[];
  ranges: Array<[number, number]>;
  det: CutDetector;
  lastT: number | null;
  busy: boolean;
  noFrames: boolean;
  sampledAt: number;
  cues: Cue[];
  cueSig: string;
  silentTrack: Cue[] | null;
  silentTried: boolean;
  changed: boolean;
  builtAt: number;
  savedAt: number;
  unsaved: boolean;
  chapters: Chapter[];
  ctx: CanvasRenderingContext2D | null;
  segSig?: string;
}
type MpvIpcEngine = Parameters<typeof grabMpvFrame>[0];
type ChapSession = PlayerSession & { chap?: ChapState | null };
/** Relevé du moteur utile ici. */
interface TickState { time: number; duration: number; paused?: boolean; seeking?: boolean; buffering?: boolean }
interface SmallFrame { rgba: ArrayLike<number>; w: number; h: number }
/** Interface du lecteur : ouverte pendant la lecture. */
const ui = (): PlayerUI => S.ui as PlayerUI;

const STORE = 'laststream.chapters.v1.';
const INDEX = 'laststream.chapters.v1';
const MAX_FILES = 40;
const W = 32;
const H = 18;
const REBUILD_MS = 20_000;
const SAVE_MS = 45_000;

const KIND_LABEL = (): Record<string, string> => ({ intro: tr('Intro'), recap: tr('Récap'), credits: tr('Générique'), postcredits: tr('Scène post-générique'), preview: tr('Aperçu') });

/** Nom affiché d'un chapitre : titre du fichier, type (intro…), sinon « Scène 4 ». */
export function chapterLabel(c: Chapter): string {
  if (c.title) return c.title;
  if (c.kind !== 'scene') return KIND_LABEL()[c.kind] || '';
  return tr('Scène {n}', { n: c.n });
}

/** Petit condensé d'une chaîne (adresse d'un fichier sans nom) : la clé locale ne garde pas d'adresse en clair. */
function digest(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function keyOf(p: PlayerSession): string {
  const v = (p.view || {}) as { filename?: string; sizeBytes?: number };
  return v.filename ? fileKey(v.filename, v.sizeBytes || 0) : 'u' + digest(String(p.mediaUrl || (p.meta && p.meta.title) || ''));
}

function load(key: string): { cuts: Cut[]; ranges: Array<[number, number]> } {
  try { return decodeCuts(JSON.parse(storeGet(STORE + key) || 'null')); } catch (_) { return { cuts: [], ranges: [] }; }
}

function save(c: ChapState): void {
  if (!c.cuts.length && !c.ranges.length) return;
  storeSet(STORE + c.key, JSON.stringify(encodeCuts(c.cuts, c.ranges)));
  // Liste des fichiers gardés, du plus ancien au plus récent : au-delà de MAX_FILES, les plus anciens sont oubliés.
  let list: string[] = [];
  try { list = JSON.parse(storeGet(INDEX) || '[]'); } catch (_) { list = []; }
  if (!Array.isArray(list)) list = [];
  list = list.filter((k) => k !== c.key);
  list.push(c.key);
  while (list.length > MAX_FILES) {
    const old = list.shift();
    try { globalThis.localStorage.removeItem(STORE + old); } catch (_) { /* ignoré */ }
  }
  storeSet(INDEX, JSON.stringify(list));
  c.savedAt = Date.now();
  c.unsaved = false;
}

function init(p: ChapSession): void {
  if (p.chap) flush(p);
  const key = keyOf(p);
  const { cuts, ranges } = load(key);
  p.chap = {
    url: p.mediaUrl, key, cuts, ranges, det: new CutDetector(), lastT: null, busy: false, noFrames: false, sampledAt: 0,
    cues: [], cueSig: '', silentTrack: null, silentTried: false, changed: true, builtAt: 0, savedAt: Date.now(), unsaved: false,
    chapters: [], ctx: null,
  };
}

/** Enregistre ce qui n'a pas encore été gardé (changement de source, fermeture). */
export function flush(p: ChapSession | null): void {
  if (p && p.chap && p.chap.unsaved) save(p.chap);
}

/** Retire les chapitres (réglage désactivé). */
export function clear(p: ChapSession | null): void {
  if (p) flush(p);
  if (p && p.chap) p.chap.chapters = [];
  if (S.ui) S.ui.setChapters([]);
}

// ---------- Images ----------

function webFrame(c: ChapState, surface: HTMLVideoElement | HTMLCanvasElement | null): SmallFrame | null {
  const video = surface || (S.ui && S.ui.video);
  if (!video || (surface ? !((surface as HTMLVideoElement).videoWidth || surface.width) : (video as HTMLVideoElement).readyState < 2 || !(video as HTMLVideoElement).videoWidth)) return null;
  if (!c.ctx) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    c.ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!c.ctx) { c.noFrames = true; return null; }
  }
  c.ctx.drawImage(video, 0, 0, W, H);
  // Vidéo d'une autre origine sans CORS : l'image est illisible (SecurityError), on n'insiste pas pour cette source.
  return { rgba: c.ctx.getImageData(0, 0, W, H).data, w: W, h: H };
}

async function mpvFrameSmall(engine: MpvIpcEngine): Promise<SmallFrame> {
  const f = await grabMpvFrame(engine, W, 1500);
  return { rgba: f.rgba, w: f.width, h: f.height };
}

function push(c: ChapState, t: number, img: SmallFrame | null): void {
  if (!img) return;
  const sig = frameSignature(img.rgba, img.w, img.h);
  if (c.lastT !== null && t > c.lastT && t - c.lastT <= MAX_GAP) { c.ranges = addRange(c.ranges, c.lastT, t); c.unsaved = true; }
  c.lastT = t;
  const cut = c.det.push(t, sig);
  if (cut) { c.cuts = mergeCuts(c.cuts, [cut]); c.changed = true; c.unsaved = true; }
}

function sample(p: ChapSession, st: TickState): void {
  const c = p.chap as ChapState; // tick : init juste avant
  if (c.noFrames || c.busy || st.paused || st.seeking || st.buffering || p.reloading) { if (st.seeking) c.lastT = null; return; }
  const eng = p.engine as NonNullable<PlayerSession['engine']>; // tick : moteur présent
  const kind = eng.kind;
  const now = Date.now();
  if (kind === 'html' || kind === 'av') {
    try { push(c, st.time, webFrame(c, kind === 'av' ? (eng as AvEngine).surface() : null)); } catch (_) { c.noFrames = true; }
    return;
  }
  // Appareil modeste : une capture toutes les 2 s occupait jusqu'à un cœur entier et la mémoire de la box.
  if (kind === 'mpv' && shellHasFrames() && !lowEndDevice() && (eng as MpvIpcEngine).ipc) {
    if (now - c.sampledAt < 1900) return;
    c.sampledAt = now;
    c.busy = true;
    const t = st.time;
    mpvFrameSmall(eng as MpvIpcEngine).then((img) => { if (p.chap === c) push(c, t, img); }).catch(() => undefined).finally(() => { c.busy = false; });
    return;
  }
  // Lecteur natif Android, TV : pas d'image à lire, les sous-titres seuls servent.
  c.noFrames = true;
}

// ---------- Sous-titres ----------

/** Piste à lire en silence pour découper quand aucun sous-titre n'est affiché : langue de l'interface, puis anglais, puis la première. */
function pickSilentTrack(): { url: string; lang?: string } | null {
  let tracks: Array<{ url: string; lang?: string }> = [];
  try { tracks = allSubtitleTracks().filter((t) => typeof t.url === 'string' && /^(https?:|blob:)/.test(t.url)) as Array<{ url: string; lang?: string }>; } catch (_) { return null; }
  const loc = String(getLocale() || 'fr').slice(0, 2).toLowerCase();
  const lang = (t: { lang?: string }): string => String(t.lang || '').slice(0, 2).toLowerCase();
  return tracks.find((t) => lang(t) === loc) || tracks.find((t) => lang(t) === 'en') || tracks[0] || null;
}

function currentCues(p: PlayerSession): Cue[] | null {
  const s = p.subs;
  if (!s) return null;
  const shown = s.native ? s.nativeCues || [] : s.cues || [];
  if (shown.length) return cuesOnVideo(shown, (s.offset || 0) + (s.shift || 0), s.rate || 1);
  return null;
}

function refreshCues(p: ChapSession): void {
  const c = p.chap as ChapState;
  let cues = currentCues(p);
  if (!cues) {
    if (c.silentTrack) cues = c.silentTrack;
    else if (!c.silentTried) {
      const track = pickSilentTrack();
      if (track) {
        c.silentTried = true;
        fetch(track.url).then((r) => (r.ok ? r.text() : '')).then((text) => {
          if (p.chap !== c || !text) return;
          c.silentTrack = parseSubtitles(text, track.url);
          c.changed = true;
        }).catch(() => undefined);
      }
    }
  }
  cues = cues || [];
  const sig = cues.length + ':' + (cues[0] ? cues[0].start : '') + ':' + (cues.length ? (cues[cues.length - 1] as Cue).end : '');
  if (sig !== c.cueSig) { c.cueSig = sig; c.cues = cues; c.changed = true; }
}

// ---------- Découpage et rendu ----------

function rebuild(p: ChapSession, st: TickState): void {
  const c = p.chap as ChapState;
  const d = st.duration;
  const input = { duration: d, cues: c.cues, cuts: c.cuts, covered: c.ranges, segments: p.segments || [], named: p.fileChapters || [] };
  c.chapters = buildChapters(input);
  c.builtAt = Date.now();
  c.changed = false;
  c.segSig = segSig(p);
  ui().setChapters(c.chapters.map((ch) => ({ from: ch.start / d, to: Math.min(1, ch.end / d), label: chapterLabel(ch), quote: ch.quote || '' })));
}

const segSig = (p: PlayerSession): string => (p.segments || []).map((s) => s.kind + s.start).join() + '|' + (p.fileChapters || []).length;

/** Relevé lent (1 s). */
export function tick(p: ChapSession, st: TickState): void {
  if (!p || !p.engine || !p.view || !(st.duration > 0)) return;
  if (!p.chap || p.chap.url !== p.mediaUrl) init(p);
  const c = p.chap as ChapState;
  sample(p, st);
  refreshCues(p);
  if (segSig(p) !== c.segSig) c.changed = true;
  const now = Date.now();
  // Premier découpage tout de suite, puis au plus toutes les 20 s (les coupures arrivent une à une pendant la lecture).
  if (c.changed && (!c.builtAt || now - c.builtAt > REBUILD_MS)) rebuild(p, st);
  if (c.unsaved && now - c.savedAt > SAVE_MS) save(c);
}

/** Saute à la scène suivante ou précédente ; false s'il n'y a pas de chapitres. */
export function jump(p: ChapSession | null, dir: 1 | -1): boolean {
  const c = p && p.chap;
  if (!c || !c.chapters.length || !p || !p.engine) return false;
  const st = p.engine.state();
  const to = chapterJump(c.chapters, st.time, dir);
  if (!to) { ui().toast(dir > 0 ? tr('Dernière scène') : tr('Première scène'), 1500); return true; }
  p.engine.seek(to.start + 0.05);
  if (c.det) c.det.reset();
  c.lastT = null;
  ui().toast(chapterLabel(to) + ' · ' + formatClock(to.start), 1800);
  return true;
}
