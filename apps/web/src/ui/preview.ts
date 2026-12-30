/* Port du prototype (voir tools/port-prototype.mjs). */
import { silenceYoutubeIframes } from './ytSilence';
import { getDetail } from './catalog';
import { DWELL_MS, FICHE_IDLE_MS, REDUCE, STILL, YT_ORIGIN, ambientOn, isTvLite } from './constants';
import { peekVideoOn } from './device';
import { ICON } from './icons';
import { app, detailEl } from './dom';
import { textFade } from './playback';
import { quietGlide, HERO_QUIET } from './ficheQuiet';
import { guardAmbient, hideTrailerButtons } from './trailerFallback';
import { fullTrailerAllowed, trailersAllowed } from '../player/playerState';
import { state } from './state';
import { t } from '../i18n';

/** Bloc média qui peut recevoir un aperçu (`_visible` : moitié visible d'après l'observateur). */
export type MediaEl = HTMLElement & { _visible?: boolean };
/** Aperçu en cours (un seul à la fois, dans state.preview). */
export interface Preview {
  media: MediaEl;
  wrap: HTMLElement;
  btn: HTMLElement;
  iframe: HTMLIFrameElement;
  muted: boolean;
  vo: boolean;
  ro: ResizeObserver | null;
  unfade: (() => void) | null;
  unglide: (() => void) | null;
  unpair?: () => void;
  unend: (() => void) | null;
  unguard: (() => void) | null;
}
type YtMsg = { event?: string; info?: { playerState?: number } };

let dwellIO: IntersectionObserver | null = null;
// ---------- Aperçu vidéo muet (mise en avant de l'accueil) ----------
export function postYT(iframe: HTMLIFrameElement | null | undefined, func: string, args?: unknown[]) {
  if (iframe && iframe.contentWindow) {
    iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: func, args: args || [] }), YT_ORIGIN);
  }
}

/**
 * Appelle `cb` quand la vidéo YouTube joue vraiment depuis `delayMs` (état 1 de l'API IFrame), une seule fois :
 * au démarrage et pendant le chargement, YouTube superpose titre, chaîne et boutons qu'on ne veut pas montrer.
 * Repli : `fallbackMs` après le chargement si l'iframe ne renvoie aucun état. Renvoie une fonction d'annulation.
 */
export function whenPlaying(iframe: HTMLIFrameElement, cb: () => void, delayMs = 2600, fallbackMs = 6000) {
  let done = false;
  let timer: ReturnType<typeof setTimeout> | 0 = 0;
  const fire = () => { if (!done) { done = true; cleanup(); cb(); } };
  const onMsg = (e: MessageEvent) => {
    if (e.origin !== YT_ORIGIN || e.source !== iframe.contentWindow || typeof e.data !== 'string') return;
    let d: YtMsg | null;
    try { d = JSON.parse(e.data); } catch (_) { return; }
    const st = d && d.info && d.info.playerState;
    if (st === 1 && !timer) timer = setTimeout(fire, delayMs);
    else if (st !== undefined && st !== 1 && timer) { clearTimeout(timer); timer = 0; }
  };
  const fallback = setTimeout(fire, fallbackMs);
  const cleanup = () => { window.removeEventListener('message', onMsg); clearTimeout(timer); clearTimeout(fallback); };
  window.addEventListener('message', onMsg);
  // Abonnement aux événements de l'API IFrame (infoDelivery.playerState).
  try { iframe.contentWindow!.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), YT_ORIGIN); } catch (_) { /* iframe fermée */ }
  return () => { done = true; cleanup(); };
}

/** Appelle `cb` une seule fois quand la vidéo YouTube se termine (état 0 de l'API IFrame). Renvoie une fonction d'annulation. */
export function whenEnded(iframe: HTMLIFrameElement, cb: () => void) {
  const onMsg = (e: MessageEvent) => {
    if (e.origin !== YT_ORIGIN || e.source !== iframe.contentWindow || typeof e.data !== 'string') return;
    let d: YtMsg | null;
    try { d = JSON.parse(e.data); } catch (_) { return; }
    if (d && d.info && d.info.playerState === 0) { window.removeEventListener('message', onMsg); cb(); }
  };
  window.addEventListener('message', onMsg);
  try { iframe.contentWindow!.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), YT_ORIGIN); } catch (_) { /* iframe fermée */ }
  return () => window.removeEventListener('message', onMsg);
}

