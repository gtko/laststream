/* Vidéo YouTube (#/video/yt/<id>) dans le lecteur officiel (API IFrame, publicités comprises), habillée comme le lecteur
 * des films : retour et titre en haut, barre de lecture et boutons en bas (classes lp-*), sous-titres YouTube en bas de
 * l'image. La position est gardée pour « Reprendre la lecture » (data/videoResume). */
import { getLaterVideos, isLaterVideo, removeLaterVideo } from '../../data/channels';
import { removeVideoResume, saveVideoResume, videoResumeAt } from '../../data/videoResume';
import { SEEN_RATIO, setVideoSeen } from '../../data/videoSeen';
import { intlLocale, t as tr } from '../../i18n';
import { LI } from '../../player/icons';
import { ICON } from '../icons';
import { esc } from '../util';
import { CC_ICON, clock, idleBars, lpBtn, type IdleBars } from './watchChrome';

/** Partie de l'API IFrame de YouTube utilisée ici. */
export interface YtPlayer {
  getCurrentTime(): number;
  getDuration(): number;
  getVideoLoadedFraction?(): number;
  getPlayerState(): number;
  pauseVideo(): void;
  playVideo(): void;
  seekTo(sec: number, allowSeekAhead: boolean): void;
  isMuted(): boolean;
  mute(): void;
  unMute(): void;
  getVolume(): number;
  setVolume(v: number): void;
  loadModule(name: string): void;
  unloadModule(name: string): void;
  destroy(): void;
  getVideoData?(): { title?: string; author?: string };
}

export interface PlayerOpts {
  vars: Record<string, string | number>;
  onReady: (p: YtPlayer) => void;
  onState: (state: number) => void;
  onEnd: () => void;
}

export interface WatchDeps {
  /** Crée le lecteur dans `host` (null si l'API n'a pas pu charger : lecteur intégré simple). */
  create: (host: HTMLElement, id: string, opts: PlayerOpts) => Promise<YtPlayer | null>;
  back: () => void;
}

const CC_KEY = 'laststream.ch.cc';
export const ccPref = (): boolean => { try { return localStorage.getItem(CC_KEY) === '1'; } catch { return false; } };
const PLAYING = 1;
const PAUSED = 2;
const ENDED = 0;

function topHTML(id: string, meta: { t: string; c: string }): string {
  const later = isLaterVideo(id);
  const laterLabel = later ? tr('Retirer de « À regarder plus tard »') : tr('À regarder plus tard');
  return '<div class="lp-top">' + lpBtn('back', LI.back, tr('Retour (Échap)'), { cls: 'lp-close' }) +
    '<div class="lp-heading"><p class="lp-title" data-ch-title>' + esc(meta.t || 'YouTube') + '</p><p class="lp-sub" data-ch-sub>' + esc(meta.c || tr('Lecteur officiel YouTube')) + '</p></div>' +
    '<div class="lp-top-r">' + lpBtn('later', ICON.clock, laterLabel, { extra: ' data-ch-later="' + esc(id) + '" data-ch-t="' + esc(meta.t) + '" data-ch-c="' + esc(meta.c) + '" aria-pressed="' + later + '"' }) +
    '<a class="lp-btn" href="https://www.youtube.com/watch?v=' + esc(id) + '" target="_blank" rel="noopener noreferrer" aria-label="' + esc(tr('Ouvrir sur YouTube')) + '" data-tip="' + esc(tr('Ouvrir sur YouTube')) + '">' + LI.expand + '</a></div></div>';
}

