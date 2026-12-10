/* Image améliorée dans le navigateur (LAST-1726) : la vidéo est redessinée dans un canevas WebGL2 posé sur le `<video>`,
 * à travers les mêmes shaders que mpv (format des shaders utilisateur de mpv, voir hooks.ts). Chargé à la demande :
 * rien de ce module (ni les shaders) n'est dans le démarrage de l'app.
 *
 * Le `<video>` reste l'élément qui joue (son, sous-titres, contrôles) ; il devient transparent tant que le canevas montre
 * l'image traitée (classe `has-pic` sur le lecteur). Comparer : le canevas n'est visible qu'à droite du curseur. */

import type { PictureProfile } from '../picture';
import { evalRpn, fragmentSource, parseHooks, samplerOf, type HookPass } from './hooks';
import { routableSource } from '../nightPref';
import restoreS from './shaders/anime4k/Anime4K_Restore_CNN_S.glsl?raw';
import upscaleS from './shaders/anime4k/Anime4K_Upscale_CNN_x2_S.glsl?raw';
import deband from './shaders/Laststream_Deband.glsl?raw';
import denoise from './shaders/Laststream_Film_Denoise.glsl?raw';
import sharpen from './shaders/Laststream_Film_Sharpen.glsl?raw';

/** Chaîne de chaque profil. Le navigateur prend les variantes légères (S) d'Anime4K ; mpv, plus rapide, les M. */
const CHAINS: Record<Exclude<PictureProfile, 'modern'>, string[]> = {
  anime: [deband, restoreS, upscaleS],
  film: [denoise, deband, sharpen],
};

/** Au-delà, l'image est déjà fine et le traitement coûterait trop : on garde l'image d'origine. */
const MAX_SOURCE_HEIGHT = 1200;
/** Largeur de rendu maximale du canevas (pixels réels). */
const MAX_CANVAS_WIDTH = 2560;

const VERTEX = '#version 300 es\nin vec2 a_pos;\nout vec2 v_pos;\nvoid main() { v_pos = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }\n';
// Dernière étape : du repère des textures (ligne 0 = haut de l'image) vers le canevas (bas en premier).
const BLIT = '#version 300 es\nprecision highp float;\nin vec2 v_pos;\nout vec4 ls_out;\nuniform sampler2D ls_src;\n' +
  'void main() { ls_out = vec4(clamp(texture(ls_src, vec2(v_pos.x, 1.0 - v_pos.y)).rgb, 0.0, 1.0), 1.0); }\n';

interface Target { tex: WebGLTexture; fb: WebGLFramebuffer | null; w: number; h: number }
interface Prog { prog: WebGLProgram; samplers: Array<[string, WebGLUniformLocation | null]>; sizes: Array<[string, WebGLUniformLocation | null]> }

export type Fit = 'contain' | 'cover' | 'fill';

/** Rectangle de l'image dans le canevas, comme `object-fit` le place dans le `<video>`. */
export function fitRect(fit: Fit, vw: number, vh: number, cw: number, ch: number): { x: number; y: number; w: number; h: number } {
  if (fit === 'fill' || !vw || !vh) return { x: 0, y: 0, w: cw, h: ch };
  const s = fit === 'cover' ? Math.max(cw / vw, ch / vh) : Math.min(cw / vw, ch / vh);
  const w = Math.round(vw * s);
  const h = Math.round(vh * s);
  return { x: Math.round((cw - w) / 2), y: Math.round((ch - h) / 2), w, h };
}

