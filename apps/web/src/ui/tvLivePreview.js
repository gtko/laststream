/* Aperçu vivant de la chaîne mise à la une (espace TV, #/tele) : le direct tourne, muet, à la place de l'image du programme.
 * Le flux est lu directement par le navigateur (hls.js ou lecteur natif), comme le lecteur plein écran : aucun relais.
 * Échec, CORS, flux trop lent ou économiseur de données : l'image du guide reste affichée, sans message. */
import { tvHlsUrl } from '../data/lt';
import { REDUCE, STILL, ambientOn } from './constants.js';
import { normChannel } from './tv.js';

/** Délai maximum avant la première image ; au-delà, l'aperçu est abandonné. */
const START_MS = 12000;

/** @type {{ playId: string, video: HTMLVideoElement, hls: any, timer: number, io: IntersectionObserver | null } | null} */
let cur = null;

/** Sources lisibles dans une page web : flux https directs (ou signés par le serveur), dans l'ordre d'essai. */
function previewSources(raw) {
  if (!raw) return [];
  const c = normChannel(raw);
  const own = c.boxOnly ? [] : [{ url: c.url, sig: c.sig, direct: c.direct }].concat(c.alternatives || []);
  return own.filter((s) => s && s.url && (s.sig || (s.direct !== false && /^https:\/\//i.test(s.url))))
    .map((s) => (s.sig ? tvHlsUrl(s) : s.url)).slice(0, 3);
}

export function stopLivePreview() {
  if (!cur) return;
  clearTimeout(cur.timer);
  if (cur.io) cur.io.disconnect();
  if (cur.hls) { try { cur.hls.destroy(); } catch (_) { /* déjà détruit */ } }
  cur.video.removeAttribute('src');
  try { cur.video.load(); } catch (_) { /* ignoré */ }
  cur.video.remove();
  cur = null;
}

/** Pause hors de l'écran, reprise au retour (le flux reste ouvert, pas de rechargement). */
function watchVisibility(box) {
  if (!cur || typeof IntersectionObserver === 'undefined') return;
  const p = cur;
  if (p.io) p.io.disconnect();
  p.io = new IntersectionObserver(([e]) => {
    if (!e) return;
    if (e.isIntersecting) p.video.play().catch(() => {}); else p.video.pause();
  }, { threshold: 0.2 });
  p.io.observe(box);
}

/**
 * Lance l'aperçu de `playId` dans `box` (.tvh-hero-media). Même chaîne qu'avant (rafraîchissement de la page) :
 * la vidéo déjà ouverte est déplacée dans le nouveau cadre, sans recharger le flux.
 */
export function startLivePreview(box, playId, raw) {
  if (cur && cur.playId === playId) {
    box.appendChild(cur.video);
    if (box.classList) box.classList.toggle('is-playing', cur.video.classList.contains('is-on'));
    cur.video.play().catch(() => {});
    watchVisibility(box);
    return;
  }
  stopLivePreview();
  if (REDUCE || STILL || !ambientOn()) return;
  const srcs = previewSources(raw);
  if (!srcs.length) return;
  const video = document.createElement('video');
  video.className = 'tvh-live';
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute('muted', '');
  video.setAttribute('playsinline', '');
  video.setAttribute('aria-hidden', 'true');
  video.tabIndex = -1;
  box.appendChild(video);
  const p = { playId, video, hls: null, timer: 0, io: null };
  cur = p;
  let idx = 0;
  const alive = () => cur === p;
  const next = () => {
    if (!alive()) return;
    clearTimeout(p.timer);
    if (p.hls) { try { p.hls.destroy(); } catch (_) { /* ignoré */ } p.hls = null; }
    if (idx >= srcs.length) { stopLivePreview(); return; }
    tryOne(srcs[idx++]);
  };
  video.addEventListener('playing', () => {
    if (!alive()) return;
    clearTimeout(p.timer);
    video.classList.add('is-on');
    const host = video.parentElement;
    if (host) host.classList.add('is-playing');
  });
  video.addEventListener('error', () => { if (!p.hls) next(); });
  const tryOne = (url) => {
    p.timer = window.setTimeout(next, START_MS);
    const native = () => { video.src = url; video.play().catch(() => {}); };
    if (!/\.m3u8(\?|$)/i.test(url) && !/tv\/hls/.test(url) && /\.(mp4|webm)(\?|$)/i.test(url)) { native(); return; }
    import('hls.js').then((m) => {
      if (!alive()) return;
      const H = m.default;
      if (H && H.isSupported()) {
        // Petit tampon : un aperçu, pas une lecture (moins de données consommées).
        const h = new H({ maxBufferLength: 8, maxMaxBufferLength: 12, capLevelToPlayerSize: true, startLevel: 0, manifestLoadingMaxRetry: 1, levelLoadingMaxRetry: 2, fragLoadingMaxRetry: 2 });
        p.hls = h;
        h.on(H.Events.ERROR, (_e, d) => { if (d && d.fatal) next(); });
        h.on(H.Events.MANIFEST_PARSED, () => { video.play().catch(() => {}); });
        h.loadSource(url);
        h.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) native();
      else next();
    }).catch(() => next());
  };
  next();
  watchVisibility(box);
}
