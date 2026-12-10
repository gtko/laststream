/* Port du prototype (voir tools/port-prototype.mjs). */
import { FICHE_IDLE_MS, REDUCE, STILL, ambientOn } from './constants.js';
import { detailEl, modal } from './dom.js';
import { ambientSrc, fitPreview, noCaptions, paintSound, postYT, setPreviewSound } from './preview.js';
import { textFade } from './playback';
import { guardAmbient, hideTrailerButtons } from './trailerFallback';
import { fullTrailerAllowed } from '../player/playerState';
import { esc } from './util';
import { t } from '../i18n';

/** Enchaînement bande-annonce → lecture (trailerPlay). */
interface AutoChain { start(): void; attach(iframe: HTMLIFrameElement): void; stop(): void }
interface HeroVideo {
  bg: Element; key: string; vo: boolean; wrap: HTMLDivElement | null; iframe: HTMLIFrameElement | null;
  io: IntersectionObserver | null; ro: ResizeObserver | null; muted: boolean; inView: boolean; ready: boolean;
  timer: ReturnType<typeof setTimeout> | undefined; unfade: (() => void) | null; unguard: (() => void) | null; auto: AutoChain | null;
}

let fv: HeroVideo | null = null;
// ---------- Fiche : vidéo d'ambiance ----------
export function heroVideoStop(): void {
  if (!fv) return;
  clearTimeout(fv.timer);
  if (fv.io) fv.io.disconnect();
  if (fv.ro) fv.ro.disconnect();
  if (fv.unfade) fv.unfade();
  if (fv.unguard) fv.unguard();
  if (fv.auto) fv.auto.stop();
  if (fv.wrap) fv.wrap.remove();
  fv = null;
}

/**
 * `auto` : enchaînement bande-annonce → lecture (trailerPlay.js), ou null. Sans enchaînement, la bande-annonce boucle ;
 * avec, elle s'arrête à sa fin pour que la lecture prenne la suite.
 */
export function heroVideoSetup(m: { trailer?: string; trailerVO?: boolean; trailers?: unknown }, auto: AutoChain | null = null): void {
  heroVideoStop();
  if (!m.trailer || REDUCE || STILL || !ambientOn()) return;
  const root = detailEl as HTMLElement;
  const bg = root.querySelector('.f-bg');
  const hero = root.querySelector('.f-first');
  if (!bg || !hero) return;
  fv = { bg, key: m.trailer, vo: !!m.trailerVO, wrap: null, iframe: null, io: null, ro: null, muted: true, inView: true, ready: false, timer: undefined, unfade: null, unguard: null, auto };
  const me: HeroVideo = fv;
  const tried: string[] = [m.trailer]; // vidéos essayées : leurs boutons partent si aucune ne marche
  if (auto) auto.start();
  const mount = () => {
    if (fv !== me) return;
    if (document.hidden) {
      me.timer = setTimeout(mount, 1000);
      return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'f-video';
    wrap.innerHTML = '<iframe title="' + t('Bande-annonce en arrière-plan, sans son') + '" tabindex="-1" allow="autoplay; encrypted-media" src="' + esc(ambientSrc(me.key, !auto)) + '"></iframe>'; // eslint-disable-line laststream/no-html-sink -- adresse échappée par esc
    bg.appendChild(wrap);
    me.wrap = wrap;
    const iframe = wrap.querySelector('iframe') as HTMLIFrameElement;
    me.iframe = iframe;
    noCaptions(iframe);
    const p = { media: bg, iframe };
    const ro = new ResizeObserver(() => fitPreview(p));
    me.ro = ro;
    ro.observe(bg);
    fitPreview(p);
    iframe.addEventListener('load', () => {
      if (fv !== me) return;
      postYT(iframe, 'mute');
      postYT(iframe, 'playVideo');
      me.ready = true;
      // Les textes de la fiche s'estompent pendant la lecture effective de la bande-annonce (playback.js).
      me.unfade = textFade(root, iframe);
      if (auto) auto.attach(iframe);
    }, { once: true });
    // La vidéo n'apparaît (et le bouton son avec elle) qu'une fois la lecture lancée. Vidéo indisponible : candidate
    // suivante ; plus aucune, le fond reste fixe, l'enchaînement sur la lecture est abandonné et les boutons partent.
    me.unguard = guardAmbient(iframe, m, me.key, {
      srcFor: (k: string) => ambientSrc(k, !auto),
      onReveal: () => {
        if (fv !== me) return;
        requestAnimationFrame(() => wrap.classList.add('is-on'));
        const btn = root.querySelector<HTMLElement>('[data-fsound]');
        if (btn) { btn.hidden = false; if (me.vo) btn.dataset.vo = '1'; else delete btn.dataset.vo; }
      },
      onSwap: (next: { key: string; vo: boolean }) => {
        if (me.wrap) me.wrap.classList.remove('is-on');
        me.key = next.key;
        me.vo = !!next.vo;
        tried.push(next.key);
        root.querySelectorAll<HTMLElement>('.btn-round[data-vid]').forEach((b) => {
          b.dataset.vid = next.key;
          if (next.vo) b.dataset.vo = '1'; else delete b.dataset.vo;
        });
      },
      onReload: () => {
        if (fv !== me) return;
        postYT(iframe, 'mute');
        postYT(iframe, 'playVideo');
      },
      onExhausted: () => {
        if (fv !== me) return;
        heroVideoStop();
        hideTrailerButtons(root, tried);
      },
    });
  };
  me.timer = setTimeout(mount, FICHE_IDLE_MS);
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      me.inView = entries[0].isIntersecting;
      heroVideoSync();
    }, { threshold: 0.2 });
    me.io = io;
    io.observe(hero);
  }
}

export function heroVideoSync(): void {
  if (!fv || !fv.ready) return;
  const shouldPlay = fv.inView && !document.hidden && (modal as HTMLElement).hidden && fullTrailerAllowed();
  postYT(fv.iframe, shouldPlay ? 'playVideo' : 'pauseVideo');
}

export function toggleHeroSound(btn: Element): void {
  if (!fv || !fv.ready) return;
  fv.muted = !fv.muted;
  setPreviewSound(fv.iframe, !fv.muted, fv.vo);
  if (!fv.muted) postYT(fv.iframe, 'setVolume', [80]);
  paintSound(btn, fv.muted);
}