export class PictureGL {
  readonly gl: WebGL2RenderingContext;
  private readonly floatTargets: boolean;
  private passes: HookPass[] = [];
  private progs = new Map<HookPass, Prog | null>();
  private blit: Prog;
  private quad: WebGLBuffer;
  private source: WebGLTexture;
  private pool = new Map<string, Target>();

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('webgl2-unavailable');
    this.gl = gl;
    // Les réseaux d'Anime4K passent par des valeurs négatives : textures intermédiaires flottantes.
    this.floatTargets = !!gl.getExtension('EXT_color_buffer_float');
    this.quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.source = this.newTexture();
    const blit = this.compile(BLIT, ['src'], []);
    if (!blit) throw new Error('webgl2-blit');
    this.blit = blit;
  }

  /** Profil disponible sur ce GPU (Anime4K demande des cibles flottantes). */
  supports(profile: PictureProfile): boolean {
    return profile === 'modern' || profile === 'film' || this.floatTargets;
  }

  setProfile(profile: PictureProfile | null): boolean {
    if (!profile || profile === 'modern') { this.passes = []; return true; }
    if (!this.supports(profile)) return false;
    this.passes = CHAINS[profile].flatMap(parseHooks);
    // Compilation tout de suite : un shader refusé par ce GPU rend le profil indisponible plutôt qu'une image noire.
    return this.passes.every((p) => this.program(p) !== null);
  }

  get active(): boolean { return this.passes.length > 0; }

  private newTexture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  /** Cible de rendu réutilisée d'une image à l'autre (une par nom de sortie et par passe). */
  private target(key: string, w: number, h: number): Target {
    const gl = this.gl;
    let t = this.pool.get(key);
    if (t && t.w === w && t.h === h) return t;
    if (!t) { t = { tex: this.newTexture(), fb: gl.createFramebuffer(), w: 0, h: 0 }; this.pool.set(key, t); }
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, this.floatTargets ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, this.floatTargets ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
    t.w = w;
    t.h = h;
    return t;
  }

  private compile(fragment: string, binds: string[], sizes: string[]): Prog | null {
    const gl = this.gl;
    const shader = (type: number, src: string): WebGLShader | null => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (gl.getShaderParameter(s, gl.COMPILE_STATUS)) return s;
      console.warn('[picture] shader refusé', gl.getShaderInfoLog(s));
      gl.deleteShader(s);
      return null;
    };
    const vs = shader(gl.VERTEX_SHADER, VERTEX);
    const fs = shader(gl.FRAGMENT_SHADER, fragment);
    if (!vs || !fs) return null;
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, 'a_pos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn('[picture] programme refusé', gl.getProgramInfoLog(prog)); return null; }
    return {
      prog,
      samplers: binds.map((b) => [b, gl.getUniformLocation(prog, samplerOf(b))]),
      sizes: sizes.map((b) => [b, gl.getUniformLocation(prog, b + '_size')]),
    };
  }

  private program(pass: HookPass): Prog | null {
    if (!this.progs.has(pass)) {
      const binds = [...new Set(pass.binds)];
      this.progs.set(pass, this.compile(fragmentSource(pass), binds, binds));
    }
    return this.progs.get(pass) ?? null;
  }

  private draw(p: Prog, inputs: Map<string, Target>, out: { fb: WebGLFramebuffer | null; x: number; y: number; w: number; h: number }): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fb);
    gl.viewport(out.x, out.y, out.w, out.h);
    gl.useProgram(p.prog);
    p.samplers.forEach(([name, loc], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, inputs.get(name)!.tex);
      gl.uniform1i(loc, i);
    });
    p.sizes.forEach(([name, loc]) => { const t = inputs.get(name)!; gl.uniform2f(loc, t.w, t.h); });
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /**
   * Envoie l'image courante de la vidéo au GPU. Lève `SecurityError` pour un média d'une autre origine chargé sans CORS
   * (le navigateur interdit de lire ses pixels).
   */
  upload(video: HTMLVideoElement): boolean {
    const gl = this.gl;
    if (!video.videoWidth || !video.videoHeight) return false;
    gl.bindTexture(gl.TEXTURE_2D, this.source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, video);
    this.pool.set('NATIVE', { tex: this.source, fb: null, w: video.videoWidth, h: video.videoHeight });
    return true;
  }

  /** Passe la dernière image envoyée dans la chaîne et la dessine dans le canevas (`fit` comme le `<video>`). */
  render(fit: Fit): void {
    const gl = this.gl;
    const native = this.pool.get('NATIVE');
    if (!native) return;
    const cw = gl.drawingBufferWidth;
    const ch = gl.drawingBufferHeight;
    const dest = fitRect(fit, native.w, native.h, cw, ch);
    const tex = new Map<string, Target>([['NATIVE', native], ['MAIN', native]]);
    const size = (name: string) => {
      if (name === 'OUTPUT') return { w: dest.w, h: dest.h };
      const t = tex.get(name === 'HOOKED' ? 'MAIN' : name);
      return t ? { w: t.w, h: t.h } : null;
    };
    if (native.h <= MAX_SOURCE_HEIGHT) {
      this.passes.forEach((pass, i) => {
        if (pass.when && !evalRpn(pass.when, size)) return;
        const p = this.program(pass);
        if (!p) return;
        const main = tex.get('MAIN')!;
        const w = Math.max(1, Math.round(pass.width ? evalRpn(pass.width, size) : main.w));
        const h = Math.max(1, Math.round(pass.height ? evalRpn(pass.height, size) : main.h));
        const inputs = new Map(tex);
        inputs.set('HOOKED', main);
        // Une cible par passe : une passe peut lire la texture qu'elle remplace (MAIN, ou un SAVE qui s'écrase lui-même).
        const out = this.target('pass' + i, w, h);
        this.draw(p, inputs, { fb: out.fb, x: 0, y: 0, w, h });
        tex.set(pass.save && pass.save !== 'HOOKED' ? pass.save : 'MAIN', out);
      });
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, cw, ch);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.draw(this.blit, new Map([['src', tex.get('MAIN')!]]), { fb: null, ...dest, y: ch - dest.y - dest.h });
  }

  destroy(): void {
    const ext = this.gl.getExtension('WEBGL_lose_context');
    if (ext) ext.loseContext();
  }
}

type VideoWithFrames = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: () => void) => number;
  cancelVideoFrameCallback?: (id: number) => void;
};

/**
 * Canevas d'image améliorée accroché à un `<video>` : suit chaque image (requestVideoFrameCallback, sinon
 * requestAnimationFrame), la taille affichée et le mode d'affichage (`object-fit`).
 */
