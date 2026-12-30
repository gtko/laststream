import { getSensitive } from '../data/sensitivePrefs';
import { isKidProfile } from '../data/auth';
import { escapeHtml } from '../data/format';
import { t as tr } from '../i18n';
import { grabMpvFrame } from './mpvFrame';
import { S } from './sessionState';
import './sensitive.css';
import type { PlayerSession, PlayerUI } from './sessionTypes';

type EngineModule = typeof import('../sensitive/engine');
interface Decision { hidden: boolean; reasons: string[] }
interface Scanner { seeked(): void; stop(): void }
interface SceneGate { reset(): void; state(now: number): Decision; push(flags: string[], now: number): Decision }
type FrameSource = CanvasImageSource & { videoWidth?: number; width?: number };
interface NativeFrame { jpeg?: unknown }
interface SensitiveEngine {
  kind: string;
  state(): { paused: boolean; seeking?: boolean };
  optional(cmd: string, args: unknown): unknown;
  plugin: { addListener(ev: string, fn: (d: NativeFrame | undefined) => void): unknown };
  surface(): FrameSource | null;
  box: HTMLElement;
}
interface SensitiveRun {
  p: PlayerSession;
  engine: SensitiveEngine;
  kind: string;
  mod: EngineModule;
  scanner: Scanner | null;
  layer: HTMLDivElement | null;
  revealed: boolean;
  lastTime: number | null;
  failed: boolean;
  hasPreview: boolean;
  gate: SceneGate | null;
  listener: unknown;
  busy?: boolean;
}

const SIZE = 224;
const SEEK_JUMP_S = 3;

let cur: SensitiveRun | null = null;
let starting = false;

const CATEGORY_LABELS: Record<string, () => string> = {
  nudity: () => tr('nudité'),
  suggestive: () => tr('scène suggestive'),
  blood: () => tr('sang'),
  monster: () => tr('monstre'),
};

function sensitiveLabel(reasons: readonly string[]): string {
  const names = reasons.map((r) => (CATEGORY_LABELS[r] ? CATEGORY_LABELS[r]() : r));
  return names.length ? tr('Scène masquée : {reasons}', { reasons: names.join(', ') }) : tr('Scène masquée');
}

const wanted = () => getSensitive().categories;
const sensitiveActive = () => wanted().length > 0;

function makeLayer(root: HTMLElement): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'lp-sensitive';
  el.hidden = true;
  // eslint-disable-next-line laststream/no-html-sink
  el.innerHTML = '<canvas class="lp-sensitive-img" width="' + SIZE + '" height="' + SIZE + '" aria-hidden="true"></canvas>' +
    '<div class="lp-sensitive-tag" role="status"><span class="lp-sensitive-t"></span>' +
    (isKidProfile() ? '' : '<button type="button" class="lp-sensitive-show">' + escapeHtml(tr('Afficher')) + '</button>') + '</div>';
  const subs = root.querySelector('.lp-subs');
  root.insertBefore(el, subs || null);
  const show = el.querySelector('.lp-sensitive-show');
  if (show) show.addEventListener('click', (e) => { e.stopPropagation(); reveal(); });
  return el;
}

function reveal() {
  if (!cur) return;
  cur.revealed = true;
  paint({ hidden: false, reasons: [] }, undefined);
}

function paint(d: Decision, preview: CanvasImageSource | undefined): void {
  const c = cur;
  if (!c || !c.layer) return;
  const hide = d.hidden && !c.revealed;
  if (!d.hidden) c.revealed = false;
  const mode = getSensitive().mode;
  const surface = c.kind === 'html' ? S.ui && S.ui.video : c.kind === 'av' ? c.engine.box : null;
  if (surface) surface.classList.toggle('is-sensitive', hide && mode === 'blur');
  c.layer.hidden = !hide;
  c.layer.classList.toggle('is-hide', mode === 'hide' || !surface && !preview && !c.hasPreview);
  c.layer.classList.toggle('is-over', !surface);
  if (hide) {
    (c.layer.querySelector('.lp-sensitive-t') as HTMLElement).textContent = sensitiveLabel(d.reasons);
    if (preview && !surface && mode === 'blur') {
      const g = (c.layer.querySelector('canvas') as HTMLCanvasElement).getContext('2d');
      if (g) { g.drawImage(preview, 0, 0, SIZE, SIZE); c.hasPreview = true; }
    }
  }
}

let scratch: HTMLCanvasElement | null = null;
function canvas224(): HTMLCanvasElement {
  if (!scratch) { scratch = document.createElement('canvas'); scratch.width = SIZE; scratch.height = SIZE; }
  return scratch;
}

function rgbaOf(source: CanvasImageSource): Uint8ClampedArray {
  const cv = canvas224();
  const g = cv.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  g.drawImage(source, 0, 0, SIZE, SIZE);
  return g.getImageData(0, 0, SIZE, SIZE).data;
}

function grabVideo() {
  const v = S.ui && S.ui.video;
  if (!v || v.readyState < 2 || !v.videoWidth) return null;
  try {
    return { rgba: new Uint8ClampedArray(rgbaOf(v)) };
  } catch (_) {
    throw new Error('frame-protected');
  }
}

async function grabAv(engine: SensitiveEngine) {
  const s = engine.surface();
  if (!s || !(s.videoWidth || s.width)) return null;
  try {
    return { rgba: new Uint8ClampedArray(rgbaOf(s)) };
  } catch (_) {
    throw new Error('frame-protected');
  }
}