/** Bouton son (aperçu, fiche, survol) : icône haut-parleur barré quand muet, haut-parleur sinon. Même rendu partout. */
export function paintSound(el: Element, muted: boolean) {
  const btn = el as HTMLElement;
  btn.innerHTML = muted ? ICON.mute : ICON.sound; // eslint-disable-line laststream/no-html-sink -- icônes SVG statiques (icons.ts)
  btn.setAttribute('aria-pressed', String(!muted));
  btn.setAttribute('aria-label', muted ? t('Activer le son') : t('Couper le son'));
  btn.dataset.tip = muted ? t('Activer le son') : t('Couper le son');
}

export function ytSrc(key: string, extra: string) {
  return YT_ORIGIN + '/embed/' + encodeURIComponent(key) + '?' + extra;
}
/** Aperçu muet en boucle, sans sous-titres (voir noCaptions). Sur TV : vq=medium (360p/480p) pour préserver la RAM et le GPU. */
export const ambientSrc = (key: string, loop = true) =>
  ytSrc(key, 'autoplay=1&mute=1&controls=0&loop=' + (loop ? 1 : 0) + '&playlist=' + encodeURIComponent(key) +
    '&modestbranding=1&rel=0&playsinline=1&disablekb=1&iv_load_policy=3&cc_load_policy=0' +
    '&fs=0&enablejsapi=1' +
    (typeof document !== 'undefined' && (document.documentElement.dataset.tvLite || document.documentElement.dataset.device === 'tv') ? '&vq=medium' : '') +
    '&origin=' + encodeURIComponent(location.origin));

/* ---------- Pool unique et persistant d'iframe YouTube (Android TV : 1 seule iframe réutilisée via loadVideoById) ---------- */
let pooledIframe: HTMLIFrameElement | null = null;
let pooledReady = false;
let pooledOnDestroy: (() => void) | null = null;

/** Iframe du pool YouTube actuellement en vie (utile pour les diagnostics et tests). */
export const getYoutubePoolIframe = (): HTMLIFrameElement | null => pooledIframe;

export interface AcquireYoutubeOpts {
  src: string;
  title: string;
  start?: number;
  end?: number;
  onLoad?: (iframe: HTMLIFrameElement) => void;
  onDestroy?: () => void;
}

/**
 * Acquiert l'unique iframe YouTube réutilisable et la monte dans `host`.
 * Si elle existe déjà et est prête, bascule de vidéo via `loadVideoById` (`vq=medium`) sans recréer le lecteur YouTube.
 */
export function acquireYoutubeIframe(host: HTMLElement, videoId: string, opts: AcquireYoutubeOpts): HTMLIFrameElement {
  if (pooledIframe) {
    const prevDestroy = pooledOnDestroy;
    pooledOnDestroy = null;
    prevDestroy?.();
    const iframe = pooledIframe;
    iframe.title = opts.title;
    pooledOnDestroy = opts.onDestroy ?? null;
    const sameHost = iframe.parentElement === host;
    if (!sameHost) {
      const movable = host as HTMLElement & { moveBefore?: (node: Node, ref: Node | null) => void };
      if (typeof movable.moveBefore === 'function' && iframe.isConnected) {
        movable.moveBefore(iframe, null);
      } else {
        host.appendChild(iframe);
        pooledReady = false;
      }
    }
    if (pooledReady) {
      postYT(iframe, 'mute');
      const payload: Record<string, unknown> = { videoId, suggestedQuality: 'medium' };
      if (opts.start != null) payload.startSeconds = opts.start;
      if (opts.end != null) payload.endSeconds = opts.end;
      postYT(iframe, 'loadVideoById', [payload]);
      postYT(iframe, 'setPlaybackQuality', ['medium']);
      postYT(iframe, 'unloadModule', ['captions']);
      queueMicrotask(() => { if (pooledIframe === iframe) opts.onLoad?.(iframe); });
      return iframe;
    }
    iframe.src = opts.src;
    iframe.addEventListener('load', () => {
      if (pooledIframe !== iframe) return;
      pooledReady = true;
      postYT(iframe, 'setPlaybackQuality', ['medium']);
      opts.onLoad?.(iframe);
    }, { once: true });
    return iframe;
  }
  const iframe = document.createElement('iframe');
  iframe.title = opts.title;
  iframe.tabIndex = -1;
  iframe.allow = 'autoplay; encrypted-media';
  iframe.src = opts.src;
  pooledIframe = iframe;
  pooledReady = false;
  pooledOnDestroy = opts.onDestroy ?? null;
  host.appendChild(iframe);
  iframe.addEventListener('load', () => {
    if (pooledIframe !== iframe) return;
    pooledReady = true;
    postYT(iframe, 'setPlaybackQuality', ['medium']);
    opts.onLoad?.(iframe);
  }, { once: true });
  return iframe;
}

