/* « Qui est à l'écran ? » (LAST-1692) côté session : disponibilité du bouton, ouverture du calque, fermeture du lecteur. */
import { isTvDevice } from '../ui/device.js';
import { S } from './sessionState.js';
import { closePlayer } from './sessionClose.js';
import { minimizePlayer } from './sessionUi.js';
import { shellHasFrames } from './shell';
import { grabMpvFrame } from './mpvFrame.js';
import { fetchFull } from '../ui/ficheModel.js';
import { t as tr, tn } from '../i18n';

/** Casting complet du titre : celui de la fiche ouverte, sinon celui chargé au lancement (lecture depuis l'accueil, « Reprendre »…). */
export function playerCast(p) {
  const m = p && p.model;
  if (m && Array.isArray(m.cast) && m.cast.length) return m.cast;
  return p && Array.isArray(p.whoCast) ? p.whoCast : [];
}

/** Casting du titre avec photo : la reconnaissance ne compare qu'à ces personnes. */
function castOf(p) {
  return playerCast(p).filter((c) => c && c.photo && c.id != null);
}

/**
 * Lecture lancée sans passer par la fiche : le lecteur n'a pas de casting, le bouton resterait caché. Charge la fiche du titre
 * (en cache si elle a déjà été vue), puis réaffiche le bouton : web et coque PC, et bouton du lecteur natif Android.
 */
export function ensureWhoCast(p) {
  if (!p || p.addon || p.whoCastAsked || isTvDevice() || castOf(p).length) return;
  const type = p.req && p.req.type;
  const id = p.req && p.req.id;
  if ((type !== 'movie' && type !== 'tv') || id == null) return;
  p.whoCastAsked = true;
  fetchFull(type, id).then((m) => {
    if (S.P !== p || !m || !Array.isArray(m.cast) || !m.cast.length) return;
    p.whoCast = m.cast;
    if (S.ui) S.ui.setWhoAvailable(whoAvailable(p));
    if (p.engine && p.engine.kind === 'native' && typeof p.engine.setWho === 'function') p.engine.setWho(whoOffered(p));
  }, () => {});
}

/** Casting illustré à comparer, hors TV : condition commune à tous les lecteurs (le natif Android affiche son propre bouton). */
export function whoOffered(p) {
  return !!p && !isTvDevice() && castOf(p).length > 0;
}

/**
 * Lecteur web, et mpv de la coque PC quand elle sait rendre l'image affichée. Pas encore le lecteur natif Android ;
 * pas la TV, trop lente (repli : casting dans Infos).
 */
export function whoAvailable(p) {
  if (!p || !p.engine || !whoOffered(p)) return false;
  return p.engine.kind === 'html' || (p.engine.kind === 'mpv' && shellHasFrames());
}

/** Moteurs déjà suivis : la reprise de lecture referme le calque (un seul écouteur par moteur, il n'y a pas de off). */
const watched = new WeakSet();

/** Image de mpv : rendue par la coque, affichée sous la page dans tout le lecteur, proportions gardées. */
function mpvSource(engine, root) {
  if (!watched.has(engine)) {
    watched.add(engine);
    let lastTime = null;
    engine.on('state', () => {
      if (!isWhoOpen()) { lastTime = null; return; }
      const st = engine.state();
      // Reprise, ou saut pendant la pause : l'image n'est plus celle analysée.
      if (!st.paused || (lastTime !== null && Math.abs(st.time - lastTime) > 0.5)) closeWho();
      else lastTime = st.time;
    });
  }
  return {
    async grab() {
      const f = await grabMpvFrame(engine, 1280);
      // atob plutôt qu'un fetch de data: (la politique de contenu de la coque peut le refuser).
      const bin = atob(f.data);
      const rgba = new Uint8ClampedArray(bin.length);
      for (let i = 0; i < bin.length; i++) rgba[i] = bin.charCodeAt(i);
      const rec = await import('../faces/recognize');
      return rec.frameFromRgba(f.width, f.height, rgba);
    },
    surface: () => ({ left: 0, top: 0, width: root.clientWidth, height: root.clientHeight, fit: 'contain' }),
    watch: () => () => {},
  };
}