function bottomHTML(): string {
  const cc = ccPref();
  return '<div class="lp-bottom"><div class="lp-seek" data-yt-seek role="slider" tabindex="0" aria-label="' + esc(tr('Position')) + '" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0">' +
    '<div class="lp-track"><span class="lp-buf"></span><span class="lp-played"></span></div><span class="lp-thumb"></span></div>' +
    '<div class="lp-row"><div class="lp-grp">' + lpBtn('toggle', LI.pause, tr('Lecture / pause (Espace)'), { extra: ' data-role="play"' }) +
    lpBtn('back10', LI.back10, tr('Reculer de 10 s')) + lpBtn('fwd10', LI.fwd10, tr('Avancer de 10 s')) +
    '<span class="lp-vol">' + lpBtn('mute', LI.vol, tr('Couper le son (M)'), { extra: ' data-role="mute"' }) +
    '<input class="lp-vslider" type="range" min="0" max="100" step="5" value="100" aria-label="' + esc(tr('Volume')) + '"></span>' +
    '<span class="lp-time" data-yt-time>0:00 / 0:00</span></div>' +
    '<div class="lp-grp lp-grp-r">' + lpBtn('cc', CC_ICON, tr('Sous-titres (C)'), { extra: ' aria-pressed="' + cc + '"', cls: cc ? 'is-active' : '' }) +
    lpBtn('full', LI.full, tr('Plein écran (F)'), { extra: ' data-role="full"' }) + '</div></div></div>';
}

/** Page du lecteur : cadre de l'iframe, zone de clic, barres du haut et du bas. */
export function watchHTML(id: string, meta: { t: string; c: string }): string {
  return '<div class="lp ch-lp ch-yt is-ui" role="dialog" aria-modal="true" aria-label="YouTube"><div class="ch-frame" data-ch-frame></div>' +
    '<div class="ch-catch" data-yt="toggle" aria-hidden="true"></div>' + topHTML(id, meta) +
    '<div class="lp-center">' + lpBtn('toggle', LI.play, tr('Lecture / pause (Espace)'), { extra: ' data-role="bigplay"', cls: 'lp-big lp-huge' }) + '</div>' +
    bottomHTML() + '</div>';
}

const isTyping = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !t.matches('.lp-vslider')));

/** Lecteur affiché : état, peinture de la barre, actions des boutons et du clavier. */
class YtWatch {
  player: YtPlayer | null = null;
  playing = false;
  alive = true;
  saveAt = 0;
  readonly tick: number;
  readonly bars: IdleBars;
  readonly meta: { t: string; c: string };

  constructor(readonly root: HTMLElement, readonly id: string, readonly deps: WatchDeps) {
    const known = getLaterVideos().find((x) => x.id === id);
    this.meta = { t: known?.t ?? '', c: known?.c ?? '' };
    this.bars = idleBars(root, () => !this.playing);
    this.tick = window.setInterval(() => this.paint(), 500);
  }

  q<T extends Element = HTMLElement>(sel: string): T | null { return this.root.querySelector<T>(sel); }

  save(): void {
    const p = this.player;
    if (!p) return;
    const dur = p.getDuration() || 0;
    if (!(dur > 0)) return;
    const pos = p.getCurrentTime() || 0;
    saveVideoResume({ id: this.id, t: this.meta.t, c: this.meta.c, pos, dur });
    // Regardée à 90 % (écran de fin et générique compris) : cochée « Vu » sur toutes les cartes et les autres appareils.
    if (pos / dur >= SEEN_RATIO) void setVideoSeen(this.id, true).catch(() => undefined);
  }

  paint(): void {
    const p = this.player;
    if (!p) return;
    const cur = p.getCurrentTime() || 0;
    const dur = p.getDuration() || 0;
    const pct = dur ? Math.min(100, (cur / dur) * 100) : 0;
    const width = (sel: string, v: number): void => { const el = this.q(sel); if (el) el.style.width = v + '%'; };
    width('.lp-played', pct);
    const thumb = this.q('.lp-thumb');
    if (thumb) thumb.style.left = pct + '%';
    if (p.getVideoLoadedFraction) width('.lp-buf', Math.min(100, p.getVideoLoadedFraction() * 100));
    const time = this.q('[data-yt-time]');
    if (time) time.textContent = clock(cur) + ' / ' + clock(dur);
    const seek = this.q('[data-yt-seek]');
    seek?.setAttribute('aria-valuemax', String(Math.round(dur)));
    seek?.setAttribute('aria-valuenow', String(Math.round(cur)));
    seek?.setAttribute('aria-valuetext', clock(cur));
    if (Date.now() - this.saveAt > 5000) { this.saveAt = Date.now(); this.save(); }
  }