/** Met immédiatement en pause l'iframe YouTube active (déplacement D-pad, perte de focus, arrière-plan). */
export function pauseYoutubePool(): void {
  if (pooledIframe) {
    try { postYT(pooledIframe, 'pauseVideo'); } catch (_) { /* iframe fermée */ }
  }
  if (state.preview?.iframe && state.preview.iframe !== pooledIframe) {
    try { postYT(state.preview.iframe, 'pauseVideo'); } catch (_) { /* iframe fermée */ }
  }
}

/** Détruit immédiatement l'iframe YouTube du pool et libère sa mémoire (lancement lecteur vidéo, pression mémoire LMK). */
export function destroyYoutubePool(): void {
  const prevDestroy = pooledOnDestroy;
  pooledOnDestroy = null;
  prevDestroy?.();
  if (pooledIframe) {
    try { postYT(pooledIframe, 'stopVideo'); } catch (_) { /* iframe fermée */ }
    pooledIframe.remove();
    pooledIframe = null;
  }
  pooledReady = false;
  stopPreview();
}

const DPAD_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
if (typeof window !== 'undefined') {
  window.addEventListener('ls-player-starting', () => { destroyYoutubePool(); stopFichePoolPreview(); silenceYoutubeIframes(document); });
  window.addEventListener('ls-trim-memory', () => { destroyYoutubePool(); });
  window.addEventListener('keydown', (e) => {
    if (document.documentElement.dataset.device === 'tv' && DPAD_KEYS.has(e.key)) pauseYoutubePool();
  }, { capture: true, passive: true });
  window.addEventListener('blur', () => {
    if (document.documentElement.dataset.device === 'tv') pauseYoutubePool();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pauseYoutubePool();
  });
}

/**
 * Mode cinéma du héros : son activé → seule la vidéo reste (logo réduit et Lecture en bas à gauche), la barre du haut
 * s'atténue. Sans effet hors du héros (fiche, survol, grille).
 */
function setCinema(iframe: HTMLIFrameElement | null, on: boolean) {
  if (!iframe) return;
  const hero = iframe.closest('.hero');
  if (!hero) return;
  hero.classList.toggle('is-cinema', on);
  if (hero.parentElement) hero.parentElement.classList.toggle('hero-cinema', on);
  if (state.preview && state.preview.iframe === iframe) fitPreview(state.preview);
}

/**
 * Son de l'aperçu (`on` : son activé). Jamais de sous-titres, même en VO (LAST-1716) : le module est retiré à chaque
 * changement, au cas où YouTube l'aurait chargé d'après les préférences du compte. `_vo` reste pour les appelants.
 */
export function setPreviewSound(iframe: HTMLIFrameElement | null, on: boolean, _vo?: boolean) {
  postYT(iframe, on ? 'unMute' : 'mute');
  setCinema(iframe, on);
  postYT(iframe, 'unloadModule', ['captions']);
}

/**
 * Aucun sous-titre sur une bande-annonce (LAST-1716) : `cc_load_policy=0` ne suffit pas quand le compte YouTube impose
 * les sous-titres, on retire donc le module dès que la vidéo joue, à chaque lancement (y compris après un changement de
 * vidéo dans la même iframe). `once` : seulement au premier lancement de chaque vidéo, pour qu'une personne qui les active
 * elle-même avec les commandes les garde après une pause. L'écoute s'arrête d'elle-même quand l'iframe quitte la page.
 * Renvoie une fonction d'arrêt.
 */