export function isWhoOpen() {
  return !!(S.who && S.who.open);
}

export function closeWho() {
  if (S.who) S.who.close();
  S.who = null;
}

export async function toggleWho() {
  const p = S.P;
  if (!p || !whoAvailable(p)) return;
  if (isWhoOpen()) { closeWho(); return; }
  // On analyse l'image figée : pause d'abord (le calque se ferme à la reprise).
  if (!p.engine.state().paused) p.engine.pause();
  S.ui.closePanel(true);
  S.whoUsed = true;
  const { openWho, videoSource } = await import('./whoView');
  if (S.P !== p || isWhoOpen()) return;
  const source = p.engine.kind === 'mpv' ? mpvSource(p.engine, S.ui.root) : videoSource(S.ui.video);
  S.who = openWho(S.ui.root, source, castOf(p), {
    person: openPerson,
    cast: () => S.ui.openPanel('info'),
    closed: () => { if (S.who && !S.who.open) S.who = null; },
  });
}

/** Filmographie d'un acteur : le lecteur passe en vignette (ou se ferme si la vignette n'existe pas ici). */
export function openPerson(id) {
  if (!id) return;
  closeWho();
  if (!minimizePlayer()) closePlayer();
  location.hash = '#/person/' + id;
}

/** Fermeture du lecteur : calque retiré et empreintes du casting oubliées (rien ne survit à la lecture). */
export function forgetWho() {
  closeWho();
  // Le moteur n'est importé que s'il a servi : sinon, rien à oublier et rien à charger.
  if (S.whoUsed) void import('../faces/recognize').then((m) => m.forget()).catch(() => {});
}

// ---------- Lecteur natif Android : le natif prend l'image et dessine, la page reconnaît ----------

/** Image en pause envoyée par le natif : reconnaissance sur l'appareil, réponse en fractions de l'image. */
export async function onNativeWhoFrame(engine, d) {
  const p = S.P;
  if (!p || p.engine !== engine || !d || typeof d.jpeg !== 'string') return;
  S.whoUsed = true;
  const reply = (faces, message) => engine.whoResult({ id: Number(d.id) || 0, faces, message });
  try {
    const rec = await import('../faces/recognize');
    const { matchFaces } = await import('../faces/match');
    const frame = await rec.frameFromJpeg(d.jpeg);
    const [found, refs] = await Promise.all([rec.facesIn(frame), rec.castPrints(castOf(p))]);
    if (S.P !== p) return;
    const matches = matchFaces(found, refs);
    const named = matches.filter((m) => m.person).length;
    const W = frame.width;
    const H = frame.height;
    reply(
      matches.map((m) => ({
        x: m.box.x / W, y: m.box.y / H, w: m.box.width / W, h: m.box.height / H,
        name: m.person ? m.person.name : '',
        role: m.person && m.person.role ? tr('dans le rôle de {role}', { role: m.person.role }) : '',
        personId: m.person ? String(m.person.id) : '',
      })),
      !found.length ? tr('Aucun visage assez net sur cette image.')
        : !named ? tr('Je ne reconnais personne du casting avec certitude.')
          : tn(named, '{n} acteur reconnu', '{n} acteurs reconnus'),
    );
  } catch (_) {
    reply([], tr('La reconnaissance n’est pas disponible ici.'));
  }
}

/** Étiquette touchée dans le natif (déjà en vignette) : filmographie. */
export function onNativeWhoPerson(d) {
  if (d && d.id) location.hash = '#/person/' + d.id;
}

/** « Voir tout le casting » dans le natif (déjà en vignette) : fiche du titre, avec son casting. */
export function onNativeWhoCast() {
  const p = S.P;
  if (p && p.req && p.req.key) location.hash = '#/' + p.req.key.replace(':', '/');
}
