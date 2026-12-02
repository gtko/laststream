/* Clip à partager (LAST-1725) : branchement au lecteur. Le bouton « Partager » ouvre le panneau de clip (chargé à la demande)
 * quand la source se relit par plages depuis cet appareil et que WebCodecs est là ; sinon, la fenêtre de partage sociale. */
import { activeCue } from './subs';
import { directFetchRange } from '../thumbs/direct';
import { createRangeFetch, parseDebridUrl } from '../sources/debrid/http';
import { loadAc3Decoder } from '../relay/player/ac3';
import { isCasting } from './sessionCast.js';
import { seekTo } from './sessionActions.js';
import { S } from './sessionState.js';
import { t as tr } from '../i18n';

/** WebCodecs (décodage et encodage vidéo) : Chrome, Edge, Safari 16.4+, WebView2 (Windows), WebView Android. */
const clipSupported = () => typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined';

/**
 * Adresse que la page peut relire par plages : celle que lit le lecteur (lien débridé, serveur de streaming derrière le relais,
 * serveur de médias). Pas de clip pour un flux HLS (TV en direct), un fichier hors ligne, un lecteur externe ni sans durée.
 */
function clipUrlOf(p) {
  if (!p || !p.view || !p.engine || p.local || !p.mediaUrl) return null;
  if (p.choice && p.choice.engine === 'external') return null;
  let u;
  try { u = new URL(p.mediaUrl, location.href); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (/\.m3u8$/i.test(u.pathname)) return null;
  return u.href;
}

export function canClip(p) {
  if (!clipSupported() || isCasting() || !clipUrlOf(p)) return false;
  const d = p.engine.state().duration;
  return Number.isFinite(d) && d > 0;
}

/** Lecture des plages : liens débridés par le transport des miniatures (repli natif sur Windows et Android), le reste par fetch. */
let debridHttp = null;
function fetchRangeOf(url) {
  if (parseDebridUrl(url)) {
    if (!debridHttp) debridHttp = createRangeFetch();
    return directFetchRange(url, debridHttp);
  }
  return directFetchRange(url, (u, init) => fetch(u, init));
}

/** Sous-titre principal affiché, figé à l'ouverture (cues, décalage, vitesse) ; null si le moteur les dessine lui-même. */
function subtitleSnapshot(p) {
  const s = p.subs;
  if (!s || !s.selectedId) return null;
  const kind = p.engine.kind;
  if (kind === 'native' || (s.native && kind === 'mpv')) return null;
  const cues = s.native ? (s.nativeCues || []) : s.cues;
  if (!cues || !cues.length) return null;
  const list = cues.slice();
  const offset = (s.offset || 0) + (s.shift || 0);
  const rate = s.rate || 1;
  return (t) => { const c = activeCue(list, t, offset, rate); return c ? c.text : null; };
}

let previewTimer = 0;
function stopPreview() {
  if (previewTimer) { clearInterval(previewTimer); previewTimer = 0; }
}
function preview(range) {
  stopPreview();
  if (!S.P || !S.P.engine) return;
  const eng = S.P.engine;
  seekTo(range.start);
  eng.play();
  previewTimer = setInterval(() => {
    if (!S.P || S.P.engine !== eng) { stopPreview(); return; }
    const st = eng.state();
    if (st.time >= range.end - 0.05 || st.ended) { eng.pause(); stopPreview(); }
  }, 100);
}

let opening = false;
/** Ouvre le panneau de clip. `sendToFriend` : la fenêtre de partage sociale, proposée en lien secondaire. */
export async function openClip(sendToFriend) {
  const p = S.P;
  if (opening || !p || !canClip(p)) return;
  opening = true;
  try {
    const { openClipView } = await import('./clipView');
    if (S.P !== p) return;
    const url = clipUrlOf(p);
    const st = p.engine.state();
    if (!st.paused) p.engine.pause();
    const subAt = subtitleSnapshot(p);
    const series = p.req && p.req.type === 'tv';
    openClipView({
      root: S.ui.root,
      title: (p.req && p.req.name) || (p.meta && p.meta.title) || 'Laststream',
      season: series && p.cur ? p.cur.season : null,
      episode: series && p.cur ? p.cur.episode : null,
      pos: st.time,
      duration: st.duration,
      hasSubs: !!subAt,
      subtitleAt: subAt || (() => null),
      audioLang: p.audioLang || '',
      fetchRange: fetchRangeOf(url),
      loadAc3: loadAc3Decoder,
      preview,
      stopPreview,
      now: () => (S.P === p && p.engine ? p.engine.state().time : -1),
      toast: (msg) => S.ui.toast(msg, 3500),
      sendToFriend,
    });
  } catch {
    S.ui.toast(tr('Impossible d’ouvrir la création de clip.'), 3000);
  } finally {
    opening = false;
  }
}

/** Panneau de clip ouvert ? (le module n'est peut-être pas encore chargé : alors non). */
export function clipOpen() {
  return !!(S.ui && S.ui.root && S.ui.root.querySelector('.lp-clip'));
}
export function closeClip() {
  stopPreview();
  const el = S.ui && S.ui.root ? S.ui.root.querySelector('.lp-clip') : null;
  if (el) import('./clipView').then((m) => m.closeClipView()).catch(() => el.remove());
}