export function noCaptions(iframe: HTMLIFrameElement, once = false) {
  let done = false;
  const listen = () => {
    done = false;
    try { iframe.contentWindow!.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), YT_ORIGIN); } catch (_) { /* iframe fermée */ }
  };
  const stop = () => { window.removeEventListener('message', onMsg); iframe.removeEventListener('load', listen); };
  const onMsg = (e: MessageEvent) => {
    if (!iframe.isConnected) { stop(); return; }
    if (e.origin !== YT_ORIGIN || e.source !== iframe.contentWindow || typeof e.data !== 'string') return;
    let d: YtMsg | null;
    try { d = JSON.parse(e.data); } catch (_) { return; }
    if (!(d && (d.event === 'onReady' || (d.info && d.info.playerState === 1)))) return;
    if (once && done) return;
    postYT(iframe, 'unloadModule', ['captions']);
    if (d.event !== 'onReady') done = true;
  };
  window.addEventListener('message', onMsg);
  iframe.addEventListener('load', listen);
  listen();
  return stop;
}

export function fitPreview(p: { media: Element; iframe: HTMLIFrameElement }) {
  const media = p.media as HTMLElement;
  const w0 = media.offsetWidth;
  const h0 = p.iframe.parentElement?.offsetHeight || media.offsetHeight;
  if (!w0 || !h0) return;
  const k = 1.12; // léger débordement : masque les barres YouTube
  const fill = Number(p.iframe.dataset.fill) || 0;
  let w = w0 * k;
  let h = (w * 9) / 16;
  if (h < h0 * Math.max(k, fill)) {
    h = h0 * Math.max(k, fill);
    w = (h * 16) / 9;
  }
  const s = p.iframe.style;
  s.width = w + 'px';
  s.height = h + 'px';
  s.left = (w0 - w) / 2 + 'px';
  // Mise en avant muette (bloc au format 16:9) : centrée, les bandes noires des bandes-annonces au format cinéma se coupent
  // à parts égales. Avec le son (mode cinéma) et ailleurs, ancrée en bas : les sous-titres (bas de l'image) restent
  // visibles, le débordement se coupe en haut.
  const center = fill > 1 || media.classList.contains('hero-bg') && !media.closest('.is-cinema');
  s.top = (center ? (h0 - h) / 2 : h0 - h) + 'px';
}

export function stopPreview() {
  const p = state.preview;
  if (!p) return;
  state.preview = null;
  try { postYT(p.iframe, 'pauseVideo'); } catch (_) { /* déjà fermé */ }
  setCinema(p.iframe, false);
  if (p.ro) p.ro.disconnect();
  if (p.unfade) p.unfade();
  if (p.unglide) p.unglide();
  p.unpair?.();
  if (p.unend) p.unend();
  if (p.unguard) p.unguard();
  p.wrap.remove();
  p.btn.remove();
}

/**
 * Rien ne démarre : fiche ouverte, bandes-annonces coupées (profil, lecteur), ou aperçu des vignettes ouvert
 * (ui/tvPeek.ts, qui a sa propre bande-annonce : celle du bandeau ne démarre pas dessous).
 */
const previewBlocked = () => state.inDetail || !trailersAllowed() || document.documentElement.classList.contains('tv-peek-on');

function pairHero(p: Preview, key: string) {
  const slide = p.media.closest('.hero-slide');
  if (slide) import('./heroPair').then((m) => { if (state.preview === p) p.unpair = m.heroStage(slide, p.iframe, key, () => fitPreview(p)); }, () => {});
}