  setPlaying(on: boolean): void {
    this.playing = on;
    this.root.classList.toggle('is-paused', !on);
    this.root.querySelectorAll('[data-yt="toggle"] svg').forEach((svg) => {
      // eslint-disable-next-line laststream/no-html-sink -- icônes fixes (player/icons.ts)
      svg.outerHTML = on ? LI.pause : LI.play;
    });
    if (!on) { this.bars.wake(); this.save(); }
  }

  toggle(): void {
    const p = this.player;
    if (!p) return;
    if (p.getPlayerState() === PLAYING) p.pauseVideo(); else p.playVideo();
  }

  seekBy(d: number): void {
    const p = this.player;
    if (!p) return;
    p.seekTo(Math.max(0, (p.getCurrentTime() || 0) + d), true);
    this.paint();
  }

  seekAt(clientX: number): void {
    const track = this.q('.lp-track');
    const p = this.player;
    if (!p || !track) return;
    const r = track.getBoundingClientRect();
    const ratio = r.width ? Math.max(0, Math.min(1, (clientX - r.left) / r.width)) : 0;
    p.seekTo(ratio * (p.getDuration() || 0), true);
    this.paint();
  }

  paintVol(): void {
    const p = this.player;
    if (!p) return;
    const muted = p.isMuted();
    const b = this.q('[data-yt="mute"]');
    // eslint-disable-next-line laststream/no-html-sink -- icônes fixes (player/icons.ts)
    if (b) b.innerHTML = muted ? LI.mute : LI.vol;
    const sl = this.q<HTMLInputElement>('.lp-vslider');
    if (sl) sl.value = String(muted ? 0 : p.getVolume());
  }

  toggleMute(): void {
    const p = this.player;
    if (!p) return;
    if (p.isMuted()) p.unMute(); else p.mute();
    window.setTimeout(() => this.paintVol(), 50);
  }

  setVolume(v: number): void {
    const p = this.player;
    if (!p) return;
    p.setVolume(v);
    if (v === 0) p.mute(); else if (p.isMuted()) p.unMute();
    window.setTimeout(() => this.paintVol(), 50);
  }

  setCc(on: boolean): void {
    try { localStorage.setItem(CC_KEY, on ? '1' : '0'); } catch { /* réglage gardé pour cette vidéo */ }
    const b = this.q('[data-yt="cc"]');
    b?.setAttribute('aria-pressed', String(on));
    b?.classList.toggle('is-active', on);
    try { if (on) this.player?.loadModule('captions'); else this.player?.unloadModule('captions'); } catch { /* sous-titres indisponibles */ }
  }

  fullscreen(): void {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void this.root.requestFullscreen?.()?.catch(() => undefined);
  }

  /** Titre et chaîne lus dans le lecteur (plus fiables que ceux gardés avec « À regarder plus tard »). */
  ready(p: YtPlayer): void {
    if (!this.alive) return;
    this.player = p;
    const data = p.getVideoData?.();
    if (data?.title) {
      this.meta.t = data.title;
      this.meta.c = data.author || this.meta.c;
      const t = this.q('[data-ch-title]');
      const s = this.q('[data-ch-sub]');
      if (t) t.textContent = data.title;
      if (s) s.textContent = this.meta.c || 'YouTube';
      document.title = data.title + ' · Laststream';
      this.root.querySelectorAll('[data-ch-later]').forEach((b) => { b.setAttribute('data-ch-t', this.meta.t); b.setAttribute('data-ch-c', this.meta.c); });
    }
    this.paintVol();
    this.paint();
  }

  state(st: number): void {
    if (st === PLAYING) this.setPlaying(true);
    else if (st === PAUSED || st === ENDED) this.setPlaying(false);
  }

