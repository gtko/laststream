/* « C'est quoi cette musique ? » (LAST-1722) côté session : bouton, ouverture du panneau, fermeture à la reprise. Le moteur
 * (music/scene.ts, empreintes, mediabunny) et le panneau ne sont chargés qu'au premier clic. */
// Le moteur reçoit d'ici tout ce qui vient de l'app (adresses lastAddon, lecture par plages) : il n'importe rien de l'app
// lui-même, sinon le découpage des modules du démarrage change et le budget de démarrage grossit.
import { S } from './sessionState.js';
import { fetchFull } from '../ui/ficheModel.js';
import { getRegion } from '../data/prefs';
import { api } from '../data/lt';
import { isAndroidApp, ltUrl } from '../data/config';
import { createRangeFetch, parseDebridUrl } from '../sources/debrid/http';
import { connectShell, isShellEnvironment, openExternal } from './shell';

/** Lecteur web et mpv de la coque PC (la page sait lire le fichier par plages). Pas le lecteur natif Android ni les bandes-annonces. */
export function musicAvailable(p) {
  if (!p || !p.engine || p.addon || !p.req || (p.req.type !== 'movie' && p.req.type !== 'tv') || p.req.id == null) return false;
  if (p.engine.kind !== 'html' && p.engine.kind !== 'mpv' && p.engine.kind !== 'av') return false;
  return typeof OfflineAudioContext === 'function' && typeof AudioDecoder === 'function';
}

/** Titre lu, tel que lastAddon cherche sa bande originale (fiche du lecteur, sinon fiche chargée, en cache le plus souvent). */
async function musicTitle(p) {
  const req = p.req;
  const m = p.model && p.model.name ? p.model : await fetchFull(req.type, req.id).catch(() => null);
  return {
    type: req.type, id: req.id, name: (m && m.name) || '', original: (m && m.original) || '', year: (m && m.year) || '',
    season: p.cur ? p.cur.season : 0, episode: p.cur ? p.cur.episode : 0, country: getRegion().code,
  };
}

let rangeHttp = null;

/** Adresse lue par le moteur, lisible par plages : le lien d'origine si le moteur lit un flux HLS / DASH. */
function sceneSource(p) {
  const stream = p.view && p.view.stream;
  let url = p.mediaUrl || '';
  if (/\.(m3u8|mpd)(\?|$)/i.test(url) && stream && typeof stream.url === 'string') url = stream.url;
  if (!/^https?:/i.test(url) || /\.(m3u8|mpd)(\?|$)/i.test(url)) return null;
  // Hébergeur débridé : navigateur puis pont natif (CORS), comme les miniatures ; ailleurs (relais local, serveur de médias) : le navigateur.
  const fetchFn = parseDebridUrl(url) ? (rangeHttp = rangeHttp || createRangeFetch()) : (u, init) => fetch(u, init);
  return { url, fetchFn };
}

/** Lien hors de l'app : navigateur du système (Android), coque Windows, sinon nouvel onglet. */
function openOutside(url) {
  const web = () => { if (isAndroidApp()) window.open(url, '_system'); else window.open(url, '_blank', 'noopener'); };
  if (!isShellEnvironment()) { web(); return; }
  connectShell().then((t) => { if (t) openExternal(t, url); else web(); }, web);
}

export function isMusicOpen() {
  return !!(S.music && S.music.open);
}

export function closeMusic() {
  if (S.music) S.music.close();
  S.music = null;
}

export function musicKey(e) {
  return !!(S.music && S.music.open && S.music.key(e));
}

/** Moteurs suivis : la reprise ou un saut referme le panneau (un seul écouteur par moteur). */
const watched = new WeakSet();

export async function toggleMusic() {
  const p = S.P;
  if (!p || !musicAvailable(p)) return;
  if (isMusicOpen()) { closeMusic(); return; }
  if (!p.engine.state().paused) p.engine.pause();
  S.ui.closePanel(true);
  const at = p.engine.state().time;
  const engine = p.engine;
  if (!watched.has(engine)) {
    watched.add(engine);
    engine.on('state', () => {
      if (!isMusicOpen() || !S.P || S.P.engine !== engine) return;
      const st = engine.state();
      if (!st.paused || Math.abs(st.time - S.musicAt) > 1) closeMusic();
    });
  }
  S.musicAt = at;
  const [{ openMusic, musicHints }, scene] = await Promise.all([import('../music/musicView'), import('../music/scene')]);
  if (S.P !== p || isMusicOpen()) return;
  S.music = openMusic(S.ui.root, {
    title: (p.model && p.model.name) || '',
    run: async (progress, signal) => {
      const title = await musicTitle(p);
      const lt = { soundtrack: (path, params) => api(path, params), previewUrl: (u) => ltUrl('music/preview', { u }) };
      return scene.recognize(lt, title, sceneSource(p), at, progress, signal);
    },
    hints: () => {
      const s = p.subs;
      if (!s) return [];
      const cues = s.native ? s.nativeCues || [] : s.cues || [];
      return musicHints(cues, at - (s.offset || 0) - (s.shift || 0));
    },
    open: openOutside,
    closed: () => { S.music = null; },
  });
}