export async function startPreview(media: MediaEl) {
  if (REDUCE || STILL || !media.isConnected || !ambientOn() || (isTvLite() && !peekVideoOn()) || previewBlocked()) return;
  const item = state.byKey.get(media.dataset.media);
  if (!item) return;
  const d = await getDetail(item);
  if (!d || !d.trailer || !media.isConnected || media._visible === false || previewBlocked()) return;
  stopPreview();
  // Carrousel de l'accueil : la bande-annonce ne boucle pas, sa fin fait passer au titre suivant (évènement « trailerend »).
  const carousel = !!media.closest('[data-hero]');
  const wrap = document.createElement('div');
  wrap.className = 'preview';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'f-round preview-sound';
  btn.setAttribute('data-preview-sound', '');
  if (d.trailerVO) btn.dataset.vo = '1';
  paintSound(btn, true);
  media.appendChild(wrap);
  media.appendChild(btn);
  const p: Preview = { media, wrap, btn, iframe: null as unknown as HTMLIFrameElement, muted: true, vo: !!d.trailerVO, ro: null, unfade: null, unglide: null, unend: null, unguard: null };
  const onLoad = (iframe: HTMLIFrameElement) => {
    if (state.preview !== p) return;
    postYT(iframe, 'mute');
    postYT(iframe, 'playVideo');
    // Accueil : les textes de la diapositive s'estompent pendant la lecture effective (grille : rien à estomper).
    p.unfade = textFade(media.closest<HTMLElement>('.hero-slide'), iframe);
    // Texte estompé : le logo rejoint « Lecture » (mêmes règles que la fiche).
    if (media.closest('.hero-slide')) p.unglide = quietGlide(media.closest('.hero-slide'), HERO_QUIET);
    if (carousel) {
      p.unend = whenEnded(iframe, () => {
        if (state.preview === p) media.dispatchEvent(new CustomEvent('trailerend', { bubbles: true }));
      });
    }
  };
  const iframe = acquireYoutubeIframe(wrap, d.trailer, {
    src: ambientSrc(d.trailer, !carousel),
    title: t('Aperçu vidéo sans son'),
    onLoad,
    onDestroy: () => { if (state.preview === p) stopPreview(); },
  });
  p.iframe = iframe;
  noCaptions(iframe);
  state.preview = p;
  pairHero(p, d.trailer);
  const ro = new ResizeObserver(() => fitPreview(p));
  p.ro = ro;
  ro.observe(media);
  fitPreview(p);
  // L'aperçu n'apparaît qu'une fois la lecture lancée : l'écran d'erreur de YouTube ne se voit jamais. Vidéo indisponible :
  // candidate suivante ; plus aucune, l'aperçu disparaît (le visuel reste) et les boutons « Bande-annonce » aussi.
  p.unguard = guardAmbient(iframe, d, d.trailer, {
    srcFor: (k: string) => ambientSrc(k, !carousel),
    onReveal: () => { if (state.preview === p) requestAnimationFrame(() => wrap.classList.add('is-on')); },
    onSwap: (next) => {
      wrap.classList.remove('is-on');
      p.vo = !!next.vo;
      if (next.vo) btn.dataset.vo = '1'; else delete btn.dataset.vo;
    },
    onReload: () => {
      if (state.preview !== p) return;
      postYT(iframe, 'mute');
      postYT(iframe, 'playVideo');
    },
    onExhausted: () => {
      if (state.preview !== p) return;
      stopPreview();
      hideTrailerButtons(media.closest('.hero-slide') || media);
    },
  });
}

/* ---------- Fiche sur box Android TV : utilise le pool YouTube réutilisable (ON par défaut) ---------- */
interface FichePooled {
  wrap: HTMLDivElement | null;
  ro: ResizeObserver | null;
  io: IntersectionObserver | null;
  unfade: (() => void) | null;
  unguard: (() => void) | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  auto: { start(): void; attach(iframe: HTMLIFrameElement): void; stop(): void } | null;
}
let fichePooled: FichePooled | null = null;

/** Arrête l'aperçu YouTube de la fiche monté via le pool réutilisable. */
export function stopFichePoolPreview(): void {
  if (!fichePooled) return;
  const cur = fichePooled;
  fichePooled = null;
  clearTimeout(cur.timer);
  cur.io?.disconnect();
  cur.ro?.disconnect();
  cur.unfade?.();
  cur.unguard?.();
  cur.auto?.stop();
  cur.wrap?.remove();
}

/**
 * Fiche sur box Android TV (data-tv-lite) : bande-annonce YouTube active par défaut via l'unique iframe réutilisable
 * (`loadVideoById`, `vq=medium`, pause au D-pad, destruction immédiate au lancement lecteur / trim mémoire).
 */