export class PictureLayer {
  readonly canvas: HTMLCanvasElement;
  private gl: PictureGL | null = null;
  private frameId = 0;
  private rafId = 0;
  private profile: PictureProfile | null = null;
  private failed = false;
  private resize: ResizeObserver | null = null;
  onUnavailable: (() => void) | null = null;

  constructor(private readonly video: VideoWithFrames) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'lp-pic';
    this.canvas.setAttribute('aria-hidden', 'true');
    video.after(this.canvas);
    if (typeof ResizeObserver !== 'undefined') {
      this.resize = new ResizeObserver(() => this.paint());
      this.resize.observe(video);
    }
    const kick = () => this.paint();
    video.addEventListener('loadeddata', kick);
    video.addEventListener('seeked', kick);
    video.addEventListener('play', () => this.loop());
  }

  /** Profil à appliquer ; false si ce navigateur ou ce GPU ne le peut pas. */
  setProfile(profile: PictureProfile | null): boolean {
    this.profile = profile && profile !== 'modern' ? profile : null;
    if (!this.profile) { this.show(false); return true; }
    try {
      if (!this.gl) this.gl = new PictureGL(this.canvas);
      if (!this.gl.setProfile(this.profile)) { this.profile = null; this.show(false); return false; }
    } catch (_) {
      this.profile = null;
      this.show(false);
      return false;
    }
    this.failed = false;
    this.paint();
    this.loop();
    return true;
  }

  /** Comparer avant / après : part de la largeur (0..1) laissée à l'image d'origine, à gauche ; null pour quitter. */
  setSplit(split: number | null): void {
    const root = this.video.parentElement;
    if (root) root.classList.toggle('is-pic-split', split != null);
    this.canvas.style.clipPath = split == null ? '' : 'inset(0 0 0 ' + (Math.max(0, Math.min(1, split)) * 100).toFixed(2) + '%)';
  }

  private show(on: boolean): void {
    const root = this.video.parentElement;
    if (root) root.classList.toggle('has-pic', on);
    this.canvas.hidden = !on;
  }

  private loop(): void {
    const v = this.video;
    if (!this.profile || this.failed) return;
    if (v.requestVideoFrameCallback) {
      if (this.frameId) return;
      this.frameId = v.requestVideoFrameCallback(() => { this.frameId = 0; this.paint(); this.loop(); });
    } else if (!this.rafId) {
      const step = () => { this.rafId = 0; if (!this.profile || v.paused) return; this.paint(); this.rafId = requestAnimationFrame(step); };
      this.rafId = requestAnimationFrame(step);
    }
  }

  private paint(): void {
    const gl = this.gl;
    const v = this.video;
    if (!gl || !this.profile || this.failed || v.hidden) return;
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    const cw = v.clientWidth;
    const ch = v.clientHeight;
    if (!cw || !ch) return;
    const scale = Math.min(dpr, MAX_CANVAS_WIDTH / cw);
    const w = Math.round(cw * scale);
    const h = Math.round(ch * scale);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    try {
      if (!gl.upload(v)) return;
      gl.render((getComputedStyle(v).objectFit as Fit) || 'contain');
      this.show(true);
    } catch (_) {
      // Média d'une autre origine sans CORS, ou contexte perdu : image d'origine.
      this.failed = true;
      this.show(false);
      if (this.onUnavailable) this.onUnavailable();
    }
  }

  /** Nouvelle source : un échec de la précédente (CORS) ne vaut plus. */
  reset(): void {
    this.failed = false;
    this.show(false);
    if (this.profile) this.loop();
  }

  destroy(): void {
    if (this.frameId && this.video.cancelVideoFrameCallback) this.video.cancelVideoFrameCallback(this.frameId);
    cancelAnimationFrame(this.rafId);
    this.resize?.disconnect();
    this.gl?.destroy();
    this.show(false);
    this.canvas.remove();
  }
}

/** Moteur navigateur vu par l'image améliorée (HtmlEngine d'engines.ts). */
interface HtmlPictureHost {
  video: HTMLVideoElement;
  picture: PictureProfile | null;
  pictureNow: string;
  pic: PictureLayer | null;
  emit(event: string): void;
}

/** Applique le profil du moteur à la source en cours ; hors du moteur pour garder ce code hors du démarrage. */
export function syncHtmlPicture(e: HtmlPictureHost): string {
  const v = e.video;
  const src = v.currentSrc || v.src;
  if (!e.picture) e.pictureNow = 'off';
  else if (src && !routableSource(src, v.crossOrigin, globalThis.location ? location.href : '')) e.pictureNow = 'unavailable';
  else {
    if (!e.pic) {
      e.pic = new PictureLayer(v);
      e.pic.onUnavailable = () => { e.pictureNow = 'unavailable'; e.emit('state'); };
    }
    try { e.pictureNow = e.pic.setProfile(e.picture) ? 'on' : 'unavailable'; } catch (_) { e.pictureNow = 'unavailable'; }
  }
  if (e.pictureNow !== 'on' && e.pic) e.pic.setProfile(null);
  e.emit('state');
  return e.pictureNow;
}