async function grabMpv(engine: SensitiveEngine) {
  const f = await grabMpvFrame(engine as unknown as Parameters<typeof grabMpvFrame>[0], SIZE, 2000);
  const raw = f.rgba;
  const src = document.createElement('canvas');
  src.width = f.width;
  src.height = f.height;
  (src.getContext('2d') as CanvasRenderingContext2D).putImageData(new ImageData(raw, f.width, f.height), 0, 0);
  return { rgba: new Uint8ClampedArray(rgbaOf(src)), preview: src };
}

async function rgbaFromJpeg(b64: string): Promise<Uint8ClampedArray> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  try { return new Uint8ClampedArray(rgbaOf(bmp)); } finally { bmp.close(); }
}

function failed(reason: string): void {
  if (!cur || cur.failed) return;
  cur.failed = true;
  paint({ hidden: false, reasons: [] }, undefined);
  const msg = reason === 'frame-protected'
    ? tr('Cette source ne permet pas l’analyse des images : le floutage des scènes sensibles est inactif.')
    : tr('Le floutage des scènes sensibles n’a pas pu démarrer.');
  announce(msg);
}

function announce(msg: string): void {
  if (S.ui) S.ui.toast(msg, 6000);
}

async function start(p: PlayerSession): Promise<void> {
  starting = true;
  try {
    const mod = await import('../sensitive/engine');
    if (S.P !== p || !sensitiveActive() || (cur && cur.p === p && cur.engine === (p.engine as unknown as SensitiveEngine))) return;
    stopSensitive();
    const engine = p.engine as unknown as SensitiveEngine;
    const kind = engine.kind;
    const c: SensitiveRun = { p, engine, kind, mod, scanner: null, layer: null, revealed: false, lastTime: null, failed: false, hasPreview: false, gate: null, listener: null };
    cur = c;
    if (kind === 'native') {
      c.gate = new (await import('../sensitive/decide')).SceneGate();
      c.listener = engine.plugin.addListener('sensitiveFrame', (d) => { void onNativeSensitiveFrame(engine, d || {}); });
      engine.optional('setSensitive', { enabled: true, mode: getSensitive().mode, fps: mod.SCANS_PER_SECOND, reveal: !isKidProfile() });
      return;
    }
    c.layer = makeLayer((S.ui as PlayerUI).root);
    c.scanner = mod.startScanner({
      grab: () => (kind === 'mpv' ? grabMpv(engine) : kind === 'av' ? grabAv(engine) : Promise.resolve(grabVideo())),
      apply: (d, preview) => { if (cur === c) paint(d, preview); },
      playing: () => { try { const st = engine.state(); return !st.paused && !st.seeking; } catch (_) { return false; } },
      wanted,
      failed: (reason) => { if (cur === c) failed(reason); },
    });
  } catch (_) {
    if (cur && cur.p === p) failed('load');
  } finally {
    starting = false;
  }
}

export function sensitiveTick(p: PlayerSession, st: { time: number; rate?: number }): void {
  if (!sensitiveActive()) { if (cur) stopSensitive(); return; }
  const engine = p.engine as unknown as SensitiveEngine;
  if (!cur || cur.p !== p || cur.engine !== engine) {
    if (!starting && !(cur && cur.failed && cur.p === p && cur.engine === engine)) void start(p);
    return;
  }
  const prev = cur.lastTime;
  cur.lastTime = st.time;
  if (prev !== null && Math.abs(st.time - prev) > SEEK_JUMP_S + (st.rate || 1)) sensitiveSeeked();
}

function sensitiveSeeked() {
  if (!cur) return;
  cur.revealed = false;
  if (cur.scanner) cur.scanner.seeked();
  if (cur.gate) { cur.gate.reset(); reply(cur, cur.gate.state(Date.now())); }
}

function reply(c: SensitiveRun, d: Decision): void {
  c.engine.optional('sensitiveResult', { hidden: d.hidden, label: d.hidden ? sensitiveLabel(d.reasons) : '' });
}

async function onNativeSensitiveFrame(engine: SensitiveEngine, d: NativeFrame): Promise<void> {
  const c = cur;
  if (!c || c.engine !== engine || !c.gate || !d || typeof d.jpeg !== 'string' || c.busy) return;
  c.busy = true;
  try {
    const scores = await c.mod.analyzeFrame(await rgbaFromJpeg(d.jpeg));
    if (cur !== c) return;
    const { flagged } = await import('../sensitive/classify');
    reply(c, (c.gate as SceneGate).push(flagged(scores, c.mod.HEADS, wanted()), Date.now()));
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    if (cur === c && reason !== 'sensitive_disposed') {
      c.failed = true;
      engine.optional('setSensitive', { enabled: false });
      announce(tr('Le floutage des scènes sensibles n’a pas pu démarrer.'));
    }
  } finally {
    c.busy = false;
  }
}

export function stopSensitive() {
  const c = cur;
  cur = null;
  if (!c) return;
  if (c.scanner) c.scanner.stop();
  if (c.kind === 'native') {
    c.engine.optional('setSensitive', { enabled: false });
    if (c.listener) Promise.resolve(c.listener as Promise<{ remove(): void } | null>).then((h) => h && h.remove(), () => undefined);
  }
  const video = S.ui && S.ui.video;
  if (video) video.classList.remove('is-sensitive');
  if (c.layer) c.layer.remove();
  c.mod.disposeSensitive();
}