export function startFichePoolPreview(m: { trailer?: string; trailerVO?: boolean; trailers?: unknown }, auto: FichePooled['auto'] = null): void {
  stopFichePoolPreview();
  if (!m.trailer || REDUCE || STILL || !ambientOn() || !fullTrailerAllowed()) return;
  const root = detailEl as HTMLElement;
  const bg = root.querySelector('.f-bg');
  const hero = root.querySelector('.f-first');
  if (!bg || !hero) return;
  const me: FichePooled = { wrap: null, ro: null, io: null, unfade: null, unguard: null, timer: undefined, auto };
  fichePooled = me;
  if (auto) auto.start();
  const mount = () => {
    if (fichePooled !== me) return;
    if (document.hidden) { me.timer = setTimeout(mount, 1000); return; }
    const wrap = document.createElement('div');
    wrap.className = 'f-video';
    bg.appendChild(wrap);
    me.wrap = wrap;
    const iframe = acquireYoutubeIframe(wrap, m.trailer as string, {
      src: ambientSrc(m.trailer as string, !auto),
      title: t('Bande-annonce en arrière-plan, sans son'),
      onLoad: (fr) => {
        if (fichePooled !== me) return;
        postYT(fr, 'mute');
        postYT(fr, 'playVideo');
        me.unfade = textFade(root, fr);
        if (auto) auto.attach(fr);
      },
      onDestroy: () => { if (fichePooled === me) stopFichePoolPreview(); },
    });
    noCaptions(iframe);
    const p = { media: bg, iframe };
    me.ro = new ResizeObserver(() => fitPreview(p));
    me.ro.observe(bg);
    fitPreview(p);
    me.unguard = guardAmbient(iframe, m, m.trailer as string, {
      srcFor: (k: string) => ambientSrc(k, !auto),
      onReveal: () => { if (fichePooled === me) requestAnimationFrame(() => wrap.classList.add('is-on')); },
      onSwap: () => { wrap.classList.remove('is-on'); },
      onReload: () => { if (fichePooled === me) { postYT(iframe, 'mute'); postYT(iframe, 'playVideo'); } },
      onExhausted: () => { if (fichePooled === me) { stopFichePoolPreview(); hideTrailerButtons(root, [m.trailer as string]); } },
    });
  };
  me.timer = setTimeout(mount, FICHE_IDLE_MS);
  if ('IntersectionObserver' in window) {
    me.io = new IntersectionObserver((entries) => {
      if (fichePooled !== me || !pooledIframe) return;
      const play = entries[0]!.isIntersecting && !document.hidden && fullTrailerAllowed();
      postYT(pooledIframe, play ? 'playVideo' : 'pauseVideo');
    }, { threshold: 0.2 });
    me.io.observe(hero);
  }
}

export function cancelDwell() {
  clearTimeout(state.dwell.timer ?? undefined);
  state.dwell.timer = null;
  state.dwell.el = null;
}

export function scheduleDwell(el: MediaEl) {
  cancelDwell();
  if (!trailersAllowed()) return; // lecteur plein écran : aucun aperçu ne démarre
  state.dwell.el = el;
  state.dwell.timer = setTimeout(() => {
    state.dwell.timer = null;
    state.dwell.el = null;
    if (el._visible !== false) startPreview(el);
  }, DWELL_MS);
}

export function onDwell(entries: IntersectionObserverEntry[]) {
  for (const e of entries) {
    const el = e.target as MediaEl;
    el._visible = e.intersectionRatio >= 0.5;
    if (el._visible) {
      if (state.dwell.el !== el && !(state.preview && state.preview.media === el)) scheduleDwell(el);
    } else {
      if (state.dwell.el === el) cancelDwell();
      if (state.preview && state.preview.media === el) stopPreview();
    }
  }
}

export function setupPreviews() {
  if (dwellIO) dwellIO.disconnect();
  dwellIO = null;
  if (REDUCE || STILL || !('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver(onDwell, { threshold: [0, 0.5] });
  dwellIO = io;
  (app as HTMLElement).querySelectorAll('.hero-slide.is-current [data-media], [data-media]:not(.hero-slide *)').forEach((el) => io.observe(el));
}