  ended(): void {
    // Une vidéo vue en entier quitte « À regarder plus tard » et « Reprendre la lecture », comme un film.
    void removeLaterVideo(this.id).catch(() => undefined);
    void setVideoSeen(this.id, true).catch(() => undefined);
    removeVideoResume(this.id);
  }

  readonly actions: Record<string, () => void> = {
    back: () => this.deps.back(),
    toggle: () => this.toggle(),
    back10: () => this.seekBy(-10),
    fwd10: () => this.seekBy(10),
    mute: () => this.toggleMute(),
    cc: () => this.setCc(this.q('[data-yt="cc"]')?.getAttribute('aria-pressed') !== 'true'),
    full: () => this.fullscreen(),
  };

  readonly keys: Record<string, () => void> = {
    ' ': () => this.toggle(), k: () => this.toggle(),
    ArrowLeft: () => this.seekBy(-10), j: () => this.seekBy(-10),
    ArrowRight: () => this.seekBy(10), l: () => this.seekBy(10),
    m: () => this.toggleMute(),
    f: () => this.fullscreen(),
    c: () => this.actions.cc?.(),
  };

  readonly onClick = (e: MouseEvent): void => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    if (t.closest('[data-yt-seek]')) { this.seekAt(e.clientX); return; }
    const act = t.closest('[data-yt]')?.getAttribute('data-yt') ?? '';
    this.actions[act]?.();
  };

  readonly onInput = (e: Event): void => {
    if (e.target instanceof HTMLInputElement && e.target.matches('.lp-vslider')) this.setVolume(Number(e.target.value));
  };

  readonly onKey = (e: KeyboardEvent): void => {
    if (isTyping(e.target)) return;
    this.bars.wake();
    if (e.key === 'Escape' || e.key === 'Backspace') {
      e.preventDefault();
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined); else this.deps.back();
      return;
    }
    // Espace sur un bouton : le bouton s'en charge.
    if (e.key === ' ' && e.target instanceof Element && e.target.closest('button,a')) return;
    const run = this.keys[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (run) { e.preventDefault(); run(); }
  };

  destroy(): void {
    this.alive = false;
    this.save();
    window.clearInterval(this.tick);
    this.bars.stop();
    document.removeEventListener('keydown', this.onKey);
    if (document.fullscreenElement === this.root) void document.exitFullscreen().catch(() => undefined);
    try { this.player?.destroy(); } catch { /* lecteur déjà parti */ }
  }
}

/** Monte le lecteur de la vidéo `id` dans `host` ; renvoie la fonction de nettoyage. */
export function mountYoutubeWatch(host: HTMLElement, id: string, deps: WatchDeps): () => void {
  const known = getLaterVideos().find((x) => x.id === id);
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc()
  host.innerHTML = watchHTML(id, { t: known?.t ?? '', c: known?.c ?? '' });
  const root = host.querySelector<HTMLElement>('.ch-lp');
  const frame = host.querySelector<HTMLElement>('[data-ch-frame]');
  if (!root || !frame) return () => undefined;
  const w = new YtWatch(root, id, deps);
  void deps.create(frame, id, {
    vars: { controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, cc_load_policy: ccPref() ? 1 : 0, hl: intlLocale().slice(0, 2), start: videoResumeAt(id) },
    onReady: (p) => w.ready(p),
    onState: (st) => w.state(st),
    onEnd: () => w.ended(),
  }).then((p) => {
    if (!w.alive) { try { p?.destroy(); } catch { /* déjà parti */ } } else if (p) w.player = p; else root.classList.add('is-fallback');
  });
  document.addEventListener('keydown', w.onKey);
  root.addEventListener('click', w.onClick);
  root.addEventListener('input', w.onInput);
  // TV : la télécommande arrive sur Lecture / pause (OK met en pause, gauche / droite avancent) ; ailleurs sur Retour.
  const tv = document.documentElement.dataset.device === 'tv';
  root.querySelector<HTMLElement>(tv ? '[data-role="play"]' : '[data-yt="back"]')?.focus({ preventScroll: true });
  return () => w.destroy();
}
